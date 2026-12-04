# Architecture

Ocson Store Inc is a static single-page application with a local-first data
layer and an optional cloud replication layer.

```
┌────────────────────────────────────────────────────────────────────┐
│ Browser (Windows / Android / desktop)                              │
│                                                                    │
│  index.html ── Hash router (js/app.js) ── 14 route modules         │
│       │                    │                                       │
│       │              shared UI + utils                              │
│       │                    │                                       │
│       │            ┌───────▼────────┐      ┌──────────────────┐    │
│       │            │  js/database.js │◄────►│ IndexedDB (Dexie)│    │
│       │            │  local truth    │      │ 22 tables        │    │
│       │            └───────┬────────┘      └──────────────────┘    │
│       │                    │ enqueue                               │
│       │            ┌───────▼────────┐      ┌──────────────────┐    │
│       │            │   js/sync.js   │◄────►│ pending_sync     │    │
│       │            │ queue + retry  │      │ sync_history     │    │
│       │            └───────┬────────┘      └──────────────────┘    │
│       │                    │ JSONP / CORS                          │
└───────┼────────────────────┼───────────────────────────────────────┘
        │                    │
        │            ┌───────▼───────────────────────────────────┐
        │            │ Google Apps Script Web App                │
        │            │ Code.gs router → domain .gs handlers      │
        │            │ LockService • HMAC sessions • permissions │
        │            └───────┬───────────────────────────────────┘
        │                    │
        │            ┌───────▼────────────┐   ┌──────────────────┐
        │            │ Google Sheets      │   │ Google Drive     │
        │            │ 22 private tabs    │   │ JSON backups     │
        │            └────────────────────┘   └──────────────────┘
        │
  Service worker (HTTPS) caches the app shell only
```

## Layers

### 1. App shell and router

`index.html` contains the login screen, application chrome and the `#view`
container. `js/app.js` boots the database, restores the session, renders the
sidebar from `Auth.ROLE_PERMISSIONS`, and routes `#/<module>` to
`window.Modules[module].render(view, params)`.

Each module is an IIFE that registers itself:

```js
window.Modules.products = {
  title: 'Product catalogue',
  subtitle: '…',
  async render(view, params) { /* HTML, events, data */ }
};
```

After rendering, modules call `Utils.icons(view)` so Lucide replaces
`data-lucide` placeholders. Content is rendered from IndexedDB, never fetched
from the network first.

### 2. Local database (`js/database.js`)

Dexie opens `ocson_store_inc` with 22 tables. Snake-case table names mirror the
cloud sheet concepts:

| Group | Tables |
| --- | --- |
| Identity | `users`, `audit_logs`, `device_settings`, `settings` |
| Catalogue | `products`, `categories`, `inventory` |
| Stock | `stock_movements` |
| Sales | `sales`, `sale_items`, `returns` |
| Orders | `orders`, `order_items` |
| Purchases | `purchases`, `purchase_items` |
| Parties | `customers`, `suppliers`, `payments` |
| Finance | `expenses` |
| Sync | `pending_sync`, `sync_history` |
| UX | `notifications` |

Document numbers (`OCS-YYMMDD-0001`, `ORD-…`, `PUR-…`) are generated locally
inside a transaction so two devices cannot collide on the same day.

### 3. Stock engine

Stock is never written directly outside `applyStockChange` (called by
`adjustStock`, `setOpeningStock`, sales, purchases, returns and reconciliation).
Inside one Dexie transaction it:

1. Reads the product and computes `before` and `after`.
2. Rejects negative results unless `allowNegative` is set.
3. Updates `products.stock` and the `inventory` mirror.
4. Appends a `stock_movements` row with previous/new stock and a reference.
5. Enqueues the movement, then the product update.
6. Emits low/out-of-stock notifications when a threshold is crossed.

Because the cloud applies stock only from movements, a device can never
overwrite the authoritative stock figure by pushing a stale product row.

### 4. Authentication (`js/auth.js`)

- Credentials are PBKDF2-SHA256 (120,000 iterations, 16-byte random salt).
- Sessions live in `sessionStorage`, expire after 12 hours, and can be locked.
- Roles map to permission strings; the router hides what a role cannot use.
- Cloud sign-in is a challenge-response proof:
  1. `auth.challenge` returns salt, iterations and a one-time nonce.
  2. The browser derives the verifier and HMAC-SHA256 signs the nonce.
  3. Only `{identifier, nonce, proof}` is sent; the password never leaves the
     device.
- The backend issues an HMAC-signed token and records a revocable session row.

### 5. Sync engine (`js/sync.js`)

- Writes call `enqueue(entity, entityId, op, payload)` inside the same
  transaction as the data change.
- `pushQueue` batches up to 10 operations and keeps each JSONP URL below a safe
  size (large sales are split).
- Entries are deleted only after an `applied`/`duplicate` acknowledgement.
- `pullChanges` follows a numeric server sequence cursor, applies records with
  `mergeServerRecord`, and never overwrites a row that still has a queued local
  change.
- `sync_history` records every run; the Database page exposes it.

### 6. Cloud backend (`google-apps-script/`)

`Code.gs` parses the action, authenticates the token, and dispatches to domain
handlers. Writes run under `LockService.getScriptLock()`. Each sheet row stores
six fixed columns plus the full JSON record, so the schema tolerates new fields.
`nextSeq_()` provides a monotonically increasing global sequence for incremental
pulls. See [`google-apps-script/README.md`](../google-apps-script/README.md).

## Request lifecycle (write)

```
UI form
  └─ DB.createSale() / adjustStock() / save()
       └─ Dexie transaction: records + stock_movements + pending_sync
            └─ UI refreshes from IndexedDB immediately
                 └─ Sync.autoSync() when online
                      └─ API.push([...operations])
                           └─ Apps Script lock + handlers
                                ├─ applied  → queue entry deleted
                                ├─ duplicate→ queue entry deleted
                                ├─ conflict → entry marked conflict, notify
                                └─ error    → retry with backoff
```

## Request lifecycle (read)

```
UI render
  └─ Dexie query (instant, offline)
       └─ Sync.autoSync() pulls changes
            └─ mergeServerRecord applies newer server rows
                 └─ document 'ocson:data-changed' re-renders active view
```

## Failure boundaries

| Failure | Behaviour |
| --- | --- |
| Browser offline | All writes succeed locally; queue grows |
| Apps Script unreachable | Batch marked `failed`, exponential backoff up to 30 min |
| Backend validation/permission error | Operation `failed` with message; visible in Database → Queue |
| Stock would go negative | Backend returns `conflict` + `serverState`; device flags it |
| Service worker stale | Network-first for navigation/scripts/styles; update toast on new version |

## Design constraints

- No framework, bundler, TypeScript or external runtime dependency.
- All libraries vendored locally for offline use.
- Relative URLs so the app works from a GitHub Pages project subpath.
- Business data is never cached by the service worker; only the shell is.
