# Synchronisation and conflict handling

Ocson Store Inc is local-first. The device database is the working copy; the
cloud is the shared source of truth for multi-device reconciliation. This
document explains the queue, the API contract, the stock authority and how to
recover from every failure mode.

---

## 1. The local queue

Every change is written to IndexedDB and queued in `pending_sync` inside the
same transaction. A queue entry looks like:

```js
{
  queueId: 42,                     // auto-increment key
  idempotencyKey: 'idem-…',        // unique per attempt
  entity: 'sales',                 // local table / cloud concept
  entityId: 'sale-…',              // record id
  op: 'create' | 'update' | 'delete',
  payload: { sale: {…}, items: […] },
  status: 'pending' | 'failed' | 'conflict',
  attempts: 2,
  lastError: '',
  nextAttemptAt: '2026-12-04T…',   // expiry of backoff
  serverState: {…},                // present on conflicts
  deviceId: 'dev-…',
  createdAt: '2026-12-04T…'
}
```

Repeated `update`/`delete` operations for the same entity are coalesced while
still pending, so a burst of edits produces one queued write.

Ordering matters: stock movements are queued before their parent sale or
purchase, and payments/returns are queued after the documents they settle.

---

## 2. Push

`js/sync.js` sends batches of up to 10 operations, splitting further when the
URL-encoded JSONP payload would grow too large.

```json
{
  "token": "…",
  "deviceId": "dev-…",
  "operations": [{
    "idempotencyKey": "idem-…",
    "entity": "sales",
    "entityId": "sale-…",
    "op": "create",
    "payload": { "sale": {}, "items": [] },
    "queuedAt": "2026-12-04T…"
  }]
}
```

Response:

```json
{
  "ok": true,
  "data": {
    "results": [{
      "idempotencyKey": "idem-…",
      "entity": "sales",
      "entityId": "sale-…",
      "status": "applied",
      "version": 4,
      "record": { "id": "sale-…", "version": 4, "updatedAt": "…" },
      "message": null,
      "serverState": null
    }],
    "applied": 1,
    "duplicates": 0,
    "conflicts": 0,
    "errors": 0,
    "serverTime": "2026-12-04T…"
  }
}
```

| Status | Meaning | Device action |
| --- | --- | --- |
| `applied` | Committed under the script lock | Mark row synced, delete queue entry |
| `duplicate` | That idempotency key was already applied | Mark synced, delete queue entry |
| `conflict` | Stock authority rejected the change | Keep entry, mark `conflict`, notify, expose in Database → Conflicts |
| `error` | Validation, permission or transient error | Keep entry, increment attempts, back off |

Transport failures apply exponential backoff to the whole batch: 1, 2, 4, 8,
16, then 30 minutes, capped at 30.

### Idempotency

The backend stores `idem:<idempotencyKey>` in `sync_log`. A request that is
retried after a timeout therefore cannot double-post a sale, double-receive a
purchase or double-apply a payment. Stock movements are additionally keyed by
their own `id`, so even a replayed movement is a no-op.

---

## 3. Pull

The client sends its current cursor:

```json
{ "token": "…", "since": "1284", "entities": null }
```

`since` may be:

- a **numeric sequence** (normal, returned by this backend), or
- an **ISO timestamp** (legacy upgrade path), or
- `null`/empty for a full download.

Response:

```json
{
  "ok": true,
  "data": {
    "changes": {
      "products": [ { "id": "…", "seq": 1285, "version": 3, "deleted": 0 } ],
      "sales": [ … ]
    },
    "count": 2,
    "hasMore": false,
    "nextSince": "1285",
    "serverTime": "2026-12-04T…"
  }
}
```

### Why a sequence, not a timestamp

Every cloud write calls `nextSeq_()` and stores the result in the `seq` column.
The pull returns rows whose `seq` is strictly greater than the cursor, sorted by
`seq`, and advances `nextSince` to the highest sequence in the page. This cannot
skip rows written in the same millisecond and cannot loop on the last row.

Deletes are ordinary rows with `deleted: 1`, so devices converge on removals.

### Merge rules

`mergeServerRecord` applies a server row only when:

- there is **no** queued local operation for that entity/id, and
- the server `version` is not lower than the local version.

If a local change is still queued, the row is reported as a merge conflict and
left untouched; the next push settles it. This prevents a pull from silently
discarding offline work.

The device keeps two separate markers:

- `lastSyncAt` — ISO server time shown in the UI, and
- `syncCursor` — numeric sequence used for the next pull.

---

## 4. Stock authority

The cloud never trusts `product.stock` from a device. Stock changes only when a
`stock_movements` row is applied:

1. Read the current cloud product.
2. Compute `delta = quantityAdded − quantityRemoved`.
3. Compute `serverAfter = serverStock + delta`.
4. If `serverAfter < 0` and negative stock is not allowed, reject the movement
   and write a conflict marker `conflict:<reference>:<productId>`.
5. Otherwise update the product, the `inventory` mirror, and append the
   movement with both server and device previous/new values.

A sale or purchase row is a financial document; it does not itself move stock.
This is why receiving the same purchase twice, or replaying a sale, cannot
double-count inventory.

If the movement was rejected, `applySaleSync_` checks for an unresolved conflict
marker with the same receipt number and reports the parent sale as a conflict
too, so the device never believes an oversold transaction is safely in the cloud.

---

## 5. Conflict lifecycle

### How a conflict appears

Two devices sell the last unit while offline. Both succeed locally. Device A
syncs first; the movement applies. Device B's movement would drive cloud stock
below zero, so the backend returns:

```json
{
  "status": "conflict",
  "message": "Insufficient cloud stock for Widget. Available: 0, requested: 1.",
  "serverState": {
    "productId": "prd-…",
    "name": "Widget",
    "stock": 0,
    "requested": 1,
    "movementId": "mov-…",
    "reference": "OCS-261204-0007"
  }
}
```

The device marks the queue entry `conflict`, flags the sale `synced: 2`, emits a
danger notification, and stops retrying automatically.

### Where to resolve it

Open **Database → Conflicts**. Each row shows the entity, reference, product,
server stock and the reason. An administrator chooses:

- **Retry** — put the entry back to `pending`. Use this after restocking or
  correcting the product. The same idempotency key is reused.
- **Void** — reverse the local transaction. For a sale this restores the local
  stock, writes a `reconciliation` movement, marks the sale `voided`, adjusts
  the customer's totals, deletes the queue entry and writes an audit log.

Nothing is deleted from history. Voided documents remain visible with their
status and note.

### Preventing conflicts

- Keep devices syncing when connectivity allows; conflicts only arise from
  offline or delayed writes.
- Set realistic reorder levels so staff are warned before stock is exhausted.
- For shared high-velocity stock, shorten `syncIntervalSeconds` in
  **Settings → Cloud** (minimum 20 seconds).
- Use **Database → Download latest** when a device has been offline for a long
  time or a role has just been granted access to more tables.

---

## 6. Retry and recovery

| Situation | What to do |
| --- | --- |
| Queue entries `failed` with a transient message | **Database → Retry failed** or wait for backoff |
| `forbidden` errors | Sign in as a role with the required permission |
| `not_found` for a product | The product was deleted on another device; reconcile or void the local movement |
| Pull never finishes | Use **Database → Download latest** to force a full pull |
| Cloud session expired | Sign out and sign in again |
| `Authentication required` after adding the Web App URL | The device is still on a local-only session. Sign out and sign in again so Apps Script issues a cloud session token. **Settings → Cloud** shows the last cloud sign-in error and its code |
| Cloud sign-in error code `offline`, `timeout` or `api_error` | The Web App could not be reached. Check the `/exec` URL and set web-app access to **Anyone** |
| Cloud sign-in error code `invalid_credentials` | The cloud password differs from the local password. Sign in with the password stored in the Google Sheet, or reset the cloud administrator verifier |
| Device clock is wrong | Correct the system clock; nonces and tokens are time-sensitive |
| Everything looks duplicated | Do not paste rows into Sheets manually; let `sync.push` write records |

---

## 7. Backend tables used by sync

| Table | Purpose |
| --- | --- |
| `pending_sync` (local) | Outbound queue |
| `sync_history` (local) | Per-run result shown in the UI |
| `sync_log` (cloud) | Idempotency keys and conflict markers |
| `sessions` (cloud) | Revocable login sessions |
| `devices` (cloud) | Registered installations |
| `backups` (cloud) | Cloud snapshot metadata |

`sync_log` is trimmed to the most recent 5,000 rows by the backend.
