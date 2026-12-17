# FieldKit — Local-First Field Service Management App for Technicians

FieldKit is a **local-first field service management desktop app** for owner-technicians, repair shops, and solo IT/service businesses. It combines **tickets, kanban job tracking, inventory, invoicing, time tracking, shipping logs, and customer management** in one encrypted Electron app — no cloud account required.

> Formerly *SyCo Business Suite*.

![FieldKit dashboard screenshot](docs/fieldkit-dashboard.png)

## Why FieldKit

If you run a repair bench, mobile tech business, or small IT service operation, FieldKit gives you a simple offline-friendly workflow for the work you actually do:

- Track service tickets from intake to done
- See jobs on a live kanban board
- Keep parts/inventory and purchase links in one place
- Build invoices from real work and inventory items
- Log shipments and post updates back to tickets
- Store everything locally in an encrypted `.syco` vault

## Key Features

### Ticketing / Service Desk
- Create, edit, search, and manage service tickets
- Statuses and sub-statuses: **Open** (Backlog, To Do), **In Progress** (Working, Review), **Resolved**, **Closed** (Archived, Done)
- Ticket thread/notes with internal and customer-visible updates
- One-click email via your system mail app (`mailto:`) using Thunderbird/Evolution/Outlook/etc.
- Quick email/text actions from ticket workflows
- Import customer inquiries from Thunderbird/Betterbird mail DB (configurable workflow in app)

### Live Status Kanban Board
- Kanban view grouped by ticket status
- Drag tickets between columns to update status
- Prompt for sub-status and reason/comment when moving tickets
- Responsive board layout with internal scrolling

### Inventory Management
- Track devices/parts, serials, quantity, price, and status
- Store purchase links (any URL) for quick re-ordering
- Assign inventory to technicians

### Invoicing
- Create invoices for clients
- Add line items manually or from inventory
- Per-line discounts and automatic totals
- Link invoices to tickets
- Plain-English summary of ticket notes/jargon for customer-friendly context (offline glossary, no API)

### Time Tracking & Appointments
- Log time against customers/tickets
- Manage appointments/scheduling data
- Useful for field work and billable service tracking

### Shipping Log
- Record shipments with tracking, destination, status, and notes
- Link shipments to tickets
- Post shipping updates to ticket threads (and optionally email customer)

### Encrypted Local Vault
- Data stored in a single encrypted `.syco` vault file
- AES-256-GCM + PBKDF2 (600k iterations), master-password based
- Local-first: your data stays on your machine (or wherever you store the vault)

### FieldNotes Companion Sync
- Sync tickets/customers/time to the [FieldNotes](https://github.com/Johnnyreyman/fieldnotes) mobile companion
- Export/import sync JSON for Syncthing/file-based workflows
- LAN sync option for same-network phone sync

## Screenshots

| Dashboard | Tickets | Kanban |
|---|---|---|
| ![FieldKit dashboard](docs/fieldkit-dashboard.png) | ![FieldKit tickets view](docs/fieldkit-tickets.png) | ![FieldKit kanban board](docs/fieldkit-kanban.png) |

## Tech Stack

- **Electron** desktop app
- **better-sqlite3** (local database inside encrypted vault workflow)
- **Vanilla JavaScript + HTML/CSS** (no heavy frontend framework)
- Local IPC-based main/renderer architecture

## Run Locally (Development)

```bash
cd fieldkit
npm install
npm start
```

On first run, sample data may be seeded depending on app state.

## Build / Package

```bash
npm run dist
```

Electron Builder config is included for Linux packaging (AppImage/rpm targets configured in `package.json`).

## Data & Privacy

- FieldKit is **local-first** and does **not** require a cloud account.
- Your business data is stored in the encrypted `.syco` vault you choose.
- Electron cache/config may live under `~/.config/FieldKit/` (platform dependent).

## Project Status

FieldKit is an actively used personal/small-business tool and evolves based on real field-service workflows. Expect practical features over bloat.

## Related Project

- **[FieldNotes](https://github.com/Johnnyreyman/fieldnotes)** — mobile companion app for tickets, customers, and time tracking in the field.

## SEO Keywords (for discoverability)

field service management software, field service app for technicians, repair shop ticketing system, local-first service desk, offline ticketing app, kanban for technicians, IT technician invoicing software, repair business inventory management, electron field service app, encrypted local business app, solo technician CRM, service ticket tracker

## License

MIT © Johnathan Reynolds / Synolvia Co. Technologies
