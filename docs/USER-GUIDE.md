# User guide

This guide walks through everyday use of Ocson Store Inc. It assumes you have
opened the app and signed in. The interface adapts to the signed-in role, so
some menu items may be hidden.

---

## 1. Signing in

1. Open the app URL (or the installed app).
2. Enter your email or username and password.
3. Tick **Trust this device** if this is a shared store terminal that should keep
   the cloud session between browser restarts.
4. Click **Sign in**.

The default first-run account is:

```
admin@ocson.local / Ocson@2026
```

You are prompted to change the password immediately. Choose a strong password;
it is stored as a PBKDF2 verifier on the device and in the cloud, never as text.

**Forgot password?** Ask an administrator to reset it on **Users**. If no one can
sign in, the local database can be reset from the browser (this deletes local
data), or a fresh administrator can be provisioned by clearing site data and
signing in with the default account again.

---

## 2. The layout

| Area | Purpose |
| --- | --- |
| **Sidebar** | Navigation, business name, connection state, last sync, lock |
| **Top bar** | Global search, sync button, theme toggle, notifications, profile |
| **Main view** | The active module |
| **Toasts and modals** | Feedback and focused forms |

Global shortcuts:

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd + K` | Focus global search |
| `Ctrl/Cmd + Shift + S` | Synchronise now |
| `Esc` | Close search results, sidebar or modal |

The connection indicator shows **Online**, **Offline** or **Local mode** (no
cloud URL configured).

---

## 3. Dashboard

The dashboard summarises the business for the selected period:

- Revenue, sales count, gross profit, expenses and net profit
- Sales trend chart and payment-method breakdown
- Low-stock and out-of-stock alerts
- Recent sales, orders and activity
- Quick actions for a new sale, product, purchase and expense

Use the date-range control to switch between today, this week, this month, last
month, this year and a custom range. All figures come from the local database,
so the dashboard works offline.

---

## 4. Point of Sale (Sales)

1. Open **Sales**.
2. Search by product name, SKU or barcode, or scan into the search box.
3. Click a product to add it to the cart; adjust quantity, price and line
   discount as permitted by your role.
4. Choose a customer (optional). Walk-in sales leave the customer blank.
5. Add an order-level discount and, if enabled, tax is calculated automatically.
6. Enter the amount paid and payment method. Split payments can be recorded
   through the payment fields.
7. Click **Complete sale**.

The receipt is numbered automatically (`OCS-YYMMDD-0001`). You can:

- **Print** the receipt,
- **Download PDF**,
- **Email/record** customer details,
- **Process a return** from the receipt view (requires `sales.refund`).

Sales deduct stock immediately through the stock engine. If stock is
insufficient locally, the sale is blocked and the available quantity is shown.

### Returns

Open the sale, click **Process return**, choose the items and quantities, and
confirm. A return restores stock, records a `customer_return` movement and, when
money is refunded, records an outgoing payment. Returns are linked to the
original sale for reporting.

---

## 5. Products

**Products** is the catalogue.

- **Add product:** name, SKU, barcode, category, unit, cost price, selling price,
  wholesale price, reorder levels, supplier, description and opening stock.
- Opening stock is applied as a stock movement, not written directly, so the
  ledger stays consistent.
- **Import:** download the CSV template, fill it, and import. Invalid rows are
  reported without aborting valid ones.
- **Export:** CSV, Excel or PDF of the filtered list.
- **Edit/Archive:** archived products remain in historical sales but disappear
  from the POS picker.

Low-stock badges use the product's `minStock`. The dashboard and notifications
centre highlight products at or below that level.

---

## 6. Inventory

**Inventory** shows the stock ledger and allows controlled changes.

| Action | Result |
| --- | --- |
| **Add stock** | Writes an `addition` movement |
| **Remove stock** | Writes a `deduction`, `damaged` or `expired` movement |
| **Adjust** | Sets a new counted quantity via `adjustment`/`reconciliation` |
| **Transfer** | Moves stock between bin locations while keeping the total |
| **Reconcile** | Sets the physical count and records the difference |
| **History** | Full movement list per product with user, reference and reason |

Negative stock is blocked unless **Settings → Inventory → Allow negative stock**
is enabled. Every movement is queued for the cloud, where it is validated again.

---

## 7. Orders

Orders are reservations, not sales.

1. Create an order with a customer, items and quantities.
2. Move it through `pending → confirmed → processing → ready for collection →
   dispatched → delivered`.
3. **Convert to sale** creates the sale and deducts stock once. The order is
   marked converted and linked to the receipt.
4. Cancel before conversion to release the reservation.

Stock is not deducted at order creation, so an unpaid or unconfirmed order never
reduces available inventory.

---

## 8. Purchases

1. Create a purchase for a supplier with the items and costs.
2. Save it as ordered or received. Partial receipt is supported.
3. **Receive** adds the received quantities to stock through a `purchase`
   movement.
4. Record supplier payments from the purchase or the supplier page. Outstanding
   balances update automatically.

Receiving the same purchase twice is prevented by idempotency and by the
movement ledger.

---

## 9. Customers and suppliers

Both pages share the same pattern:

- Search, filter and export the list.
- Add or edit contact details, address, tax number and notes.
- View total purchases, outstanding balance and last transaction.
- Record a payment (money in for customers, money out for suppliers).
- Open a statement of transactions for a period.
- Archive instead of deleting to preserve history.

Customer credit is shown on the POS and in reports. Supplier payables appear on
the dashboard and in the financial report.

---

## 10. Expenses

Record operating costs with:

- Category (rent, utilities, salaries, transport, etc.)
- Date, amount, payment method and reference
- Optional receipt image or attachment

Expenses feed the profit-and-loss report and the dashboard net profit. They can
be filtered by category and period and exported.

---

## 11. Reports

Choose a report and a date range, then preview or export:

| Report | Contents |
| --- | --- |
| Sales | Revenue, discounts, tax, cost of goods, profit, daily trend |
| Products | Units sold, revenue, cost, profit per product |
| Inventory | Units, cost value, retail value, low/out-of-stock counts |
| Profit & loss | Revenue − COGS − expenses = net profit |
| Expenses | Totals by category and period |
| Customers | Purchases and receivables |
| Suppliers | Purchases and payables |
| Payments | Money in/out by method |
| Movements | Stock added/removed by movement type |
| Returns | Quantities and refunds by product |

Reports can be printed, exported to PDF, Excel or CSV, and are generated from
the local database so they work offline. Administrators can also ask the cloud
to compute a report from the **Cloud** section of Settings or the Database page.

---

## 12. Users and roles

Administrators can:

- Create users with a name, username, email, phone and role.
- Activate, deactivate or lock accounts.
- Reset a password (a new temporary password is shown once).
- Review login and audit history.

Roles:

| Role | Typical use |
| --- | --- |
| **Administrator** | Owner or IT; full access including settings and backups |
| **Manager** | Day-to-day operations and reporting |
| **Sales assistant** | POS, orders and customers |
| **Storekeeper** | Stock, purchases and suppliers |

Permissions are enforced locally and by the cloud backend.

---

## 13. Notifications

The bell in the top bar opens the notification centre. Notifications cover:

- Low and out-of-stock warnings
- Sync failures and stock conflicts
- New orders and payment reminders
- System and security events

Read state is per device. You can mark one or all as read, filter by severity,
and clear the list. Clearing notifications never deletes business records.

---

## 14. Settings

Settings are grouped into seven sections:

| Section | What you configure |
| --- | --- |
| **Business** | Name, legal name, contact details, TIN, address, currency, timezone, date format |
| **Receipts & tax** | Receipt prefix and footer, default payment method, tax on/off, inclusive/exclusive, rate, partial payments, discount permission |
| **Inventory rules** | Default min/max stock, negative stock, low-stock alerts, who may adjust stock |
| **Notifications** | Which events create notifications and their severity |
| **Cloud & sync** | Apps Script URL, transport (JSONP/CORS), sync interval, connection test, manual sync, download latest, device registration |
| **Device & app** | Install state, storage usage, service worker update, local data controls |
| **Security** | Change password, session lock, audit visibility, sign out |

Changes are saved locally and queued for the cloud. The cloud test button calls
`system.ping` and `system.health` and reports the record count.

---

## 15. Database and backups

The **Database** page has three tabs:

### Overview & backups

- Local record counts per table and storage usage.
- **Download backup** writes a complete JSON snapshot of every local table.
- **Restore backup** replaces local data from a JSON snapshot (confirmation
  required). Restoring does not change the cloud until you sync.
- **Cloud backup** (administrator) writes a private JSON file to Google Drive.
- **Download latest** forces a full pull from the cloud.

### Sync queue

- Filter by pending, failed or conflict.
- Retry individual failed operations or all failed operations.
- Resolve stock conflicts (see below).

### Sync history

- Every sync run with timestamps, pushed/pulled counts, conflicts, errors and
  duration.

### Resolving a stock conflict

1. Open **Database → Sync queue → Conflicts**.
2. Read the reason and the server's available stock.
3. Choose **Retry** after restocking or correcting the product, or **Void** to
   reverse the offline transaction and restore local stock.
4. Confirm. A notification and audit entry record the resolution.

See [`SYNC-AND-CONFLICTS.md`](SYNC-AND-CONFLICTS.md) for the full lifecycle.

---

## 16. Offline use and installation

The app works fully offline once loaded:

- Sales, stock changes, purchases, expenses and settings are saved locally.
- The queue uploads automatically when the connection returns.
- The status indicator and dashboard badges show the queue state.

### Install on Windows / desktop Chrome or Edge

1. Open the app over HTTPS.
2. Click the install icon in the address bar, or **Settings → Device → Install**.
3. The app opens in its own window and appears in the Start menu.

### Install on Android

1. Open the app in Chrome over HTTPS.
2. Tap the three-dot menu → **Add to Home screen** / **Install app**.
3. Launch it from the home screen; it runs standalone.

### Install on iPhone/iPad

1. Open the app in Safari.
2. Tap **Share → Add to Home Screen**.

The service worker is disabled on `localhost` for development safety. It is
active on HTTPS deployments, including GitHub Pages.

---

## 17. Everyday checklist

**Start of day**

- Confirm the connection state and sync.
- Check low-stock and order notifications.
- Open the dashboard for yesterday's totals.

**During the day**

- Use the POS for every sale; never edit stock directly to reflect a sale.
- Record purchases when goods arrive and receive them into stock.
- Record customer and supplier payments as they happen.

**End of day**

- Run a manual sync.
- Review **Database → Sync queue** for failures or conflicts.
- Print or export the daily sales report.
- Download a local backup if the device is shared or about to be reset.

**Weekly**

- Reconcile physical stock against the inventory report.
- Review expenses and outstanding balances.
- Create a cloud backup.
- Check users and audit logs for unexpected access.
