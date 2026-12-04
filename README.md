# Ocson Store Inc

**Offline-first retail, stock, sales and business management — as an installable PWA.**

Ocson Store Inc is a complete store-management application built with pure HTML5,
CSS3 and vanilla JavaScript. It runs entirely on the device with IndexedDB, keeps
working with no internet connection, and synchronises to a central Google Sheets
database through a Google Apps Script API when a connection is available.

There is no build step, no framework and no server to maintain. Open the app,
sign in, and start selling.

---

## Highlights

| Area | What it does |
| --- | --- |
| **Point of Sale** | Barcode/SKU search, cart, discounts, tax, split payments, cash change, printable and PDF receipts, customer credit |
| **Products** | Catalogue, categories, barcodes, cost/selling/wholesale prices, reorder levels, CSV/Excel import and export |
| **Inventory** | Stock movements, opening stock, adjustments, transfers, reconciliation, low/out-of-stock alerts |
| **Orders** | Reservations, status workflow, fulfilment, conversion to a sale without double-deducting stock |
| **Purchases** | Supplier bills, receiving, partial receipt, supplier payments and balances |
| **Customers & Suppliers** | Balances, statements, payments, credit limits, contact records |
| **Expenses** | Categorised operating expenses with receipts and payment methods |
| **Reports** | Sales, products, inventory valuation, profit & loss, expenses, customer/supplier balances, payments, movements, returns |
| **Users & Roles** | Admin, manager, sales assistant and storekeeper with server-enforced permissions |
| **Sync** | Queued offline operations, idempotent push, incremental pull, retry/backoff, conflict resolution |
| **Backups** | Local JSON backup/restore and cloud JSON snapshots in Google Drive |
| **PWA** | Installable on Windows, Android, iOS and desktop Chrome/Edge; app-shell offline cache |

Currency is **UGX**, the timezone is **Africa/Kampala**, and the interface supports
light and dark themes with a premium navy, green, white and grey palette.

---

## Tech stack

- **Front end:** HTML5, CSS3, ES6+ JavaScript — no React, Angular, Vue or TypeScript
- **Local database:** IndexedDB via [Dexie.js](https://dexie.org/) (vendored)
- **Charts:** Chart.js (vendored)
- **Icons:** Lucide (vendored)
- **PDF receipts/reports:** jsPDF (vendored)
- **Spreadsheets:** SheetJS (vendored)
- **Cloud:** Google Apps Script (V8) + Google Sheets + Google Drive
- **Hosting:** Any static host; GitHub Pages workflow included

All third-party libraries live in `js/vendor/` so the application is fully
offline-capable. `download_vendor.py` refreshes them if needed.

---

## Quick start (local)

The app must be served over HTTP; opening `index.html` from the file system
disables IndexedDB in some browsers and the service worker entirely.

```bash
cd "Ocson Store Inc"
python -m http.server 8790 --bind 127.0.0.1
```

Open <http://127.0.0.1:8790/index.html>.

### Default first-run administrator

```
Email:    admin@ocson.local
Username: admin
Password: Ocson@2026
```

You will be asked to change the password immediately. The default account is
created locally on first launch and is also seeded in the cloud so the first
sign-in can establish a trusted session.

> The service worker is deliberately disabled on `localhost`/`127.0.0.1` during
> development so cached files never mask an edit. It activates automatically on
> HTTPS (GitHub Pages, Cloudflare Pages, a custom domain, etc.).

---

## Project structure

```
.
├── index.html                 App shell: login, sidebar, topbar, modal hosts
├── manifest.json              PWA manifest, icons, shortcuts
├── service-worker.js          Offline app-shell cache
├── offline.html               Offline fallback page
├── download_vendor.py         Refreshes js/vendor libraries
├── css/
│   ├── style.css              Design tokens and base layout
│   ├── themes.css             Light/dark themes
│   ├── components.css         Buttons, tables, forms, modals, toasts
│   ├── dashboard.css          Dashboard and KPI visuals
│   └── responsive.css         Tablet/phone layouts
├── js/
│   ├── utils.js               IDs, dates, currency, exports, UI primitives
│   ├── database.js            Dexie schema, seed data, transactions, stock engine
│   ├── api.js                 JSONP/CORS client for the Apps Script API
│   ├── auth.js                PBKDF2 credentials, sessions, roles, user CRUD
│   ├── sync.js                Queue, push/pull, retry, conflicts, history
│   ├── offline.js             PWA install, service worker, storage
│   ├── shared-ui.js           Tables, filters, forms, charts, KPIs
│   ├── app.js                 Boot, hash router, permissions, global search
│   └── <module>.js            dashboard, products, inventory, sales, orders,
│                              purchases, customers, suppliers, expenses,
│                              reports, users, settings, database-page, notifications
├── pages/                     Thin route loaders for each module
├── assets/                    Icons and logos
├── google-apps-script/        Cloud backend (see its own README)
├── docs/                      Architecture, sync and user guides
└── .github/workflows/         GitHub Pages deployment
```

### Module contract

Each route module ends with:

```js
window.Modules.<route> = {
  title: '…',
  subtitle: '…',
  render(view, params) { … }
};
```

The router calls `render` with the `#view` element, then `Utils.icons(view)` runs
Lucide. Permissions are declared in `Auth.ROLE_PERMISSIONS` and checked by both
the router and the backend.

---

## Cloud setup

The cloud half is a Google Apps Script Web App backed by a private Google Sheet.
Full instructions are in **[`google-apps-script/README.md`](google-apps-script/README.md)**.
The short version:

1. Create an Apps Script project and paste the `.gs` files.
2. Run `setup` once to create the spreadsheet and bootstrap administrator.
3. Deploy as a Web App: execute as **Me**, access **Anyone**.
4. In **Settings → Cloud**, paste the `/exec` URL, choose **JSONP**, and test.
5. Sign out and back in to obtain a cloud session.

Sign-in uses a challenge/response proof: the password and PBKDF2 verifier never
leave the device. Only a one-time HMAC proof is sent to Apps Script.

---

## Synchronisation model

1. Every change is written to IndexedDB first.
2. The same change is appended to `pending_sync` with an idempotency key.
3. When online, `sync.push` sends batches; entries are removed only after the
   backend acknowledges them.
4. `sync.pull` returns records newer than a numeric server sequence watermark.
5. Stock is changed **only** by stock movements, so the cloud is authoritative.
6. If two devices sell the last item, the first wins; the second becomes a
   conflict in **Database → Conflicts**, where it can be retried or voided.

See **[`docs/SYNC-AND-CONFLICTS.md`](docs/SYNC-AND-CONFLICTS.md)** for the full
contract and recovery procedures.

---

## Roles

| Role | Access |
| --- | --- |
| **Administrator** | Everything: users, settings, backups, stock reconciliation, all records |
| **Manager** | Operations, catalogue, stock, sales, purchases, expenses, reports, database view |
| **Sales assistant** | POS sales, orders, customers, product/stock viewing |
| **Storekeeper** | Products view, inventory, purchases, suppliers, orders view |

Permissions are enforced locally for usability and again on the server for
security. A modified client cannot bypass the backend checks.

---

## Data, backups and privacy

- Business data lives in the browser's IndexedDB; the cloud copy lives in the
  deploying Google account's private spreadsheet.
- **Database → Backup** exports a complete local JSON snapshot.
- **Database → Cloud backup** writes a private JSON file to Google Drive and
  records it in the `backups` sheet.
- **Settings → Device** shows storage usage and install state.
- Clearing browser data removes the local copy. Always keep a recent backup or
  an up-to-date cloud sync before clearing site data.

---

## Testing

A production-style smoke test covers login, all 14 routes, supplier/customer
creation, opening stock, purchase receive, sale, return, payments, orders and
conversion, expenses, user creation and settings. The current verification
status is recorded in [`PROGRESS.md`](PROGRESS.md).

To run the backend manually, use the checklist at the end of
[`google-apps-script/README.md`](google-apps-script/README.md).

---

## Deploy to GitHub Pages

1. Create a repository and push this folder to the `main` branch.
2. In **Settings → Pages**, set **Source** to **GitHub Actions**.
3. The workflow in `.github/workflows/deploy.yml` stages only the static app
   (`index.html`, `css`, `js`, `pages`, `assets`, manifest and service worker)
   and publishes it.
4. Open the Pages URL over HTTPS. Sign in with the default administrator and
   change the password.

The app uses relative URLs, so it works from a project subpath
(`https://<user>.github.io/<repo>/`) without configuration.

---

## Security notes

- Passwords are stored as PBKDF2-SHA256 verifiers (120,000 iterations, unique
  salt per user), never as plaintext.
- Cloud sessions are HMAC-signed, expire after 12 hours, and can be revoked.
- Five failed cloud sign-ins lock the account for five minutes.
- All cloud writes run under `LockService`, and permissions are re-checked per
  action.
- Treat the Apps Script `/exec` URL like a password. Rotating
  `OCSON_TOKEN_SECRET` invalidates every cloud session.

---

## License

Proprietary software for Ocson Inc. All rights reserved.
