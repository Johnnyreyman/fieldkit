const { app, BrowserWindow, ipcMain, shell, dialog, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');
const { promisify } = require('util');
const Database = require('better-sqlite3');
const { buildInvoiceHtml, buildTicketNotesHtml } = require('./invoice-template');

const execFileAsync = promisify(execFile);
const VALENT_BUS = 'ca.andyholmes.Valent';
const VALENT_ROOT = '/ca/andyholmes/Valent';
const VALENT_DEVICE_IFACE = 'ca.andyholmes.Valent.Device';

let mainWindow;
let db;
let currentDbPath = null;
let groveServer = null;
const groveWindows = new Map();

function createFreshDb() {
  if (db) db.close();
  currentDbPath = ':memory:';
  db = new Database(currentDbPath);
  db.pragma('journal_mode = WAL');

  db.exec(`CREATE TABLE IF NOT EXISTS technicians (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    active INTEGER DEFAULT 1
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'device',
    serial TEXT,
    purchase_link TEXT,
    price REAL DEFAULT 0,
    quantity INTEGER DEFAULT 1,
    assigned_to INTEGER,
    status TEXT DEFAULT 'in_stock',
    notes TEXT
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS shipments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    item_id INTEGER,
    ticket_id INTEGER,
    to_name TEXT,
    to_address TEXT,
    shipped_at TEXT,
    tracking TEXT,
    notes TEXT,
    status_notes TEXT,
    status TEXT DEFAULT 'pending'
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS tickets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    customer_name TEXT,
    customer_email TEXT,
    customer_phone TEXT,
    description TEXT,
    status TEXT DEFAULT 'open',
    priority TEXT DEFAULT 'normal',
    assigned_to INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS ticket_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ticket_id INTEGER,
    author TEXT,
    message TEXT,
    is_internal INTEGER DEFAULT 0,
    source_message_id TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS ignored_inquiry_sources (
    source_message_id TEXT PRIMARY KEY
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS kanban_cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    column_key TEXT DEFAULT 'todo',
    assigned_to INTEGER,
    due_date TEXT,
    linked_ticket INTEGER,
    position INTEGER DEFAULT 0
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    address TEXT
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    price REAL DEFAULT 0,
    type TEXT DEFAULT 'service'
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS discounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'percent',
    value REAL DEFAULT 0
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS business (
    id INTEGER PRIMARY KEY,
    name TEXT,
    logo_base64 TEXT,
    venmo_qr_base64 TEXT,
    address TEXT,
    email TEXT,
    phone TEXT,
    website TEXT,
    email_signature TEXT,
    deletion_response TEXT,
    ticket_stale_days INTEGER DEFAULT 14,
    appt_calendar_source TEXT,
    appt_calendar_id TEXT,
    appt_duration INTEGER DEFAULT 60,
    appt_buffer INTEGER DEFAULT 15,
    appt_horizon_days INTEGER DEFAULT 14,
    appt_day_start TEXT DEFAULT '09:00',
    appt_day_end TEXT DEFAULT '17:00'
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS appointments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    client_id INTEGER,
    ticket_id INTEGER,
    tech_id INTEGER,
    start_at TEXT,
    end_at TEXT,
    location TEXT,
    notes TEXT,
    status TEXT DEFAULT 'scheduled',
    calendar_event_id TEXT,
    calendar_event_cal_id TEXT,
    calendar_event_source TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  )`);

  db.exec(`CREATE TABLE IF NOT EXISTS time_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER,
    description TEXT,
    hours REAL DEFAULT 0,
    rate REAL DEFAULT 0,
    date TEXT,
    invoice_id INTEGER,
    product_id INTEGER,
    service TEXT,
    ticket_id INTEGER
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER,
    number TEXT,
    status TEXT DEFAULT 'draft',
    issue_date TEXT,
    due_date TEXT,
    notes TEXT,
    ticket_id INTEGER
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS invoice_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    invoice_id INTEGER,
    description TEXT,
    quantity INTEGER DEFAULT 1,
    unit_price REAL DEFAULT 0,
    discount REAL DEFAULT 0,
    discount_id INTEGER,
    discount_name TEXT,
    discount_type TEXT DEFAULT 'percent',
    discount_value REAL DEFAULT 0,
    linked_item_id INTEGER,
    time_entry_id INTEGER
  )`);
}

function dumpDb() {
  if (!db) return {};
  const tables = ['technicians','items','shipments','tickets','ticket_threads','kanban_cards','clients','products','discounts','business','appointments','time_entries','invoices','invoice_lines','ignored_inquiry_sources'];
  const out = { meta: { exportedAt: new Date().toISOString() } };
  for (const t of tables) {
    try { out[t] = db.prepare(`SELECT * FROM ${t}`).all(); } catch { out[t] = []; }
  }
  return out;
}

function importData(data) {
  if (!db || !data) return;
  createFreshDb(); // reset
  const insert = (table, rows) => {
    if (!rows || !rows.length) return;
    const cols = Object.keys(rows[0]);
    const sql = `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=> '?').join(',')})`;
    const stmt = db.prepare(sql);
    for (const row of rows) {
      stmt.run(...cols.map(c => row[c]));
    }
  };
  insert('technicians', data.technicians);
  insert('items', data.items);
  insert('shipments', data.shipments);
  insert('tickets', data.tickets);
  insert('ticket_threads', data.ticket_threads);
  insert('kanban_cards', data.kanban_cards);
  insert('clients', data.clients);
  insert('products', data.products);
  insert('discounts', data.discounts || []);
  if (data.business && data.business.length) {
    // Older vaults may still contain SMTP credentials. FieldKit now relies on
    // Betterbird / the system mail app, so drop those keys on import.
    const legacySmtp = ['smtp_host','smtp_port','smtp_secure','smtp_user','smtp_pass','smtp_from','smtp_enabled'];
    const rows = data.business.map(row => {
      const clean = { ...row };
      for (const key of legacySmtp) delete clean[key];
      return clean;
    });
    insert('business', rows);
  }
  insert('appointments', data.appointments || []);
  insert('time_entries', data.time_entries || []);
  insert('invoices', data.invoices);
  insert('invoice_lines', data.invoice_lines);
  insert('ignored_inquiry_sources', data.ignored_inquiry_sources || []);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile('index.html');
}

// Grove Field walks: serve the bundled Field app locally so it gets a normal
// http origin (localStorage and relative assets behave like the web build).
const GROVE_ROOT = path.join(__dirname, 'grove-field');
const GROVE_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

async function groveBaseUrl() {
  if (!groveServer) {
    const http = require('http');
    const server = http.createServer((req, res) => {
      const clean = decodeURIComponent((req.url || '/').split('?')[0]);
      const relative = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
      const file = path.resolve(GROVE_ROOT, relative);
      if (!file.startsWith(GROVE_ROOT + path.sep)) {
        res.writeHead(403); res.end('forbidden'); return;
      }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, {
          'Content-Type': GROVE_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-store'
        });
        res.end(data);
      });
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    groveServer = server;
  }
  return `http://127.0.0.1:${groveServer.address().port}/`;
}

function groveTicketContext(ticket) {
  return {
    id: ticket.id,
    title: ticket.title,
    customer_name: ticket.customer_name,
    customer_email: ticket.customer_email,
    customer_phone: ticket.customer_phone,
    description: ticket.description
  };
}

app.whenReady().then(() => {
  createFreshDb(); // start empty, vault will load data
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  if (groveServer) {
    try { groveServer.close(); } catch (e) {}
    groveServer = null;
  }
});

// IPC handlers for DB
function rowToObj(row) { return row; }

// Technicians
ipcMain.handle('tech:list', () => db.prepare('SELECT * FROM technicians ORDER BY name').all());
ipcMain.handle('tech:add', (e, data) => {
  const stmt = db.prepare('INSERT INTO technicians (name,email,phone,active) VALUES (?,?,?,?)');
  const info = stmt.run(data.name, data.email || '', data.phone || '', 1);
  return { id: info.lastInsertRowid };
});
ipcMain.handle('tech:update', (e, id, data) => {
  db.prepare('UPDATE technicians SET name=?, email=?, phone=?, active=? WHERE id=?')
    .run(data.name, data.email, data.phone, data.active ? 1 : 0, id);
  return { ok: true };
});
ipcMain.handle('tech:delete', (e, id) => {
  db.prepare('DELETE FROM technicians WHERE id=?').run(id);
  return { ok: true };
});

// Items / Inventory
ipcMain.handle('item:list', () => {
  return db.prepare(`
    SELECT i.*, t.name as assigned_name
    FROM items i
    LEFT JOIN technicians t ON t.id = i.assigned_to
    ORDER BY i.name
  `).all();
});
ipcMain.handle('item:add', (e, data) => {
  const stmt = db.prepare(`INSERT INTO items (name,type,serial,purchase_link,price,quantity,assigned_to,status,notes)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  const info = stmt.run(
    data.name, data.type || 'device', data.serial || '', data.purchase_link || '',
    data.price || 0, data.quantity || 1, data.assigned_to || null, data.status || 'in_stock', data.notes || ''
  );
  return { id: info.lastInsertRowid };
});
ipcMain.handle('item:update', (e, id, data) => {
  db.prepare(`UPDATE items SET name=?, type=?, serial=?, purchase_link=?, price=?, quantity=?, assigned_to=?, status=?, notes=? WHERE id=?`)
    .run(data.name, data.type, data.serial, data.purchase_link, data.price, data.quantity, data.assigned_to, data.status, data.notes, id);
  return { ok: true };
});
ipcMain.handle('item:delete', (e, id) => {
  db.prepare('DELETE FROM items WHERE id=?').run(id);
  return { ok: true };
});

// Shipments
function shipmentMessage(s) {
  const item = s.item_name || (s.item_id ? 'Item #' + s.item_id : 'Shipment #' + s.id);
  const lines = [`Shipping update — ${item}`];
  if (s.to_name) lines.push(`To: ${s.to_name}`);
  lines.push(`Status: ${(s.status || 'pending').replace(/_/g, ' ')}`);
  if (s.tracking) lines.push(`Tracking: ${s.tracking}`);
  if (s.shipped_at) lines.push(`Shipped: ${String(s.shipped_at).slice(0, 16).replace('T', ' ')}`);
  if (s.status_notes) lines.push(`Status notes: ${s.status_notes}`);
  if (s.notes) lines.push(`Notes: ${s.notes}`);
  return lines.join('\n');
}

function getShipmentWithItem(id) {
  return db.prepare('SELECT s.*, i.name as item_name FROM shipments s LEFT JOIN items i ON i.id=s.item_id WHERE s.id=?').get(id);
}

function postShipmentUpdate(shipmentId, opts = {}) {
  const s = getShipmentWithItem(shipmentId);
  if (!s) return { ok: false, error: 'Shipment not found' };
  if (!s.ticket_id) return { ok: false, error: 'Shipment is not linked to a ticket' };
  const ticket = db.prepare('SELECT id FROM tickets WHERE id=?').get(s.ticket_id);
  if (!ticket) return { ok: false, error: 'Linked ticket not found' };
  const message = String(opts.message || '').trim() || shipmentMessage(s);
  const author = opts.author || 'Shipping';
  const info = db.prepare('INSERT INTO ticket_threads (ticket_id,author,message,is_internal) VALUES (?,?,?,?)')
    .run(s.ticket_id, author, message, opts.internal ? 1 : 0);
  db.prepare("UPDATE tickets SET updated_at=datetime('now') WHERE id=?").run(s.ticket_id);
  return { ok: true, id: info.lastInsertRowid, ticket_id: s.ticket_id, message };
}

ipcMain.handle('ship:list', () => db.prepare(`
  SELECT s.*, i.name as item_name, tk.title as ticket_title
  FROM shipments s
  LEFT JOIN items i ON i.id=s.item_id
  LEFT JOIN tickets tk ON tk.id=s.ticket_id
  ORDER BY s.shipped_at DESC
`).all());
ipcMain.handle('ship:add', (e, data) => {
  const info = db.prepare('INSERT INTO shipments (item_id,ticket_id,to_name,to_address,shipped_at,tracking,notes,status_notes,status) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(data.item_id || null, data.ticket_id || null, data.to_name, data.to_address || '', data.shipped_at || new Date().toISOString(), data.tracking || '', data.notes || '', data.status_notes || '', data.status || 'pending');
  const id = info.lastInsertRowid;
  const post = data.ticket_id && data.post_update ? postShipmentUpdate(id, { internal: data.update_internal }) : null;
  return { id, post };
});
ipcMain.handle('ship:update', (e, id, data) => {
  db.prepare('UPDATE shipments SET item_id=?, ticket_id=?, to_name=?, to_address=?, shipped_at=?, tracking=?, notes=?, status_notes=?, status=? WHERE id=?')
    .run(data.item_id || null, data.ticket_id || null, data.to_name, data.to_address || '', data.shipped_at || new Date().toISOString(), data.tracking || '', data.notes || '', data.status_notes || '', data.status || 'pending', id);
  const post = data.ticket_id && data.post_update ? postShipmentUpdate(id, { internal: data.update_internal }) : null;
  return { ok: true, post };
});
ipcMain.handle('ship:updateStatus', (e, id, status, opts = {}) => {
  db.prepare('UPDATE shipments SET status=? WHERE id=?').run(status || 'pending', id);
  const post = opts.postUpdate ? postShipmentUpdate(id, { internal: opts.internal, message: opts.message }) : null;
  return { ok: true, post };
});
ipcMain.handle('ship:postUpdate', (e, id, opts = {}) => postShipmentUpdate(id, opts));

// Tickets
ipcMain.handle('ticket:list', () => {
  return db.prepare(`
    SELECT tk.*, t.name as tech_name
    FROM tickets tk
    LEFT JOIN technicians t ON t.id = tk.assigned_to
    ORDER BY tk.updated_at DESC
  `).all();
});
ipcMain.handle('ticket:get', (e, id) => {
  const tk = db.prepare('SELECT tk.*, t.name as tech_name FROM tickets tk LEFT JOIN technicians t ON t.id=tk.assigned_to WHERE tk.id=?').get(id);
  const threads = db.prepare('SELECT * FROM ticket_threads WHERE ticket_id=? ORDER BY created_at').all(id);
  return { ...tk, threads };
});
ipcMain.handle('ticket:add', (e, data) => {
  const info = db.prepare(`INSERT INTO tickets (title,customer_name,customer_email,customer_phone,description,status,priority,assigned_to)
    VALUES (?,?,?,?,?,?,?,?)`).run(data.title, data.customer_name || '', data.customer_email || '', data.customer_phone || '',
      data.description || '', data.status || 'open', data.priority || 'normal', data.assigned_to || null);
  const tid = info.lastInsertRowid;
  db.prepare('INSERT INTO ticket_threads (ticket_id,author,message) VALUES (?,?,?)').run(tid, 'System', 'Ticket created');
  return { id: tid };
});
ipcMain.handle('ticket:update', (e, id, data) => {
  db.prepare(`UPDATE tickets SET title=?, customer_name=?, customer_email=?, customer_phone=?, description=?, status=?, priority=?, assigned_to=?, updated_at=datetime('now') WHERE id=?`)
    .run(data.title, data.customer_name, data.customer_email, data.customer_phone, data.description, data.status, data.priority, data.assigned_to, id);
  return { ok: true };
});
ipcMain.handle('ticket:addThread', (e, ticketId, author, message, isInternal) => {
  const info = db.prepare('INSERT INTO ticket_threads (ticket_id,author,message,is_internal) VALUES (?,?,?,?)')
    .run(ticketId, author || 'Tech', message, isInternal ? 1 : 0);
  db.prepare("UPDATE tickets SET updated_at=datetime('now') WHERE id=?").run(ticketId);
  return { id: info.lastInsertRowid };
});

// Open a lightweight Grove Field window linked to this ticket.
ipcMain.handle('grove:openTicket', async (e, ticketId) => {
  const ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId);
  if (!ticket) return { ok: false, error: 'Ticket not found.' };
  if (!fs.existsSync(path.join(GROVE_ROOT, 'index.html'))) {
    return { ok: false, error: 'Grove Field bundle is missing. Run npm run grove:refresh.' };
  }
  const key = String(ticket.id);
  const existing = groveWindows.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return { ok: true, reused: true };
  }
  const base = await groveBaseUrl();
  const params = new URLSearchParams({ ticket: JSON.stringify(groveTicketContext(ticket)) });
  const win = new BrowserWindow({
    width: 480,
    height: 820,
    minWidth: 390,
    minHeight: 560,
    title: `Grove Field · Ticket #${ticket.id}`,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'grove-preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  groveWindows.set(key, win);
  win.on('closed', () => groveWindows.delete(key));
  try {
    await win.loadURL(`${base}?${params.toString()}`);
    return { ok: true };
  } catch (error) {
    win.destroy();
    return { ok: false, error: error.message || 'Could not open Grove Field.' };
  }
});

ipcMain.handle('grove:submitNotes', async (e, payload) => {
  if (!payload || !payload.ticketId) return { ok: false, error: 'No ticket is linked.' };
  const ticket = db.prepare('SELECT id FROM tickets WHERE id=?').get(payload.ticketId);
  if (!ticket) return { ok: false, error: 'That ticket no longer exists.' };
  const message = String(payload.message || '').trim();
  if (!message) return { ok: false, error: 'There are no notes to send.' };
  const info = db.prepare('INSERT INTO ticket_threads (ticket_id,author,message,is_internal) VALUES (?,?,?,?)')
    .run(payload.ticketId, 'Grove Field', message, 1);
  db.prepare("UPDATE tickets SET updated_at=datetime('now') WHERE id=?").run(payload.ticketId);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('grove:notesSent', {
      ticketId: payload.ticketId,
      threadId: Number(info.lastInsertRowid)
    });
  }
  return { ok: true, id: Number(info.lastInsertRowid) };
});

ipcMain.handle('grove:close', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win && !win.isDestroyed()) win.close();
  return { ok: true };
});
ipcMain.handle('ticket:delete', async (e, id) => {
  const ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(id);
  if (!ticket) {
    db.prepare('DELETE FROM tickets WHERE id=?').run(id);
    return { ok: true };
  }

  // Record any inquiry source message IDs so the checker won't recreate from them
  const sources = db.prepare('SELECT DISTINCT source_message_id FROM ticket_threads WHERE ticket_id=? AND source_message_id IS NOT NULL').all(id);
  for (const s of sources) {
    if (s.source_message_id) {
      db.prepare('INSERT OR IGNORE INTO ignored_inquiry_sources (source_message_id) VALUES (?)').run(s.source_message_id);
    }
  }

  // Send custom deletion response email if customer has email and setting is configured
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const responseTemplate = (biz.deletion_response || '').trim();
  let emailSent = false;

  if (ticket.customer_email && responseTemplate) {
    try {
      const subject = encodeURIComponent(`Ticket #${id} Deleted: ${ticket.title || 'Support Request'}`);
      let bodyText = responseTemplate
        .replace(/\{name\}/gi, ticket.customer_name || 'there')
        .replace(/\{customer_name\}/gi, ticket.customer_name || 'there')
        .replace(/\{ticket_id\}/gi, String(id))
        .replace(/\{id\}/gi, String(id))
        .replace(/\{ticket_title\}/gi, ticket.title || '')
        .replace(/\{title\}/gi, ticket.title || '');

      const footer = (biz.email_signature && biz.email_signature.trim())
        ? '\n\n' + biz.email_signature.trim()
        : '';

      const fullBody = encodeURIComponent(bodyText + footer);
      const mailto = `mailto:${encodeURIComponent(ticket.customer_email)}?subject=${subject}&body=${fullBody}`;
      await shell.openExternal(mailto);
      emailSent = true;
    } catch (err) {
      // mailto failed, continue with delete
    }
  }

  db.prepare('DELETE FROM ticket_threads WHERE ticket_id=?').run(id);
  db.prepare('DELETE FROM tickets WHERE id=?').run(id);
  return { ok: true, ignoredSources: sources.length, emailSent };
});

// Kanban
ipcMain.handle('kanban:list', () => {
  return db.prepare(`
    SELECT kc.*, t.name as tech_name, tk.title as ticket_title
    FROM kanban_cards kc
    LEFT JOIN technicians t ON t.id = kc.assigned_to
    LEFT JOIN tickets tk ON tk.id = kc.linked_ticket
    ORDER BY kc.column_key, kc.position, kc.id
  `).all();
});
ipcMain.handle('kanban:add', (e, data) => {
  const maxPos = db.prepare('SELECT MAX(position) as p FROM kanban_cards WHERE column_key=?').get(data.column_key || 'todo').p || 0;
  const info = db.prepare(`INSERT INTO kanban_cards (title,description,column_key,assigned_to,due_date,linked_ticket,position)
    VALUES (?,?,?,?,?,?,?)`).run(data.title, data.description || '', data.column_key || 'todo', data.assigned_to || null, data.due_date || '', data.linked_ticket || null, maxPos + 1);
  return { id: info.lastInsertRowid };
});
ipcMain.handle('kanban:move', (e, id, columnKey, position) => {
  db.prepare('UPDATE kanban_cards SET column_key=?, position=? WHERE id=?').run(columnKey, position, id);
  return { ok: true };
});
ipcMain.handle('kanban:update', (e, id, data) => {
  db.prepare('UPDATE kanban_cards SET title=?, description=?, assigned_to=?, due_date=?, linked_ticket=? WHERE id=?')
    .run(data.title, data.description, data.assigned_to, data.due_date, data.linked_ticket, id);
  return { ok: true };
});
ipcMain.handle('kanban:delete', (e, id) => {
  db.prepare('DELETE FROM kanban_cards WHERE id=?').run(id);
  return { ok: true };
});

// Clients
ipcMain.handle('client:list', () => db.prepare('SELECT * FROM clients ORDER BY name').all());
ipcMain.handle('client:add', (e, data) => {
  const info = db.prepare('INSERT INTO clients (name,email,phone,address) VALUES (?,?,?,?)')
    .run(data.name, data.email || '', data.phone || '', data.address || '');
  return { id: info.lastInsertRowid };
});
ipcMain.handle('client:update', (e, id, data) => {
  db.prepare('UPDATE clients SET name=?, email=?, phone=?, address=? WHERE id=?')
    .run(data.name, data.email || '', data.phone || '', data.address || '', id);
  return { ok: true };
});
ipcMain.handle('client:delete', (e, id) => {
  db.prepare('DELETE FROM clients WHERE id=?').run(id);
  return { ok: true };
});

// Products / Services (premade line items for invoicing)
ipcMain.handle('product:list', () => db.prepare('SELECT * FROM products ORDER BY name').all());
ipcMain.handle('product:search', (e, q) => {
  const like = '%' + (q || '') + '%';
  return db.prepare('SELECT * FROM products WHERE name LIKE ? OR description LIKE ? ORDER BY name LIMIT 20').all(like, like);
});
ipcMain.handle('product:add', (e, data) => {
  const info = db.prepare('INSERT INTO products (name, description, price, type) VALUES (?,?,?,?)')
    .run(data.name, data.description || '', data.price || 0, data.type || 'service');
  return { id: info.lastInsertRowid };
});
ipcMain.handle('product:update', (e, id, data) => {
  db.prepare('UPDATE products SET name=?, description=?, price=?, type=? WHERE id=?')
    .run(data.name, data.description || '', data.price || 0, data.type || 'service', id);
  return { ok: true };
});
ipcMain.handle('product:delete', (e, id) => {
  db.prepare('DELETE FROM products WHERE id=?').run(id);
  return { ok: true };
});

// Discounts available for invoice lines
function normalizeDiscount(data) {
  const name = String((data && data.name) || '').trim();
  if (!name) return null;
  const type = data.type === 'fixed' ? 'fixed' : 'percent';
  let value = Number(data.value) || 0;
  if (value < 0) value = 0;
  if (type === 'percent') value = Math.min(100, value);
  return { name, type, value };
}
ipcMain.handle('discount:list', () => db.prepare('SELECT * FROM discounts ORDER BY name').all());
ipcMain.handle('discount:add', (e, data) => {
  const discount = normalizeDiscount(data);
  if (!discount) return { ok: false, error: 'Name is required' };
  const info = db.prepare('INSERT INTO discounts (name, type, value) VALUES (?,?,?)')
    .run(discount.name, discount.type, discount.value);
  return { ok: true, id: info.lastInsertRowid };
});
ipcMain.handle('discount:update', (e, id, data) => {
  const discount = normalizeDiscount(data);
  if (!discount) return { ok: false, error: 'Name is required' };
  db.prepare('UPDATE discounts SET name=?, type=?, value=? WHERE id=?')
    .run(discount.name, discount.type, discount.value, id);
  return { ok: true };
});
ipcMain.handle('discount:delete', (e, id) => {
  db.prepare('DELETE FROM discounts WHERE id=?').run(id);
  return { ok: true };
});

// Business settings (logo, venmo qr, etc)
ipcMain.handle('business:get', () => db.prepare('SELECT * FROM business LIMIT 1').get() || {});
ipcMain.handle('business:save', (e, data) => {
  const existing = db.prepare('SELECT id FROM business LIMIT 1').get();
  const staleDays = data.ticket_stale_days === '' || data.ticket_stale_days == null
    ? null : Math.max(0, parseInt(data.ticket_stale_days, 10) || 0);
  const apptDuration = data.appt_duration == null || data.appt_duration === ''
    ? 60 : Math.max(15, parseInt(data.appt_duration, 10) || 60);
  const apptBuffer = data.appt_buffer == null || data.appt_buffer === ''
    ? 15 : Math.max(0, parseInt(data.appt_buffer, 10) || 0);
  const apptHorizon = data.appt_horizon_days == null || data.appt_horizon_days === ''
    ? 14 : Math.max(1, parseInt(data.appt_horizon_days, 10) || 14);
  if (existing) {
    db.prepare(`UPDATE business SET name=?, logo_base64=?, venmo_qr_base64=?, address=?, email=?, phone=?, website=?, email_signature=?, deletion_response=?,
        ticket_stale_days=?, appt_calendar_source=?, appt_calendar_id=?, appt_duration=?, appt_buffer=?, appt_horizon_days=?, appt_day_start=?, appt_day_end=? WHERE id=?`)
      .run(data.name || '', data.logo_base64 || '', data.venmo_qr_base64 || '', data.address || '', data.email || '', data.phone || '', data.website || '', data.email_signature || '', data.deletion_response || '',
        staleDays, data.appt_calendar_source || '', data.appt_calendar_id || '', apptDuration, apptBuffer, apptHorizon,
        data.appt_day_start || '09:00', data.appt_day_end || '17:00', existing.id);
  } else {
    db.prepare(`INSERT INTO business (name, logo_base64, venmo_qr_base64, address, email, phone, website, email_signature, deletion_response,
        ticket_stale_days, appt_calendar_source, appt_calendar_id, appt_duration, appt_buffer, appt_horizon_days, appt_day_start, appt_day_end) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(data.name || '', data.logo_base64 || '', data.venmo_qr_base64 || '', data.address || '', data.email || '', data.phone || '', data.website || '', data.email_signature || '', data.deletion_response || '',
        staleDays, data.appt_calendar_source || '', data.appt_calendar_id || '', apptDuration, apptBuffer, apptHorizon,
        data.appt_day_start || '09:00', data.appt_day_end || '17:00');
  }
  return { ok: true };
});

// --- Calendars (Thunderbird / Betterbird) and appointments -------------------
function calendarSearchRoots() {
  const home = app.getPath('home');
  return [
    path.join(home, '.var', 'app', 'eu.betterbird.Betterbird', '.thunderbird'),
    path.join(home, '.thunderbird'),
    path.join(home, '.mozilla-thunderbird'),
    path.join(home, 'snap', 'thunderbird', 'common', '.thunderbird'),
    path.join(home, '.config', 'betterbird'),
  ];
}

function findCalendarDatabases() {
  const found = [];
  for (const root of calendarSearchRoots()) {
    if (!fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
        } else if (ent.name === 'local.sqlite' && full.includes(`${path.sep}calendar-data${path.sep}`)) {
          try {
            const st = fs.statSync(full);
            found.push({ path: full, profile: path.dirname(path.dirname(full)), mtime: st.mtimeMs, size: st.size || 0 });
          } catch {}
        }
      }
    }
  }
  const seen = new Set();
  return found
    .filter(f => !seen.has(f.path) && seen.add(f.path))
    .sort((a, b) => b.mtime - a.mtime || b.size - a.size);
}

function calendarPrefsNames(profileDir) {
  const names = {};
  try {
    const prefs = fs.readFileSync(path.join(profileDir, 'prefs.js'), 'utf8');
    const re = /user_pref\("calendar\.registry\.([^"]+)\.name",\s*"(.*)"\);/g;
    let m;
    while ((m = re.exec(prefs))) names[m[1]] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  } catch {}
  return names;
}

function withCalendarCopy(dbPath, fn) {
  const tmp = path.join(app.getPath('temp'), `fieldkit-cal-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
  fs.copyFileSync(dbPath, tmp);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(dbPath + suffix)) {
      try { fs.copyFileSync(dbPath + suffix, tmp + suffix); } catch {}
    }
  }
  let cdb;
  try {
    cdb = new Database(tmp, { readonly: true, fileMustExist: true });
    return fn(cdb);
  } finally {
    try { if (cdb) cdb.close(); } catch {}
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(tmp + suffix); } catch {}
    }
  }
}

function prTimeToMs(v) {
  const n = Number(v) || 0;
  if (!n) return 0;
  return n > 1e14 ? Math.round(n / 1000) : n;
}

function readCalendarEvents(dbPath, fromMs, toMs, calendarId) {
  return withCalendarCopy(dbPath, (cdb) => {
    let rows = [];
    try {
      rows = cdb.prepare('SELECT cal_id, id, title, event_start, event_end, flags FROM cal_events').all();
    } catch { return []; }
    const profile = path.dirname(path.dirname(dbPath));
    const names = calendarPrefsNames(profile);
    const out = [];
    for (const r of rows) {
      if (calendarId && String(r.cal_id) !== String(calendarId)) continue;
      const start = prTimeToMs(r.event_start);
      const end = prTimeToMs(r.event_end) || (start + 60 * 60000);
      if (!start || end < fromMs || start > toMs) continue;
      out.push({
        id: String(r.id || ''),
        calendarId: String(r.cal_id || ''),
        calendarName: names[r.cal_id] || String(r.cal_id || 'Calendar'),
        title: r.title || 'Busy',
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        source: dbPath
      });
    }
    return out;
  });
}

function configuredCalendarDbs() {
  const all = findCalendarDatabases();
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  if (biz.appt_calendar_source && all.some(d => d.path === biz.appt_calendar_source)) {
    return all.filter(d => d.path === biz.appt_calendar_source);
  }
  return all;
}

function collectCalendarEvents(fromMs, toMs, opts = {}) {
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const source = opts.source || biz.appt_calendar_source || '';
  const calendarId = opts.calendarId || biz.appt_calendar_id || '';
  let dbs = findCalendarDatabases();
  if (source && dbs.some(d => d.path === source)) dbs = dbs.filter(d => d.path === source);
  const events = [];
  for (const d of dbs) {
    try { events.push(...readCalendarEvents(d.path, fromMs, toMs, calendarId)); } catch {}
  }
  return events;
}

ipcMain.handle('calendar:list', () => {
  const dbs = findCalendarDatabases();
  const calendars = [];
  const profiles = [];
  const seen = new Set();
  for (const d of dbs) {
    const names = calendarPrefsNames(d.profile);
    profiles.push({ path: d.path, profile: d.profile, label: path.basename(d.profile) || d.profile });
    let ids = Object.keys(names);
    try {
      ids = ids.concat(withCalendarCopy(d.path, cdb =>
        cdb.prepare('SELECT DISTINCT cal_id FROM cal_events').all().map(r => String(r.cal_id))
      ));
    } catch {}
    for (const id of [...new Set(ids)]) {
      if (!id) continue;
      const key = `${d.path}|${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      calendars.push({ id, name: names[id] || id, source: d.path, profile: d.profile });
    }
  }
  return { profiles, calendars };
});

ipcMain.handle('calendar:events', (e, opts = {}) => {
  const from = opts.from ? new Date(opts.from).getTime() : Date.now();
  const to = opts.to ? new Date(opts.to).getTime() : Date.now() + 30 * 86400000;
  return collectCalendarEvents(from, to, opts);
});

// --- Calendar writes ---------------------------------------------------------
// Appointments live in the encrypted vault, but (with the admin's permission)
// they are also written straight into the Thunderbird / Betterbird calendar
// database so they show up in the calendar app without an import step.
const CAL_ITEM_FLAG_HAS_PROPERTIES = 4;

function calendarIdsForPath(dbPath) {
  const profile = path.dirname(path.dirname(dbPath));
  const names = calendarPrefsNames(profile);
  let ids = Object.keys(names);
  try {
    ids = ids.concat(withCalendarCopy(dbPath, cdb =>
      cdb.prepare('SELECT DISTINCT cal_id FROM cal_events').all().map(r => String(r.cal_id))
    ));
  } catch {}
  return [...new Set(ids.filter(Boolean))];
}

function resolveCalendarTarget(appt, opts = {}) {
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const dbs = findCalendarDatabases();
  if (!dbs.length) {
    return { error: 'No Thunderbird / Betterbird calendar database was found. Open the calendar app once, then try again.' };
  }
  let source = opts.source || biz.appt_calendar_source || (appt && appt.calendar_event_source) || '';
  if (!source || !dbs.some(d => d.path === source)) source = dbs[0].path;
  const ids = calendarIdsForPath(source);
  let calendarId = opts.calendarId || biz.appt_calendar_id || (appt && appt.calendar_event_cal_id) || '';
  if (!calendarId || !ids.includes(calendarId)) calendarId = ids[0] || '';
  if (!calendarId) {
    return { error: 'No writable calendar was found in the selected Thunderbird / Betterbird profile.' };
  }
  return { source, calendarId };
}

function friendlyCalendarError(err) {
  const msg = String((err && err.message) || err || '');
  if (/locked|busy/i.test(msg)) {
    return 'The calendar database is locked. Close Thunderbird / Betterbird, then try again.';
  }
  if (/readonly|read-only|attempt to write/i.test(msg)) {
    return 'The calendar database is read-only. Check the permissions on the Thunderbird / Betterbird profile.';
  }
  return msg || 'Could not write to the calendar database.';
}

function withWritableCalendar(dbPath, fn) {
  let cdb;
  try {
    cdb = new Database(dbPath, { fileMustExist: true, timeout: 6000 });
    return cdb.transaction(() => fn(cdb))();
  } finally {
    try { if (cdb) cdb.close(); } catch {}
  }
}

function deleteCalendarEventRows(cdb, calendarId, eventId) {
  if (!eventId) return;
  const targets = [
    ['cal_events', 'id'],
    ['cal_properties', 'item_id'],
    ['cal_parameters', 'item_id'],
    ['cal_attendees', 'item_id'],
    ['cal_relations', 'item_id'],
    ['cal_attachments', 'item_id'],
    ['cal_alarms', 'item_id'],
    ['cal_recurrence', 'item_id']
  ];
  for (const [table, column] of targets) {
    let columns = [];
    try { columns = cdb.pragma(`table_info(${table})`).map(c => c.name); } catch {}
    if (!columns.includes(column)) continue;
    cdb.prepare(`DELETE FROM ${table} WHERE cal_id=? AND ${column}=?`).run(calendarId, eventId);
  }
}

function appointmentEventId(appt, existing) {
  if (existing) return existing;
  const rand = Math.random().toString(36).slice(2, 10);
  return `fieldkit-${appt.id}-${Date.now()}-${rand}@fieldkit.local`;
}

function insertCalendarEventRows(cdb, calendarId, eventId, appt) {
  const startMs = new Date(appt.start_at).getTime();
  if (!Number.isFinite(startMs)) throw new Error('Invalid appointment start time.');
  const endMs = appt.end_at ? new Date(appt.end_at).getTime() : startMs + 60 * 60000;
  const endValue = Number.isFinite(endMs) && endMs > startMs ? endMs : startMs + 60 * 60000;

  const properties = [];
  if (appt.notes) properties.push(['DESCRIPTION', String(appt.notes)]);
  if (appt.location) properties.push(['LOCATION', String(appt.location)]);

  let flags = 0;
  if (properties.length) flags |= CAL_ITEM_FLAG_HAS_PROPERTIES;

  const createdUs = Date.now() * 1000;
  const startUs = startMs * 1000;
  const endUs = endValue * 1000;

  cdb.prepare(`INSERT INTO cal_events
      (cal_id, id, time_created, last_modified, title, priority, privacy, ical_status, flags,
       event_start, event_start_tz, event_end, event_end_tz, event_stamp,
       recurrence_id, recurrence_id_tz, alarm_last_ack)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    calendarId, eventId, createdUs, createdUs, String(appt.title || 'Appointment'),
    null, null, null, flags,
    startUs, 'UTC', endUs, 'UTC', createdUs,
    null, null, null
  );

  if (!properties.length) return;
  const propColumns = cdb.pragma('table_info(cal_properties)').map(c => c.name);
  const hasIcalStringList = propColumns.includes('icalStringList');
  const sql = hasIcalStringList
    ? `INSERT INTO cal_properties (cal_id, item_id, recurrence_id, recurrence_id_tz, key, value, icalStringList) VALUES (?,?,?,?,?,?,?)`
    : `INSERT INTO cal_properties (cal_id, item_id, recurrence_id, recurrence_id_tz, key, value) VALUES (?,?,?,?,?,?)`;
  for (const [key, value] of properties) {
    const args = [calendarId, eventId, null, null, key, value];
    if (hasIcalStringList) args.push(null);
    cdb.prepare(sql).run(...args);
  }
}

function removeAppointmentFromCalendar(appt) {
  if (!appt || !appt.calendar_event_id) return { ok: true, skipped: true };
  const source = appt.calendar_event_source || '';
  const calendarId = appt.calendar_event_cal_id || '';
  if (!source || !calendarId) return { ok: true, skipped: true };
  const dbs = findCalendarDatabases();
  if (!dbs.some(d => d.path === source)) return { ok: true, skipped: true };
  try {
    withWritableCalendar(source, cdb => deleteCalendarEventRows(cdb, calendarId, appt.calendar_event_id));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: friendlyCalendarError(err) };
  }
}

function writeAppointmentToCalendar(appt, opts = {}) {
  if (!appt) return { ok: false, error: 'Appointment not found.' };
  const target = resolveCalendarTarget(appt, opts);
  if (target.error) return { ok: false, error: target.error };

  const sameTarget = appt.calendar_event_source === target.source &&
    appt.calendar_event_cal_id === target.calendarId;
  if (appt.calendar_event_id && !sameTarget) {
    const removed = removeAppointmentFromCalendar(appt);
    if (!removed.ok) return removed;
  }

  const eventId = appointmentEventId(appt, sameTarget ? appt.calendar_event_id : '');
  try {
    withWritableCalendar(target.source, cdb => {
      deleteCalendarEventRows(cdb, target.calendarId, eventId);
      insertCalendarEventRows(cdb, target.calendarId, eventId, appt);
    });
  } catch (err) {
    return { ok: false, error: friendlyCalendarError(err) };
  }

  db.prepare('UPDATE appointments SET calendar_event_id=?, calendar_event_cal_id=?, calendar_event_source=? WHERE id=?')
    .run(eventId, target.calendarId, target.source, appt.id);
  appt.calendar_event_id = eventId;
  appt.calendar_event_cal_id = target.calendarId;
  appt.calendar_event_source = target.source;
  return {
    ok: true,
    eventId,
    calendarId: target.calendarId,
    source: target.source,
    message: 'Written to the calendar database. Restart Thunderbird / Betterbird (or reload the calendar) to see it.'
  };
}

function listAppointments() {
  return db.prepare(`
    SELECT a.*, c.name as client_name, tk.title as ticket_title, t.name as tech_name
    FROM appointments a
    LEFT JOIN clients c ON c.id = a.client_id
    LEFT JOIN tickets tk ON tk.id = a.ticket_id
    LEFT JOIN technicians t ON t.id = a.tech_id
    ORDER BY a.start_at ASC, a.id ASC
  `).all();
}
ipcMain.handle('appointments:list', () => listAppointments());
ipcMain.handle('appointments:add', (e, data) => {
  const title = String((data && data.title) || '').trim();
  const start = String((data && data.start_at) || '').trim();
  if (!title) return { ok: false, error: 'A title is required.' };
  if (!start) return { ok: false, error: 'A start time is required.' };
  const startMs = new Date(start).getTime();
  if (!Number.isFinite(startMs)) return { ok: false, error: 'Invalid start time.' };
  const end = data.end_at || localSlotIso(new Date(startMs + (Number(data.duration) || 60) * 60000));
  const info = db.prepare(`INSERT INTO appointments (title, client_id, ticket_id, tech_id, start_at, end_at, location, notes, status)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(
    title, data.client_id || null, data.ticket_id || null, data.tech_id || null,
    start, end, data.location || '', data.notes || '', data.status || 'scheduled'
  );
  const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(info.lastInsertRowid);
  const calendar = data.write_to_calendar === false
    ? { ok: true, skipped: true }
    : writeAppointmentToCalendar(appt);
  return { ok: true, id: info.lastInsertRowid, calendar, calendarWarning: calendar.ok ? '' : calendar.error };
});
ipcMain.handle('appointments:update', (e, id, data) => {
  db.prepare(`UPDATE appointments SET title=?, client_id=?, ticket_id=?, tech_id=?, start_at=?, end_at=?,
    location=?, notes=?, status=?, updated_at=datetime('now') WHERE id=?`).run(
    data.title || '', data.client_id || null, data.ticket_id || null, data.tech_id || null,
    data.start_at || '', data.end_at || '', data.location || '', data.notes || '',
    data.status || 'scheduled', id
  );
  const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(id);
  if (!appt) return { ok: false, error: 'Appointment not found.' };
  let calendar = { ok: true, skipped: true };
  if ((data.status || 'scheduled') === 'cancelled') {
    const removed = removeAppointmentFromCalendar(appt);
    if (removed.ok) {
      db.prepare('UPDATE appointments SET calendar_event_id=NULL, calendar_event_cal_id=NULL, calendar_event_source=NULL WHERE id=?').run(id);
      appt.calendar_event_id = null;
      appt.calendar_event_cal_id = null;
      appt.calendar_event_source = null;
    }
    calendar = removed;
  } else if (data.write_to_calendar !== false) {
    calendar = writeAppointmentToCalendar(appt);
  }
  return { ok: true, calendar, calendarWarning: calendar.ok ? '' : calendar.error };
});
ipcMain.handle('appointments:delete', (e, id) => {
  const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(id);
  const calendar = removeAppointmentFromCalendar(appt);
  db.prepare('DELETE FROM appointments WHERE id=?').run(id);
  return { ok: true, calendarWarning: calendar.ok ? '' : calendar.error };
});
ipcMain.handle('appointments:writeToCalendar', (e, id) => {
  const appt = db.prepare('SELECT * FROM appointments WHERE id=?').get(id);
  if (!appt) return { ok: false, error: 'Appointment not found.' };
  return writeAppointmentToCalendar(appt);
});

function localSlotIso(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Ticket severity (stored in the existing `priority` field) drives a service
// deadline. Urgent work should be booked within a day, high within two, etc.
const APPT_PRIORITY_DEADLINE_DAYS = { urgent: 1, high: 2, normal: 5, low: 10 };
const APPT_PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };

function appointmentSettings(opts = {}) {
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const duration = Math.max(15, Math.min(480, Number(opts.duration || biz.appt_duration) || 60));
  const buffer = Math.max(0, Math.min(240, Number(opts.buffer != null ? opts.buffer : biz.appt_buffer) || 0));
  const horizon = Math.max(1, Math.min(120, Number(opts.horizonDays || biz.appt_horizon_days) || 14));
  const dayStart = String(opts.dayStart || biz.appt_day_start || '09:00').split(':').map(Number);
  const dayEnd = String(opts.dayEnd || biz.appt_day_end || '17:00').split(':').map(Number);
  return { biz, duration, buffer, horizon, dayStart, dayEnd };
}

function calendarBusyBlocks(fromMs, toMs, opts = {}) {
  const busy = [];
  for (const ev of collectCalendarEvents(fromMs, toMs, opts)) {
    busy.push({ start: new Date(ev.start).getTime(), end: new Date(ev.end).getTime(), title: ev.title, source: 'calendar' });
  }
  return busy;
}

function findOpenSlots(opts = {}, calendarBusy) {
  const { duration, buffer, horizon, dayStart, dayEnd } = appointmentSettings(opts);
  const techId = opts.techId ? Number(opts.techId) : null;
  const fromMs = Number(opts.fromMs) || Date.now();
  const toMs = fromMs + horizon * 86400000;
  const busy = Array.isArray(calendarBusy) ? calendarBusy.slice() : calendarBusyBlocks(fromMs, toMs, opts);
  const appts = db.prepare(`SELECT * FROM appointments WHERE status <> 'cancelled' AND start_at <> ''`).all();
  for (const a of appts) {
    if (techId && a.tech_id && Number(a.tech_id) !== techId) continue;
    const s = new Date(a.start_at).getTime();
    const en = a.end_at ? new Date(a.end_at).getTime() : s + duration * 60000;
    if (Number.isFinite(s) && Number.isFinite(en)) busy.push({ start: s, end: en, title: a.title, source: 'fieldkit' });
  }

  const slots = [];
  const step = Math.max(15, Math.round(duration / 15) * 15);
  const startH = Number.isFinite(dayStart[0]) ? dayStart[0] : 9;
  const startM = Number.isFinite(dayStart[1]) ? dayStart[1] : 0;
  const endH = Number.isFinite(dayEnd[0]) ? dayEnd[0] : 17;
  const endM = Number.isFinite(dayEnd[1]) ? dayEnd[1] : 0;
  const earliest = fromMs + 15 * 60000;

  for (let dayOffset = 0; dayOffset < horizon && slots.length < 60; dayOffset++) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() + dayOffset);
    if (day.getDay() === 0 || day.getDay() === 6) continue;
    const dayEndTime = new Date(day); dayEndTime.setHours(endH, endM, 0, 0);
    let cursor = new Date(day); cursor.setHours(startH, startM, 0, 0);
    while (cursor.getTime() + duration * 60000 <= dayEndTime.getTime() && slots.length < 60) {
      const s = cursor.getTime();
      const en = s + duration * 60000;
      if (s < earliest) { cursor = new Date(s + step * 60000); continue; }
      const conflict = busy.some(b => s < b.end + buffer * 60000 && en + buffer * 60000 > b.start);
      if (!conflict) {
        slots.push({ start: localSlotIso(new Date(s)), end: localSlotIso(new Date(en)), label: localSlotIso(new Date(s)).replace('T', ' ') });
      }
      cursor = new Date(s + step * 60000);
    }
  }
  return { slots, duration, buffer, horizonDays: horizon, techId };
}

ipcMain.handle('appointments:slots', (e, opts = {}) => findOpenSlots(opts));

// Rank open tickets by severity and suggest the first free visit for each
// assigned technician, along with a deadline derived from the severity.
ipcMain.handle('appointments:suggest', (e, opts = {}) => {
  const { horizon } = appointmentSettings(opts);
  const fromMs = Date.now();
  const toMs = fromMs + horizon * 86400000;
  const calendarBusy = calendarBusyBlocks(fromMs, toMs, opts);
  const openTickets = db.prepare(`
    SELECT tk.id, tk.title, tk.priority, tk.assigned_to, tk.created_at, tk.updated_at,
           t.name as tech_name, c.id as client_id, c.name as client_name
    FROM tickets tk
    LEFT JOIN technicians t ON t.id = tk.assigned_to
    LEFT JOIN clients c ON lower(trim(c.name)) = lower(trim(tk.customer_name))
    WHERE lower(tk.status) NOT IN ('closed','archived','done','resolved')
    ORDER BY tk.updated_at DESC
    LIMIT 60
  `).all();
  const now = Date.now();
  const alreadyBooked = new Set(db.prepare(`
    SELECT DISTINCT ticket_id FROM appointments
    WHERE ticket_id IS NOT NULL AND status <> 'cancelled' AND start_at >= ?
  `).all(localSlotIso(new Date())).map(r => Number(r.ticket_id)));
  const suggestions = [];
  for (const tk of openTickets) {
    if (alreadyBooked.has(Number(tk.id))) continue;
    const priority = String(tk.priority || 'normal').toLowerCase();
    const days = APPT_PRIORITY_DEADLINE_DAYS[priority];
    if (!days) continue;
    const base = Date.parse(String(tk.created_at || tk.updated_at || '').replace(' ', 'T')) || now;
    const deadlineMs = base + days * 86400000;
    const slotResult = findOpenSlots({ ...opts, techId: tk.assigned_to || null, fromMs: Math.max(fromMs, now) }, calendarBusy);
    const slot = slotResult.slots[0] || null;
    suggestions.push({
      ticket_id: tk.id,
      title: tk.title || `Ticket #${tk.id}`,
      priority,
      tech_id: tk.assigned_to || null,
      tech_name: tk.tech_name || '',
      client_id: tk.client_id || null,
      client_name: tk.client_name || '',
      deadline: localSlotIso(new Date(deadlineMs)).slice(0, 10),
      deadline_at: localSlotIso(new Date(deadlineMs)),
      overdue: deadlineMs < now,
      days_left: Math.ceil((deadlineMs - now) / 86400000),
      suggested_start: slot ? slot.start : '',
      suggested_end: slot ? slot.end : '',
      has_slot: !!slot
    });
  }
  suggestions.sort((a, b) =>
    (a.overdue === b.overdue ? 0 : (a.overdue ? -1 : 1)) ||
    ((APPT_PRIORITY_RANK[a.priority] ?? 9) - (APPT_PRIORITY_RANK[b.priority] ?? 9)) ||
    String(a.deadline).localeCompare(String(b.deadline))
  );
  return { suggestions: suggestions.slice(0, 12) };
});

function icsEscape(s) {
  return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}
function icsDate(value) {
  const d = new Date(value);
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}
ipcMain.handle('appointments:openInCalendar', async (e, id) => {
  const a = db.prepare('SELECT * FROM appointments WHERE id=?').get(id);
  if (!a) return { ok: false, error: 'Appointment not found.' };
  const start = new Date(a.start_at);
  const end = a.end_at ? new Date(a.end_at) : new Date(start.getTime() + 60 * 60000);
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FieldKit//Appointments//EN',
    'BEGIN:VEVENT',
    `UID:fieldkit-${a.id}-${start.getTime()}@fieldkit`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(a.title)}`,
    a.location ? `LOCATION:${icsEscape(a.location)}` : null,
    a.notes ? `DESCRIPTION:${icsEscape(a.notes)}` : null,
    'END:VEVENT',
    'END:VCALENDAR'
  ].filter(Boolean).join('\r\n');
  const file = path.join(app.getPath('temp'), `fieldkit-appointment-${a.id}.ics`);
  fs.writeFileSync(file, ics, 'utf8');
  const err = await shell.openPath(file);
  return { ok: !err, path: file, error: err || '' };
});

// Time tracking
ipcMain.handle('time:list', () => db.prepare(`
  SELECT t.*, c.name as client_name, COALESCE(p.name, t.service) as service_name, tk.title as ticket_title
  FROM time_entries t
  LEFT JOIN clients c ON c.id = t.client_id
  LEFT JOIN products p ON p.id = t.product_id
  LEFT JOIN tickets tk ON tk.id = t.ticket_id
  ORDER BY t.date DESC, t.id DESC
`).all());
ipcMain.handle('time:add', (e, data) => {
  const info = db.prepare('INSERT INTO time_entries (client_id, description, hours, rate, date, product_id, service, ticket_id) VALUES (?,?,?,?,?,?,?,?)')
    .run(data.client_id, data.description || '', data.hours || 0, data.rate || 0, data.date || new Date().toISOString().slice(0,10), data.product_id || null, data.service || '', data.ticket_id || null);
  return { id: info.lastInsertRowid };
});
ipcMain.handle('time:delete', (e, id) => {
  db.prepare('DELETE FROM time_entries WHERE id=?').run(id);
  return { ok: true };
});
// Set/update the hourly rate on one or many time entries (e.g. time imported
// from FieldNotes, which only records hours).
ipcMain.handle('time:setRate', (e, ids, rate) => {
  const list = (Array.isArray(ids) ? ids : [ids])
    .map(Number)
    .filter(id => Number.isInteger(id) && id > 0);
  const value = Math.max(0, Number(rate) || 0);
  if (!list.length) return { ok: false, error: 'No time entries selected', rate: value };
  const upd = db.prepare('UPDATE time_entries SET rate=? WHERE id=?');
  const tx = db.transaction((rows) => { for (const id of rows) upd.run(value, id); });
  tx(list);
  return { ok: true, count: list.length, rate: value };
});

// Invoices + lines
ipcMain.handle('invoice:list', () => {
  return db.prepare(`
    SELECT inv.*, c.name as client_name,
      (SELECT COALESCE(SUM(
        (quantity * unit_price) - CASE
          WHEN discount_type = 'fixed'
            THEN MIN(quantity * unit_price, MAX(0, COALESCE(discount_value, 0)))
          ELSE (quantity * unit_price) * MIN(100, MAX(0, COALESCE(discount, discount_value, 0))) / 100.0
        END
      ),0) FROM invoice_lines WHERE invoice_id=inv.id) as total
    FROM invoices inv
    LEFT JOIN clients c ON c.id=inv.client_id
    ORDER BY inv.id DESC
  `).all();
});
ipcMain.handle('invoice:get', (e, id) => {
  const inv = db.prepare(`
    SELECT inv.*, c.name as client_name, c.email as client_email, c.address as client_address
    FROM invoices inv LEFT JOIN clients c ON c.id=inv.client_id WHERE inv.id=?
  `).get(id);
  const lines = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id=?').all(id);
  return { ...inv, lines };
});
ipcMain.handle('invoice:add', (e, data) => {
  const num = 'INV-' + String(Date.now()).slice(-6);
  const info = db.prepare('INSERT INTO invoices (client_id,number,status,issue_date,due_date,notes) VALUES (?,?,?,?,?,?)')
    .run(data.client_id, num, 'draft', new Date().toISOString().slice(0,10), '', '');
  return { id: info.lastInsertRowid, number: num };
});
ipcMain.handle('invoice:updateStatus', (e, id, status) => {
  db.prepare('UPDATE invoices SET status=? WHERE id=?').run(status, id);
  return { ok: true };
});
ipcMain.handle('invoice:updateDetails', (e, id, data) => {
  db.prepare('UPDATE invoices SET due_date=?, notes=? WHERE id=?')
    .run(data.due_date || '', data.notes || '', id);
  return { ok: true };
});
ipcMain.handle('invoice:linkTicket', (e, id, ticketId) => {
  const tid = ticketId ? parseInt(ticketId) : null;
  if (tid) {
    const exists = db.prepare('SELECT id FROM tickets WHERE id=?').get(tid);
    if (!exists) return { ok: false, error: 'Ticket not found' };
  }
  db.prepare('UPDATE invoices SET ticket_id=? WHERE id=?').run(tid, id);
  return { ok: true };
});
ipcMain.handle('invoice:addLine', (e, invId, line) => {
  let discountId = null;
  let discountName = '';
  let discountType = 'percent';
  let discountValue = Number(line.discount) || 0;

  if (line.discount_id) {
    const discount = db.prepare('SELECT * FROM discounts WHERE id=?').get(line.discount_id);
    if (discount) {
      discountId = discount.id;
      discountName = discount.name;
      discountType = discount.type === 'fixed' ? 'fixed' : 'percent';
      discountValue = Number(discount.value) || 0;
    }
  }
  discountValue = Math.max(0, discountValue);
  if (discountType === 'percent') discountValue = Math.min(100, discountValue);
  const discountPercent = discountType === 'percent' ? discountValue : 0;

  const info = db.prepare(`INSERT INTO invoice_lines
    (invoice_id,description,quantity,unit_price,discount,discount_id,discount_name,discount_type,discount_value,linked_item_id,time_entry_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run(invId, line.description, line.quantity || 1, line.unit_price || 0, discountPercent, discountId, discountName, discountType, discountValue, line.linked_item_id || null, line.time_entry_id || null);
  return { id: info.lastInsertRowid };
});
ipcMain.handle('invoice:addTime', (e, invId, timeIds) => {
  const inv = db.prepare('SELECT * FROM invoices WHERE id=?').get(invId);
  if (!inv) return { ok: false, error: 'Invoice not found' };
  const ids = (Array.isArray(timeIds) ? timeIds : []).map(Number).filter(Boolean);
  if (!ids.length) return { ok: false, error: 'No time entries selected' };
  const rows = db.prepare(`
    SELECT t.*, COALESCE(p.name, t.service) as service_name
    FROM time_entries t LEFT JOIN products p ON p.id=t.product_id
    WHERE t.id IN (${ids.map(() => '?').join(',')})
  `).all(...ids);
  const eligible = rows
    .filter(t => !t.invoice_id && t.client_id === inv.client_id)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id - b.id);
  if (!eligible.length) return { ok: false, error: 'No unbilled time for this invoice client' };

  const insert = db.prepare('INSERT INTO invoice_lines (invoice_id,description,quantity,unit_price,discount,linked_item_id,time_entry_id) VALUES (?,?,?,?,?,?,?)');
  const mark = db.prepare('UPDATE time_entries SET invoice_id=? WHERE id=?');
  const addTime = db.transaction(() => {
    for (const t of eligible) {
      const head = [t.date, t.service_name].filter(Boolean).join(' · ');
      const detail = t.description && t.description !== t.service_name ? t.description : '';
      const description = [head, detail].filter(Boolean).join(' — ') || 'Tracked time';
      insert.run(invId, description, Number(t.hours) || 0, Number(t.rate) || 0, 0, null, t.id);
      mark.run(invId, t.id);
    }
  });
  addTime();
  return { ok: true, count: eligible.length };
});
ipcMain.handle('invoice:deleteLine', (e, lineId) => {
  const line = db.prepare('SELECT * FROM invoice_lines WHERE id=?').get(lineId);
  if (line && line.time_entry_id) {
    db.prepare('UPDATE time_entries SET invoice_id=NULL WHERE id=?').run(line.time_entry_id);
  }
  db.prepare('DELETE FROM invoice_lines WHERE id=?').run(lineId);
  return { ok: true };
});
ipcMain.handle('invoice:delete', (e, id) => {
  db.prepare('UPDATE time_entries SET invoice_id=NULL WHERE invoice_id=?').run(id);
  db.prepare('DELETE FROM invoice_lines WHERE invoice_id=?').run(id);
  db.prepare('DELETE FROM invoices WHERE id=?').run(id);
  return { ok: true };
});
function invoiceLineDiscount(line) {
  const gross = (Number(line.quantity) || 0) * (Number(line.unit_price) || 0);
  if (line.discount_type === 'fixed') {
    const value = Math.max(0, Number(line.discount_value) || 0);
    return { gross, amount: Math.min(gross, value), type: 'fixed', value };
  }
  const value = Math.min(100, Math.max(0, Number(line.discount) || 0));
  return { gross, amount: gross * value / 100, type: 'percent', value };
}

ipcMain.handle('invoice:email', async (e, invoiceId) => {
  try {
    const inv = db.prepare(`
      SELECT inv.*, c.name as client_name, c.email as client_email, c.address as client_address
      FROM invoices inv LEFT JOIN clients c ON c.id=inv.client_id WHERE inv.id=?
    `).get(invoiceId);
    if (!inv) return { ok: false, error: 'Invoice not found' };
    if (!inv.client_email) return { ok: false, error: 'No email address on file for this client' };
    inv.lines = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id=? ORDER BY id').all(invoiceId);
    const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};

    const money = (n) => '$' + (Number(n) || 0).toFixed(2);
    let subtotal = 0;
    let discountTotal = 0;
    const lineText = inv.lines.map((l) => {
      const qty = Number(l.quantity) || 0;
      const price = Number(l.unit_price) || 0;
      const disc = invoiceLineDiscount(l);
      const net = disc.gross - disc.amount;
      subtotal += disc.gross;
      discountTotal += disc.amount;
      const valueText = disc.type === 'fixed' ? money(disc.value) : `${disc.value}%`;
      const discText = disc.amount > 0
        ? ` (${l.discount_name ? l.discount_name + ': ' : ''}-${valueText})`
        : '';
      return `- ${l.description}: ${qty} x ${money(price)}${discText} = ${money(net)}`;
    });

    const body = [];
    body.push(`Hi ${inv.client_name || 'there'},`);
    body.push('');
    body.push(`Please find invoice ${inv.number || ''}${biz.name ? ` from ${biz.name}` : ''} below.`);
    body.push('');
    if (lineText.length) body.push(...lineText, '');
    body.push(`Subtotal: ${money(subtotal)}`);
    if (discountTotal > 0) body.push(`Discount: -${money(discountTotal)}`);
    body.push(`Total: ${money(subtotal - discountTotal)}`);
    if (inv.due_date) body.push(`Due date: ${inv.due_date}`);
    if (inv.notes) body.push('', inv.notes);
    const footer = (biz.email_signature && biz.email_signature.trim())
      ? biz.email_signature.trim()
      : [biz.name, biz.phone, biz.email, biz.website].filter(Boolean).join('\n');
    if (footer) body.push('', footer);

    const subject = encodeURIComponent(`Invoice ${inv.number || ''}${biz.name ? ` — ${biz.name}` : ''}`);
    const mailto = `mailto:${encodeURIComponent(inv.client_email)}?subject=${subject}&body=${encodeURIComponent(body.join('\n').replace(/\n{3,}/g, '\n\n'))}`;
    await shell.openExternal(mailto);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// Open external links (purchase links, mailto)
ipcMain.handle('open:external', (e, url) => {
  if (url) shell.openExternal(url);
  return { ok: true };
});

// Send mail update stub: opens mail client with prefilled
ipcMain.handle('mail:openForTicket', (e, ticket, message) => {
  if (!ticket.customer_email) return { ok: false };
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const footer = (biz.email_signature && biz.email_signature.trim())
    ? biz.email_signature.trim()
    : '-- FieldKit';
  const subject = encodeURIComponent(`Ticket #${ticket.id} Update: ${ticket.title}`);
  const body = encodeURIComponent((message || 'Update on your ticket:') + '\n\n' + footer);
  const mailto = `mailto:${ticket.customer_email}?subject=${subject}&body=${body}`;
  shell.openExternal(mailto);
  return { ok: true };
});

function findMailGlobalDb() {
  const home = app.getPath('home');
  const roots = [
    path.join(home, '.var', 'app', 'eu.betterbird.Betterbird', '.thunderbird'),
    path.join(home, '.thunderbird'),
    path.join(home, '.mozilla-thunderbird'),
    path.join(home, 'snap', 'thunderbird', 'common', '.thunderbird'),
    path.join(home, '.config', 'betterbird'),
  ];
  const candidates = [];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
        } else if (ent.name === 'global-messages-db.sqlite') {
          try {
            const st = fs.statSync(full);
            candidates.push({ path: full, mtime: st.mtimeMs, size: st.size || 0 });
          } catch {}
        }
      }
    }
  }
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.mtime - a.mtime || b.size - a.size);
  return candidates[0].path;
}

function extractEmailAddress(value) {
  const s = String(value || '');
  const m = s.match(/<([^>]+@[^>]+)>/);
  if (m) return m[1].trim().toLowerCase();
  const m2 = s.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return m2 ? m2[0].trim().toLowerCase() : s.trim().toLowerCase();
}

function extractDisplayName(value) {
  const s = String(value || '').trim();
  const m = s.match(/^\s*"?([^"<]+?)"?\s*<[^>]+>/);
  if (m) return m[1].trim();
  return s.replace(/<[^>]+>/g, '').replace(/["']/g, '').trim() || 'Customer';
}

function normalizeImportedBody(body) {
  return String(body || '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const MAIL_MESSAGES_SQL = `
  SELECT m.id, m.date, m.headerMessageID, mt.c1subject AS subject, mt.c3author AS author,
         mt.c4recipients AS recipients, mt.c0body AS body
  FROM messages m
  JOIN messagesText_content mt ON mt.docid = m.id
  WHERE m.deleted = 0
  ORDER BY m.date DESC
  LIMIT 5000
`;

const TICKET_MESSAGES_SQL = `
  SELECT m.id, m.date, m.headerMessageID, mt.c1subject AS subject, mt.c3author AS author,
         mt.c4recipients AS recipients, mt.c0body AS body
  FROM messages m
  JOIN messagesText_content mt ON mt.docid = m.id
  WHERE m.deleted = 0
    AND instr(lower(mt.c3author), ?) > 0
    AND instr(lower(mt.c1subject), ?) > 0
  ORDER BY m.date ASC
  LIMIT 2000
`;

function sqlLiteral(value) {
  return `'${String(value == null ? '' : value).replace(/'/g, "''")}'`;
}

function readMailMessagesFromCopy(dbPath, sql = MAIL_MESSAGES_SQL) {
  let mailDb;
  let mailDbCopy = null;
  try {
    mailDbCopy = path.join(app.getPath('temp'), `fieldkit-maildb-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`);
    fs.copyFileSync(dbPath, mailDbCopy);
    for (const suffix of ['-wal', '-shm']) {
      try {
        if (fs.existsSync(dbPath + suffix)) fs.copyFileSync(dbPath + suffix, mailDbCopy + suffix);
      } catch {}
    }
    mailDb = new Database(mailDbCopy, { readonly: true, fileMustExist: true, timeout: 2000 });
    return mailDb.prepare(sql).all();
  } finally {
    try { if (mailDb) mailDb.close(); } catch {}
    if (mailDbCopy) {
      try { fs.unlinkSync(mailDbCopy); } catch {}
      try { fs.unlinkSync(mailDbCopy + '-wal'); } catch {}
      try { fs.unlinkSync(mailDbCopy + '-shm'); } catch {}
    }
  }
}

async function readMailMessages(dbPath, sql = MAIL_MESSAGES_SQL) {
  try {
    const uri = pathToFileURL(dbPath).href + '?immutable=1';
    const { stdout } = await execFileAsync('sqlite3', ['-json', uri, sql], {
      timeout: 15000,
      maxBuffer: 32 * 1024 * 1024
    });
    return stdout.trim() ? JSON.parse(stdout) : [];
  } catch (err) {
    return readMailMessagesFromCopy(dbPath, sql);
  }
}

function ticketMessageSql(ticket) {
  const customerEmail = extractEmailAddress(ticket && ticket.customer_email);
  const ticketTitle = String((ticket && ticket.title) || '').trim().toLowerCase();
  const sql = TICKET_MESSAGES_SQL
    .replace('instr(lower(mt.c3author), ?)', () => `instr(lower(mt.c3author), ${sqlLiteral(customerEmail)})`)
    .replace('instr(lower(mt.c1subject), ?)', () => `instr(lower(mt.c1subject), ${sqlLiteral(ticketTitle)})`);
  return { customerEmail, ticketTitle, sql };
}

function stripQuotedReply(body) {
  const text = String(body || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const markers = [
    /^-+\s*Original Message\s*-+\s*$/i,
    /^-+\s*Forwarded Message\s*-+\s*$/i,
    /^_{8,}\s*$/,
    /^On .{0,300}\bwrote:\s*$/i,
    /^Le .{0,300}\ba écrit\s*:?\s*$/i,
    /^Am .{0,300}\bschrieb .{0,300}:\s*$/i,
  ];
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (markers.some(re => re.test(t))) { cut = i; break; }
    if (/^On\s/i.test(t) && i + 1 < lines.length && /^wrote:\s*$/i.test(lines[i + 1].trim())) {
      cut = i; break;
    }
    if (/^From:\s+/i.test(t)) {
      const win = lines.slice(i, i + 8).map(l => l.trim());
      if (win.some(l => /^(Sent|Date):\s+/i.test(l)) && win.some(l => /^To:\s+/i.test(l))) { cut = i; break; }
    }
  }
  let out = lines.slice(0, cut);
  while (out.length) {
    const t = out[out.length - 1].trim();
    if (t === '' || /^>/.test(t)) out.pop(); else break;
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function isOnlineInquiry(row) {
  if (!row) return false;
  const to = extractEmailAddress(row.recipients || '');
  const subject = String(row.subject || '').toLowerCase();
  return to === 'sytech@synolviaco.net' && subject.includes('online inquiry:');
}

function parseOnlineInquiryBody(body) {
  const text = String(body || '').replace(/\r/g, '');
  const lines = text.split('\n');
  const data = {
    name: '',
    phone: '',
    address: '',
    email: '',
    device: '',
    issue: ''
  };

  // First pass: simple "Key: Value" lines
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^\s*([^:]+?)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].trim().toLowerCase();
    let val = m[2].trim();

    if (key.includes('name') && !data.name) {
      data.name = val;
    } else if ((key.includes('phone') || key.includes('number')) && !data.phone) {
      data.phone = val;
    } else if (key.includes('address') && !data.address) {
      data.address = val;
    } else if (key === 'email' || key.includes('email')) {
      data.email = val;
    } else if (key.includes('device') && !data.device) {
      data.device = val;
    } else if ((key.includes('issue') || key.includes('describe') || key.includes('problem')) && !data.issue) {
      data.issue = val;
      // capture continuation lines for the issue (until blank or next key)
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j].trim();
        if (!next || /^[A-Za-z].*:\s/.test(next)) break;
        data.issue += ' ' + next;
        j++;
      }
      data.issue = data.issue.trim();
    }
  }

  // Fallbacks / multi-line issue extraction if not caught above
  if (!data.issue) {
    const issueMatch = text.match(/(?:Describe the Issue|Issue|Problem|Description)[:\s]*([\s\S]+?)(?:\n\s*\n|Name:|Phone|Email:|Device|$)/i);
    if (issueMatch) data.issue = issueMatch[1].trim();
  }
  if (!data.device) {
    const devMatch = text.match(/Device Type[:\s]*([^\n]+)/i);
    if (devMatch) data.device = devMatch[1].trim();
  }
  if (!data.name) {
    const nameMatch = text.match(/Name[:\s]*([^\n]+)/i);
    if (nameMatch) data.name = nameMatch[1].trim();
  }
  if (!data.phone) {
    const phoneMatch = text.match(/Phone(?: Number)?[:\s]*([^\n]+)/i);
    if (phoneMatch) data.phone = phoneMatch[1].trim();
  }
  if (!data.email) {
    const emailMatch = text.match(/Email[:\s]*([^\n<]+@[^>\s\n]+)/i);
    if (emailMatch) data.email = emailMatch[1].trim();
  }
  if (!data.address) {
    const addrMatch = text.match(/Address[:\s]*([^\n]+(?:\n\s+[^\n:]+)*)/i);
    if (addrMatch) data.address = addrMatch[1].replace(/\s+/g, ' ').trim();
  }

  return data;
}

function findOrCreateClientFromInquiry(parsed) {
  const name = (parsed.name || '').trim();
  const email = (parsed.email || '').trim();
  const phone = (parsed.phone || '').trim();
  const address = (parsed.address || '').trim();

  if (!name && !email) return null;

  let client = null;

  if (email) {
    client = db.prepare('SELECT * FROM clients WHERE lower(trim(email)) = ? LIMIT 1').get(email.toLowerCase());
  }
  if (!client && name) {
    client = db.prepare('SELECT * FROM clients WHERE lower(trim(name)) = ? LIMIT 1').get(name.toLowerCase());
  }

  if (client) {
    // Backfill missing fields from the inquiry if available
    const updates = {};
    if (address && !client.address) updates.address = address;
    if (phone && !client.phone) updates.phone = phone;
    if (email && !client.email) updates.email = email;
    if (name && !client.name) updates.name = name;

    if (Object.keys(updates).length > 0) {
      const setParts = Object.keys(updates).map(k => `${k}=?`).join(', ');
      const vals = Object.values(updates);
      db.prepare(`UPDATE clients SET ${setParts} WHERE id=?`).run(...vals, client.id);
      // refresh
      client = db.prepare('SELECT * FROM clients WHERE id=?').get(client.id);
    }
    return client;
  }

  // Create fresh client record with address
  const info = db.prepare('INSERT INTO clients (name, email, phone, address) VALUES (?,?,?,?)')
    .run(name, email, phone, address);
  return {
    id: info.lastInsertRowid,
    name,
    email,
    phone,
    address
  };
}

function importOnlineInquiries(rows) {
  const created = [];
  const ordered = [...rows].sort((a, b) => Number(a.date || 0) - Number(b.date || 0));

  // Load deletion response for email and checker skip logic
  const biz = db.prepare('SELECT deletion_response FROM business LIMIT 1').get() || {};
  const deletionResponse = (biz.deletion_response || '').trim().toLowerCase();

  for (const row of ordered) {
    if (!isOnlineInquiry(row)) continue;
    const sourceId = row.headerMessageID ? String(row.headerMessageID) : '';

    // Skip if we already have a thread for this source (existing ticket)
    if (sourceId) {
      const has = db.prepare('SELECT 1 FROM ticket_threads WHERE source_message_id=?').get(sourceId);
      if (has) continue;
    }

    // Skip if this source was from a deleted ticket
    if (sourceId) {
      const ignored = db.prepare('SELECT 1 FROM ignored_inquiry_sources WHERE source_message_id=?').get(sourceId);
      if (ignored) continue;
    }

    const fromEmail = extractEmailAddress(row.author);
    const authorName = extractDisplayName(row.author);
    const subject = String(row.subject || '').trim();
    let deviceType = subject;
    const m = subject.match(/Online Inquiry:\s*(.+)/i);
    if (m && m[1]) deviceType = m[1].trim();

    const bodyRaw = normalizeImportedBody(row.body || '');
    const body = stripQuotedReply(bodyRaw) || bodyRaw;
    const parsed = parseOnlineInquiryBody(body);

    // If a deletion response is configured, skip inquiry messages that contain the response text
    // (e.g. customer replies quoting the deletion notice, or follow-ups)
    const fullText = (subject + ' ' + body).toLowerCase();
    if (deletionResponse && fullText.includes(deletionResponse)) {
      continue;
    }

    // Create or update customer record (clients table) so address is properly stored
    const client = findOrCreateClientFromInquiry(parsed);

    // Prefer parsed fields from the form body (or the client we just ensured exists)
    const customerName = parsed.name || (client && client.name) || authorName || '';
    const customerEmail = parsed.email || (client && client.email) || fromEmail || '';
    const customerPhone = parsed.phone || (client && client.phone) || '';
    if (parsed.device) deviceType = parsed.device;

    const title = `Online Inquiry: ${deviceType}`;

    // dedup by source already checked; also by title+email
    const dup = db.prepare('SELECT id FROM tickets WHERE title=? AND TRIM(COALESCE(customer_email,\'\'))=? LIMIT 1')
      .get(title, customerEmail || '');
    if (dup) continue;

    const createdAt = row.date
      ? new Date(Math.floor(Number(row.date) / 1000)).toISOString().replace('T', ' ').slice(0, 19)
      : new Date().toISOString();

    // Build a clean description from parsed issue + extra fields (including address for the ticket record)
    const extra = [];
    if (parsed.address) extra.push(`Address: ${parsed.address}`);
    const descParts = [parsed.issue || body || `Received online inquiry via email to sytech@synolviaco.net.`];
    if (extra.length) descParts.push(extra.join('\n'));
    const desc = descParts.filter(Boolean).join('\n\n');

    const tinfo = db.prepare(`INSERT INTO tickets (title, customer_name, customer_email, customer_phone, description, status, priority, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`)
      .run(title, customerName, customerEmail, customerPhone, desc, 'pending', 'normal', createdAt, createdAt);
    const tid = tinfo.lastInsertRowid;

    const msgAuthor = customerName || 'Customer';
    const msg = parsed.issue || body || `Online inquiry for ${deviceType} received.`;
    db.prepare('INSERT INTO ticket_threads (ticket_id, author, message, is_internal, created_at, source_message_id) VALUES (?,?,?,?,?,?)')
      .run(tid, msgAuthor, msg, 0, createdAt, sourceId || null);

    created.push({ id: tid, title, customer_email: customerEmail, source_message_id: sourceId, client_id: client ? client.id : null });
  }
  return created;
}

function importMessagesForTicket(ticket, rows, sourcePath) {
  const ticketId = ticket.id;
  const customerEmail = extractEmailAddress(ticket.customer_email);
  if (!customerEmail) return { ok: false, imported: 0, error: 'No customer email on this ticket' };

  const ticketTitle = String(ticket.title || '').trim().toLowerCase();
  if (!ticketTitle) return { ok: false, imported: 0, error: 'Ticket has no title to match against' };

  const existing = new Set(
    db.prepare('SELECT message FROM ticket_threads WHERE ticket_id=?').all(ticketId)
      .map(r => normalizeImportedBody(r.message))
  );
  const existingSources = new Set(
    db.prepare('SELECT source_message_id FROM ticket_threads WHERE ticket_id=? AND source_message_id IS NOT NULL').all(ticketId)
      .map(r => String(r.source_message_id))
  );

  const ordered = [...rows].sort((a, b) => Number(a.date || 0) - Number(b.date || 0));
  const imported = [];
  for (const row of ordered) {
    const sourceId = row.headerMessageID ? String(row.headerMessageID) : '';
    if (sourceId && existingSources.has(sourceId)) continue;

    const fromEmail = extractEmailAddress(row.author);
    const subject = String(row.subject || '');
    const subjectLower = subject.toLowerCase();
    const isFromCustomer = fromEmail === customerEmail;
    const subjectMatchesTitle = subjectLower.includes(ticketTitle);
    if (!isFromCustomer || !subjectMatchesTitle) continue;

    const body = stripQuotedReply(normalizeImportedBody(row.body)) || normalizeImportedBody(row.body);
    if (!body) continue;
    const msg = body;
    const normalized = normalizeImportedBody(msg);
    if (existing.has(normalized)) continue;
    if ([...existing].some(old => old.endsWith('\n\n' + normalized))) continue;

    const author = extractDisplayName(row.author) || ticket.customer_name || 'Customer';
    const createdAt = row.date ? new Date(Math.floor(Number(row.date) / 1000)).toISOString().replace('T', ' ').slice(0, 19) : new Date().toISOString();
    const info = db.prepare('INSERT INTO ticket_threads (ticket_id,author,message,is_internal,created_at,source_message_id) VALUES (?,?,?,?,?,?)')
      .run(ticketId, author, msg, 0, createdAt, sourceId || null);
    existing.add(normalized);
    if (sourceId) existingSources.add(sourceId);
    imported.push({ id: info.lastInsertRowid, author, created_at: createdAt, subject, message_id: sourceId });
  }

  if (imported.length) {
    db.prepare("UPDATE tickets SET updated_at=datetime('now') WHERE id=?").run(ticketId);
  }

  const latest = imported[imported.length - 1] || null;
  return {
    ok: true,
    imported: imported.length,
    messages: imported,
    id: latest ? latest.id : null,
    author: latest ? latest.author : '',
    created_at: latest ? latest.created_at : '',
    subject: latest ? latest.subject : '',
    message_id: latest ? latest.message_id : '',
    source: sourcePath
  };
}

// Import new customer messages for one ticket from Betterbird/Thunderbird.
ipcMain.handle('mail:importLatestForTicket', async (e, ticketId) => {
  try {
    const ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId);
    if (!ticket) return { ok: false, imported: 0, error: 'Ticket not found' };

    const { customerEmail, ticketTitle, sql } = ticketMessageSql(ticket);
    if (!customerEmail) return { ok: false, imported: 0, error: 'No customer email on this ticket' };
    if (!ticketTitle) return { ok: false, imported: 0, error: 'Ticket has no title to match against' };

    const mailDbPath = findMailGlobalDb();
    if (!mailDbPath) return { ok: false, imported: 0, error: 'No Thunderbird/Betterbird global-messages-db.sqlite found' };

    const rows = await readMailMessages(mailDbPath, sql);
    return importMessagesForTicket(ticket, rows, mailDbPath);
  } catch (err) {
    return { ok: false, imported: 0, error: (err && err.message) || String(err) };
  }
});

// Import the latest customer replies for every ticket that has a customer email.
// Also searches for and creates new pending tickets from "Online Inquiry: ..." emails
// sent to sytech@synolviaco.net .
ipcMain.handle('mail:importLatestForAllTickets', async () => {
  try {
    const tickets = db.prepare("SELECT * FROM tickets WHERE TRIM(COALESCE(customer_email,'')) <> '' ORDER BY updated_at DESC").all();

    const mailDbPath = findMailGlobalDb();
    if (!mailDbPath) return { ok: false, error: 'No Thunderbird/Betterbird global-messages-db.sqlite found' };

    const rows = await readMailMessages(mailDbPath);
    let imported = 0;
    const results = [];
    for (const ticket of tickets) {
      const res = importMessagesForTicket(ticket, rows, mailDbPath);
      if (res.imported > 0) {
        imported += res.imported;
        results.push({ ticket_id: ticket.id, ticket_title: ticket.title, ...res });
      }
    }
    const inquiries = importOnlineInquiries(rows);
    return {
      ok: true,
      imported,
      checked: tickets.length,
      results,
      inquiriesCreated: inquiries.length,
      inquiries,
      source: mailDbPath
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// Explicit search for online inquiry emails (to sytech@synolviaco.net, subject "Online Inquiry: ...")
// and create as pending tickets (deduped by source ID and title+email).
ipcMain.handle('mail:importOnlineInquiries', async () => {
  try {
    const mailDbPath = findMailGlobalDb();
    if (!mailDbPath) return { ok: false, error: 'No Thunderbird/Betterbird global-messages-db.sqlite found', created: 0 };
    const rows = await readMailMessages(mailDbPath);
    const inquiries = importOnlineInquiries(rows);
    return { ok: true, created: inquiries.length, inquiries, source: mailDbPath };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err), created: 0 };
  }
});

// Contact customer via text. Opens the number in the phone's dialer (through
// Valent / KDE Connect when available) and copies the posted ticket status to
// the phone clipboard so it can be pasted into a message.
ipcMain.handle('text:openForTicket', async (e, phone, message) => {
  if (!phone) return { ok: false, error: 'no-phone' };
  const number = String(phone).replace(/[^\d+]/g, '');
  if (!number) return { ok: false, error: 'invalid-phone' };

  const text = String(message || '').trim();
  let clipboardState = 'none';
  let clipboardError;
  if (text) {
    try { clipboard.writeText(text); } catch (err) {}
    const pushed = await pushTextToValent(text);
    clipboardState = pushed.ok ? 'phone' : 'local';
    clipboardError = pushed.error;
  }

  const dial = await openTel(number);
  return { ...dial, clipboard: clipboardState, clipboardError };
});

// Contact a client directly from the Clients tab
ipcMain.handle('mail:openForClient', async (e, client, message) => {
  if (!client || !client.email) return { ok: false, error: 'no-email' };
  try {
    const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
    const footer = (biz.email_signature && biz.email_signature.trim())
      ? biz.email_signature.trim()
      : [biz.name, biz.phone, biz.email, biz.website].filter(Boolean).join('\n') || '-- FieldKit';
    const greeting = `Hi ${client.name || 'there'},`;
    const body = encodeURIComponent([greeting, '', message || '', '', footer].join('\n').replace(/\n{3,}/g, '\n\n'));
    const subject = encodeURIComponent(`Message from ${biz.name || 'FieldKit'}`);
    const mailto = `mailto:${encodeURIComponent(client.email)}?subject=${subject}&body=${body}`;
    await shell.openExternal(mailto);
    return { ok: true, uri: mailto };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

async function listValentDevices() {
  const { stdout } = await execFileAsync('busctl', [
    '--user', '--json=short', 'call',
    VALENT_BUS, VALENT_ROOT,
    'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects'
  ], { timeout: 2000, maxBuffer: 1024 * 1024 });
  const reply = JSON.parse(stdout);
  const objects = reply && Array.isArray(reply.data) ? reply.data[0] : null;
  if (!objects || typeof objects !== 'object') return [];

  return Object.entries(objects).flatMap(([devicePath, interfaces]) => {
    const props = interfaces && interfaces[VALENT_DEVICE_IFACE];
    if (!props) return [];
    const value = (name) => props[name] && props[name].data;
    return [{
      path: devicePath,
      state: Number(value('State')),
      name: value('Name') || '',
      iconName: value('IconName') || ''
    }];
  });
}

async function connectedPhoneDevices() {
  const devices = await listValentDevices();
  return devices
    .filter(device => (device.state & 3) === 3)
    .filter(device => /phone|mobile|cell/i.test(device.iconName) || /phone|mobile|cell/i.test(device.name))
    .sort((a, b) => {
      const score = (device) => (/phone/i.test(device.iconName) ? 2 : 0) + (/mobile/i.test(device.name) ? 1 : 0);
      return score(b) - score(a);
    });
}

// Android 10+ blocks background activity launches, so KDE Connect posts a
// high-priority notification instead of opening the dialer directly. The user
// must tap that notification; we can only confirm the URI was handed off.
async function shareTelWithValent(telUri) {
  if (process.platform !== 'linux') return { attempted: false, error: 'not-linux' };

  let candidates;
  try {
    candidates = await connectedPhoneDevices();
  } catch (err) {
    return { attempted: false, error: err.code === 'ENOENT' ? 'valent-unavailable' : 'valent-query-failed' };
  }
  if (!candidates.length) return { attempted: false, error: 'no-connected-phone' };

  for (const device of candidates) {
    try {
      await execFileAsync('busctl', [
        '--user', 'call',
        VALENT_BUS, device.path,
        'org.gtk.Actions', 'Activate',
        'sava{sv}', 'share.uri', '1', 's', telUri, '0'
      ], { timeout: 3000, maxBuffer: 1024 * 1024 });
      return { attempted: true, ok: true, device: device.name || 'phone' };
    } catch (err) {
      // Try the next connected device before falling back to a local handler.
    }
  }
  return { attempted: true, error: 'valent-share-failed' };
}

async function pushTextToValent(text) {
  if (process.platform !== 'linux') return { attempted: false, error: 'not-linux' };

  let candidates;
  try {
    candidates = await connectedPhoneDevices();
  } catch (err) {
    return { attempted: false, error: err.code === 'ENOENT' ? 'valent-unavailable' : 'valent-query-failed' };
  }
  if (!candidates.length) return { attempted: false, error: 'no-connected-phone' };

  for (const device of candidates) {
    try {
      await execFileAsync('busctl', [
        '--user', 'call',
        VALENT_BUS, device.path,
        'org.gtk.Actions', 'Activate',
        'sava{sv}', 'clipboard.push', '0', '0'
      ], { timeout: 3000, maxBuffer: 1024 * 1024 });
      return { attempted: true, ok: true, device: device.name || 'phone' };
    } catch (err) {
      // Try the next connected device before giving up on the phone clipboard.
    }
  }
  return { attempted: true, error: 'valent-clipboard-failed' };
}

async function hasLinuxTelHandler() {
  if (process.platform !== 'linux') return true;
  try {
    const { stdout } = await execFileAsync('xdg-mime', [
      'query', 'default', 'x-scheme-handler/tel'
    ], { timeout: 2000, maxBuffer: 1024 * 1024 });
    return stdout.trim().length > 0;
  } catch (err) {
    return false;
  }
}

async function openTel(number) {
  const telUri = `tel:${number}`;

  const valent = await shareTelWithValent(telUri);
  if (valent.ok) {
    return { ok: true, uri: telUri, via: 'valent', device: valent.device, needsConfirmation: true };
  }

  if (!(await hasLinuxTelHandler())) {
    return { ok: false, error: valent.error || 'no-handler', uri: telUri };
  }

  try {
    await shell.openExternal(telUri);
    return { ok: true, uri: telUri, via: 'desktop' };
  } catch (err) {
    return { ok: false, error: err.message || valent.error || 'no-handler', uri: telUri };
  }
}

ipcMain.handle('call:openForClient', async (e, phone) => {
  if (!phone) return { ok: false, error: 'no-phone' };
  const number = String(phone).replace(/[^\d+]/g, '');
  if (!number) return { ok: false, error: 'invalid-phone' };
  return openTel(number);
});

/* ==================== VAULT / ENCRYPTED FILE ==================== */

ipcMain.handle('vault:pickOpen', async (e, defaultPath) => {
  const opts = {
    title: 'Open FieldKit Vault',
    filters: [{ name: 'FieldKit Vault', extensions: ['syco', 'json'] }],
    properties: ['openFile']
  };
  if (defaultPath) opts.defaultPath = defaultPath;
  const res = await dialog.showOpenDialog(mainWindow, opts);
  if (res.canceled || !res.filePaths[0]) return null;
  const filePath = res.filePaths[0];
  const content = fs.readFileSync(filePath, 'utf8');
  return { path: filePath, content: content };
});

ipcMain.handle('vault:pickSave', async (e, suggestedName) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: 'Save FieldKit Vault',
    defaultPath: suggestedName || 'business.syco',
    filters: [{ name: 'FieldKit Vault', extensions: ['syco'] }]
  });
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});

ipcMain.handle('vault:writeFile', async (e, filePath, text) => {
  fs.writeFileSync(filePath, text, 'utf8');
  return { ok: true, path: filePath };
});

ipcMain.handle('vault:readFile', async (e, filePath) => {
  return fs.readFileSync(filePath, 'utf8');
});

ipcMain.handle('db:dump', () => dumpDb());
ipcMain.handle('db:import', (e, data) => { importData(data); return { ok: true }; });
ipcMain.handle('db:fresh', () => { createFreshDb(); return { ok: true }; });

// === FieldNotes companion sync (tickets, clients, time only) ===
function fieldNotesClientKey(c) {
  return String((c && c.name) || '').toLowerCase() + '|' + String((c && c.email) || '').toLowerCase();
}

function fieldNotesClientAliases(c) {
  const ids = [];
  const add = (v) => {
    if (v === undefined || v === null || v === '') return;
    const s = String(v);
    if (!ids.includes(s)) ids.push(s);
  };
  if (!c) return ids;
  add(c.id);
  add(c.fieldnotes_id);
  const extra = Array.isArray(c.fieldnotes_ids)
    ? c.fieldnotes_ids
    : (c.fieldnotes_ids ? [c.fieldnotes_ids] : []);
  for (const x of extra) add(x);
  return ids;
}

function fieldNotesClientMaps() {
  const rows = db.prepare('SELECT id, name, email FROM clients').all();
  return new Map(rows.map(c => [fieldNotesClientKey(c), c.id]));
}

function resolveFieldNotesClientId(c, cMap, clientMap) {
  const candidates = [];
  const add = (v) => {
    if (v === undefined || v === null || v === '') return;
    const s = String(v);
    if (!candidates.includes(s)) candidates.push(s);
  };
  for (const alias of fieldNotesClientAliases(c)) {
    if (clientMap[alias]) add(clientMap[alias]);
    add(alias);
  }
  const byKey = cMap.get(fieldNotesClientKey(c));
  if (byKey !== undefined) add(byKey);

  const exists = db.prepare('SELECT id FROM clients WHERE id=?');
  for (const raw of candidates) {
    const id = Number(raw);
    if (!Number.isFinite(id)) continue;
    if (exists.get(id)) return id;
  }
  return null;
}

function removeFieldNotesClientMappings(clientMap, desktopId) {
  for (const [phoneId, mappedId] of Object.entries(clientMap)) {
    if (Number(mappedId) === Number(desktopId)) delete clientMap[phoneId];
  }
}

// Phone-created tickets use ids above this so they cannot collide with FieldKit's
// own sequence. Anything at or below it is a real FieldKit ticket number.
const FIELDKIT_TICKET_ID_MAX = 100000000;

function isFieldKitTicketNumber(id) {
  const n = Number(id);
  return Number.isInteger(n) && n > 0 && n <= FIELDKIT_TICKET_ID_MAX;
}

function nextFieldKitTicketId() {
  const row = db.prepare('SELECT MAX(id) AS m FROM tickets').get();
  return (Number(row && row.m) || 0) + 1;
}

function fieldNotesTicketAliases(tk) {
  const ids = [];
  const add = (v) => {
    if (v === undefined || v === null || v === '') return;
    const s = String(v);
    if (!ids.includes(s)) ids.push(s);
  };
  if (!tk) return ids;
  add(tk.id);
  add(tk.fieldnotes_id);
  const extra = Array.isArray(tk.fieldnotes_ids)
    ? tk.fieldnotes_ids
    : (tk.fieldnotes_ids ? [tk.fieldnotes_ids] : []);
  for (const x of extra) add(x);
  return ids;
}

function rememberFieldNotesTicket(ticketMap, aliases, desktopId) {
  const id = Number(desktopId);
  if (!Number.isFinite(id)) return;
  for (const alias of aliases || []) {
    if (alias == null || alias === '') continue;
    ticketMap[String(alias)] = id;
  }
}

function removeFieldNotesTicketMappings(ticketMap, desktopId) {
  for (const [phoneId, mappedId] of Object.entries(ticketMap)) {
    if (Number(mappedId) === Number(desktopId)) delete ticketMap[phoneId];
  }
}

function deleteFieldKitTicket(id) {
  const sources = db.prepare('SELECT DISTINCT source_message_id FROM ticket_threads WHERE ticket_id=? AND source_message_id IS NOT NULL').all(id);
  for (const s of sources) {
    if (s.source_message_id) {
      db.prepare('INSERT OR IGNORE INTO ignored_inquiry_sources (source_message_id) VALUES (?)').run(s.source_message_id);
    }
  }
  db.prepare('UPDATE invoices SET ticket_id=NULL WHERE ticket_id=?').run(id);
  db.prepare('UPDATE kanban_cards SET linked_ticket=NULL WHERE linked_ticket=?').run(id);
  db.prepare('UPDATE shipments SET ticket_id=NULL WHERE ticket_id=?').run(id);
  db.prepare('DELETE FROM ticket_threads WHERE ticket_id=?').run(id);
  db.prepare('DELETE FROM tickets WHERE id=?').run(id);
}

function insertTicketFromFieldNotes(tk, preferredId) {
  const args = [
    tk.title,
    tk.customer_name || '',
    tk.customer_email || '',
    tk.customer_phone || '',
    tk.description || '',
    tk.status || 'open',
    tk.priority || 'normal',
    null,
    tk.created_at || new Date().toISOString(),
    new Date().toISOString()
  ];
  const preferred = Number(preferredId);
  const free = Number.isInteger(preferred) && preferred > 0
    && !db.prepare('SELECT 1 FROM tickets WHERE id=?').get(preferred);
  if (free) {
    db.prepare(`INSERT INTO tickets (id, title, customer_name, customer_email, customer_phone, description, status, priority, assigned_to, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(preferred, ...args);
    try {
      const updated = db.prepare(`UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name='tickets'`).run(preferred);
      if (!updated.changes) db.prepare(`INSERT INTO sqlite_sequence (name, seq) VALUES ('tickets', ?)`).run(preferred);
    } catch {}
    return preferred;
  }
  const info = db.prepare(`INSERT INTO tickets (title, customer_name, customer_email, customer_phone, description, status, priority, assigned_to, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(...args);
  return Number(info.lastInsertRowid);
}

function getFieldNotesData() {
  if (!db) return { clients: [], tickets: [], appointments: [], time_entries: [], meta: {} };
  const state = loadSyncState();
  const aliasesByDesktopId = new Map();
  for (const [phoneId, desktopId] of Object.entries(state.clientMap || {})) {
    const key = Number(desktopId);
    if (!Number.isFinite(key)) continue;
    if (!aliasesByDesktopId.has(key)) aliasesByDesktopId.set(key, []);
    if (!aliasesByDesktopId.get(key).includes(String(phoneId))) {
      aliasesByDesktopId.get(key).push(String(phoneId));
    }
  }
  const clients = db.prepare('SELECT * FROM clients ORDER BY name').all().map(c => ({
    ...c,
    fieldnotes_ids: aliasesByDesktopId.get(Number(c.id)) || []
  }));
  const ticketAliasesByDesktopId = new Map();
  for (const [phoneId, desktopId] of Object.entries(state.ticketMap || {})) {
    const key = Number(desktopId);
    if (!Number.isFinite(key)) continue;
    if (!ticketAliasesByDesktopId.has(key)) ticketAliasesByDesktopId.set(key, []);
    if (String(phoneId) !== String(key) && !ticketAliasesByDesktopId.get(key).includes(String(phoneId))) {
      ticketAliasesByDesktopId.get(key).push(String(phoneId));
    }
  }
  const tickets = db.prepare(`
    SELECT tk.*, t.name as tech_name
    FROM tickets tk LEFT JOIN technicians t ON t.id = tk.assigned_to
    WHERE lower(tk.status) NOT IN ('closed','archived','done','resolved')
    ORDER BY tk.updated_at DESC LIMIT 100
  `).all();
  for (const tk of tickets) {
    tk.threads = db.prepare('SELECT * FROM ticket_threads WHERE ticket_id=? ORDER BY created_at, id').all(tk.id);
    tk.fieldnotes_ids = ticketAliasesByDesktopId.get(Number(tk.id)) || [];
  }
  const times = db.prepare(`
    SELECT t.*, c.name as client_name, COALESCE(p.name, t.service) as service_name
    FROM time_entries t
    LEFT JOIN clients c ON c.id = t.client_id
    LEFT JOIN products p ON p.id = t.product_id
    ORDER BY t.date DESC, t.id DESC
  `).all();
  const appointments = db.prepare(`
    SELECT a.id, a.title, a.client_id, a.ticket_id, a.tech_id, a.start_at, a.end_at,
           a.location, a.notes, a.status, a.created_at, a.updated_at,
           c.name as client_name, c.phone as client_phone, c.email as client_email,
           tk.title as ticket_title, tk.priority as ticket_priority,
           t.name as tech_name
    FROM appointments a
    LEFT JOIN clients c ON c.id = a.client_id
    LEFT JOIN tickets tk ON tk.id = a.ticket_id
    LEFT JOIN technicians t ON t.id = a.tech_id
    WHERE a.status <> 'cancelled' AND a.start_at IS NOT NULL AND a.start_at <> ''
    ORDER BY a.start_at ASC
    LIMIT 500
  `).all();
  return {
    meta: {
      exportedAt: new Date().toISOString(),
      source: 'fieldkit',
      deletedClientIds: Object.keys(state.deletedClientIds || {}),
      deletedTicketIds: Object.keys(state.deletedTicketIds || {}),
      nextTicketId: nextFieldKitTicketId(),
      ticketMap: state.ticketMap || {}
    },
    clients,
    tickets,
    appointments,
    time_entries: times
  };
}

function syncStateFile() {
  return path.join(app.getPath('userData'), 'fieldnotes-sync-state.json');
}
function loadSyncState() {
  try { return JSON.parse(fs.readFileSync(syncStateFile(), 'utf8')); } catch { return {}; }
}
function saveSyncState(s) {
  try { fs.writeFileSync(syncStateFile(), JSON.stringify(s, null, 2)); } catch {}
}

// === Customer email for synced FieldNotes updates ===
function businessMailFooter(biz) {
  return (biz.email_signature && biz.email_signature.trim())
    ? biz.email_signature.trim()
    : [biz.name, biz.phone, biz.email, biz.website].filter(Boolean).join('\n') || '-- FieldKit';
}

// Find the customer's email: explicit address first, then a matching customer record.
function customerEmailForTicket(tk) {
  const explicit = String((tk && tk.customer_email) || '').trim();
  if (explicit.includes('@')) return explicit;
  const name = String((tk && tk.customer_name) || '').trim().toLowerCase();
  if (!name) return '';
  try {
    const c = db.prepare(`SELECT email FROM clients WHERE email IS NOT NULL AND TRIM(email) <> '' AND lower(TRIM(name))=? LIMIT 1`).get(name);
    if (c && c.email) return String(c.email).trim();
  } catch {}
  return '';
}

// Send an email to a customer through Betterbird (via the system mail
// handler). FieldKit has no built-in mail transport and stores no mail
// credentials. Returns { ok, method } so callers can report honestly.
async function sendCustomerEmail(opts) {
  const to = String((opts && opts.to) || '').trim();
  if (!to || !to.includes('@')) return { ok: false, method: 'none', error: 'no-customer-email' };
  const subject = String((opts && opts.subject) || '').trim() || 'Update from FieldKit';
  const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};
  const footer = businessMailFooter(biz);
  const text = [String((opts && opts.text) || '').trim(), '', footer].join('\n').replace(/\n{3,}/g, '\n\n');
  const from = (biz.email && biz.email.trim()) || undefined;
  try {
    await openMailto(to, subject, text, from);
    return { ok: true, method: 'mailto', to };
  } catch (err) {
    return { ok: false, method: 'mailto', error: (err && err.message) || String(err), to };
  }
}

async function openMailto(to, subject, text, from) {
  const params = [`subject=${encodeURIComponent(subject)}`, `body=${encodeURIComponent(text)}`];
  if (from) params.push(`from=${encodeURIComponent(from)}`);
  await shell.openExternal(`mailto:${encodeURIComponent(to)}?${params.join('&')}`);
}

// Build + send the customer email for one update synced in from FieldNotes.
async function sendFieldNotesCustomerEmail(u) {
  let to = '';
  let name = '';
  let subject = '';
  let text = '';
  const syncedFrom = '(Update provided from FieldNotes sync.)';

  if (u.kind === 'time') {
    const c = u.clientId ? (db.prepare('SELECT * FROM clients WHERE id=?').get(u.clientId) || {}) : {};
    const timeTicket = u.ticketId ? db.prepare('SELECT * FROM tickets WHERE id=?').get(u.ticketId) : null;
    to = String(c.email || (timeTicket ? customerEmailForTicket(timeTicket) : '') || '').trim();
    name = c.name || (timeTicket && timeTicket.customer_name) || '';
    subject = `Time logged for you${u.service ? ' — ' + u.service : ''}${timeTicket ? ' — Ticket #' + timeTicket.id : ''}`;
    text = [
      `Hi ${name || 'there'},`,
      '',
      'Time has been logged on your account from FieldNotes.',
      '',
      `Description: ${u.description || '(none)'}`,
      `Hours: ${u.hours}`,
      `Date: ${u.date}`,
      u.service ? `Service: ${u.service}` : null,
      timeTicket ? `Ticket: #${timeTicket.id}${timeTicket.title ? ' — ' + timeTicket.title : ''}` : null,
      '',
      syncedFrom
    ].filter(v => v !== null).join('\n');
  } else {
    const tk = db.prepare('SELECT * FROM tickets WHERE id=?').get(u.ticketId) || {};
    to = customerEmailForTicket(tk);
    name = tk.customer_name || '';
    const title = tk.title || 'your request';
    if (u.kind === 'ticket') {
      subject = `Ticket #${tk.id} opened: ${title}`;
      const notes = (u.syncedNotes || []).filter(n => n.message && n.message.trim() && n.message.trim() !== 'Ticket created');
      text = [
        `Hi ${name || 'there'},`,
        '',
        'A ticket has been opened for you (synced from FieldNotes):',
        `Ticket #${tk.id}: ${title}`,
        '',
        (tk.description || '').trim() || null,
        notes.length ? 'Notes provided:' : null,
        ...notes.map(n => `- ${n.message}`),
        '',
        `Status: ${tk.status || 'open'}`,
        '',
        syncedFrom
      ].filter(v => v !== null).join('\n');
    } else {
      subject = `Ticket #${tk.id} update: ${title}`;
      text = [
        `Hi ${name || 'there'},`,
        '',
        `An update has been provided on your ticket #${tk.id} (${title}):`,
        '',
        `"${u.message || ''}"`,
        u.author ? `— ${u.author}` : null,
        '',
        `Current status: ${tk.status || 'open'}`,
        '',
        syncedFrom
      ].filter(v => v !== null).join('\n');
    }
  }

  if (!to || !to.includes('@')) return { ok: false, method: 'none', error: 'no-customer-email' };
  return sendCustomerEmail({ to, subject, text });
}

async function importFieldNotesData(data) {
  if (!db || !data) return { ok: false };
  const state = loadSyncState();
  const clientMap = state.clientMap || {};
  const ticketMap = state.ticketMap || {};
  const deletedClientIds = state.deletedClientIds || {};
  const deletedTicketIds = state.deletedTicketIds || {};
  const result = {
    ok: true,
    clientsAdded: 0,
    clientsUpdated: 0,
    clientsDeleted: 0,
    clientsSkipped: 0,
    ticketsAdded: 0,
    ticketsDeleted: 0,
    ticketsNumbered: [],
    errors: [],
    customerUpdates: 0,
    emailsSent: 0,
    emailsSkipped: 0,
    emailsFailed: 0,
    emailErrors: []
  };
  // Updates provided by this sync; emailed after the DB merge completes.
  const customerUpdates = [];

  // Clients: resolve by stable phone ID/alias first, then name|email. Edits
  // update the mapped client instead of inserting a duplicate with the new name.
  let cMap = fieldNotesClientMaps();
  if (Array.isArray(data.clients)) {
    const selC = db.prepare('SELECT * FROM clients WHERE id=?');
    const insC = db.prepare('INSERT INTO clients (name,email,phone,address) VALUES (?,?,?,?)');
    const updC = db.prepare('UPDATE clients SET name=?,email=?,phone=?,address=? WHERE id=?');
    const updTickets = db.prepare(`
      UPDATE tickets
      SET customer_name=?, customer_email=?, customer_phone=?
      WHERE (TRIM(COALESCE(customer_name,'')) <> '' AND lower(customer_name)=lower(?))
         OR (TRIM(COALESCE(customer_email,'')) <> '' AND lower(customer_email)=lower(?))
    `);
    const countInvoices = db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE client_id=?');
    const clearTimeClient = db.prepare('UPDATE time_entries SET client_id=NULL WHERE client_id=?');
    const delC = db.prepare('DELETE FROM clients WHERE id=?');

    for (const c of data.clients) {
      if (!c || c.id == null) continue;
      const aliases = fieldNotesClientAliases(c);
      const pendingDelete = !!(c.deleted || c.pending_delete || c.deleted_at);
      const desktopId = resolveFieldNotesClientId(c, cMap, clientMap);

      if (pendingDelete) {
        if (desktopId && Number(countInvoices.get(desktopId).n || 0) > 0) {
          // Never destroy a client that still has invoices in FieldKit.
          result.clientsSkipped++;
          result.errors.push(`${c.name || 'Customer'} has invoices in FieldKit and was kept.`);
          continue;
        }
        if (desktopId) {
          clearTimeClient.run(desktopId);
          delC.run(desktopId);
          removeFieldNotesClientMappings(clientMap, desktopId);
          cMap = fieldNotesClientMaps();
        }
        result.clientsDeleted++;
        for (const alias of aliases) deletedClientIds[alias] = true;
        continue;
      }

      const name = c.name || 'Unnamed';
      const email = c.email || '';
      const phone = c.phone || '';
      const address = c.address || '';
      let targetId = desktopId;

      if (targetId) {
        const old = selC.get(targetId);
        updC.run(name, email, phone, address, targetId);
        if (old) {
          updTickets.run(name, email, phone, old.name || '', old.email || '');
        }
        result.clientsUpdated++;
      } else {
        const info = insC.run(name, email, phone, address);
        targetId = Number(info.lastInsertRowid);
        result.clientsAdded++;
      }

      cMap = fieldNotesClientMaps();
      for (const alias of aliases) {
        clientMap[alias] = targetId;
        delete deletedClientIds[alias];
      }
    }
  }

  // tickets: append threads to existing, or create new tickets from FieldNotes.
  // Phone-created tickets take a FieldKit ticket number. A reserved FieldKit
  // number is used only when it is still free; otherwise FieldKit assigns the
  // next number and the phone id is mapped so the next export can rename it.
  if (Array.isArray(data.tickets)) {
    const hasT = db.prepare('SELECT 1 FROM tickets WHERE id=?');
    const curTh = db.prepare('SELECT created_at, message FROM ticket_threads WHERE ticket_id=?');
    const insTh = db.prepare('INSERT INTO ticket_threads (ticket_id,author,message,is_internal,created_at) VALUES (?,?,?,?,?)');
    for (const tk of data.tickets) {
      if (!tk) continue;
      const pendingDelete = !!(tk.deleted || tk.pending_delete || tk.deleted_at);
      if (!pendingDelete && !tk.title) continue;
      const aliases = fieldNotesTicketAliases(tk);
      // A phone-created ticket keeps its phone id after FieldKit assigns a real
      // ticket number, so it must be resolved through ticketMap. A ticket that
      // already lives in FieldKit is identified by its real number and must not
      // consult ticketMap: phone aliases can share that number, which used to
      // cross-link comments between unrelated tickets.
      const phoneOrigin = !!(tk.created_on_phone || !isFieldKitTicketNumber(tk.id));
      let desktopId = null;
      if (phoneOrigin) {
        for (const alias of aliases) {
          const mapped = ticketMap[alias];
          if (mapped && hasT.get(mapped)) { desktopId = Number(mapped); break; }
        }
      } else if (tk.id && hasT.get(tk.id)) {
        desktopId = Number(tk.id);
      }
      if (pendingDelete) {
        if (desktopId) {
          deleteFieldKitTicket(desktopId);
          removeFieldNotesTicketMappings(ticketMap, desktopId);
          deletedTicketIds[String(desktopId)] = true;
        }
        for (const alias of aliases) deletedTicketIds[String(alias)] = true;
        result.ticketsDeleted++;
        continue;
      }
      if (desktopId) {
        if (phoneOrigin) rememberFieldNotesTicket(ticketMap, aliases, desktopId);
        const sigs = new Set(curTh.all(desktopId).map(r => (r.created_at||'') + '|' + (r.message||'')));
        if (Array.isArray(tk.threads)) {
          for (const th of tk.threads) {
            const sig = (th.created_at||'') + '|' + (th.message||'');
            if (!sigs.has(sig)) {
              sigs.add(sig);
              const createdAt = th.created_at || new Date().toISOString();
              const message = th.message || '';
              insTh.run(desktopId, th.author || 'FieldNotes', message, th.is_internal ? 1 : 0, createdAt);
              customerUpdates.push({
                kind: 'thread', ticketId: desktopId, author: th.author || 'FieldNotes',
                message, isInternal: !!th.is_internal, createdAt
              });
            }
          }
        }
        db.prepare("UPDATE tickets SET updated_at=datetime('now') WHERE id=?").run(desktopId);
      } else {
        const preferred = (tk.created_on_phone && isFieldKitTicketNumber(tk.id)) ? Number(tk.id) : null;
        const newId = insertTicketFromFieldNotes(tk, preferred);
        if (phoneOrigin) rememberFieldNotesTicket(ticketMap, aliases, newId);
        result.ticketsAdded++;
        result.ticketsNumbered.push({ id: newId, title: tk.title, phoneId: tk.fieldnotes_id || tk.id });
        const syncedNotes = [];
        if (Array.isArray(tk.threads)) {
          for (const th of tk.threads) {
            insTh.run(newId, th.author || 'FieldNotes', th.message || '', th.is_internal ? 1 : 0, th.created_at || new Date().toISOString());
            syncedNotes.push({ author: th.author || 'FieldNotes', message: th.message || '' });
          }
        }
        customerUpdates.push({ kind: 'ticket', ticketId: newId, syncedNotes });
      }
    }
  }

  // time entries: add only ones not already present (avoid duplicates on repeat sync)
  if (Array.isArray(data.time_entries)) {
    const knownC = new Set(db.prepare('SELECT id FROM clients').all().map(r=>r.id));
    const knownT = new Set(db.prepare('SELECT id FROM tickets').all().map(r=>r.id));
    const nameToC = new Map(db.prepare('SELECT id,name FROM clients').all().map(r=>[r.name.toLowerCase(), r.id]));
    const insT = db.prepare('INSERT INTO time_entries (client_id, description, hours, rate, date, service, ticket_id) VALUES (?,?,?,?,?,?,?)');
    const timeSigs = new Set(db.prepare('SELECT client_id, ticket_id, date, hours, description FROM time_entries').all()
      .map(r => `${r.client_id}|${r.ticket_id||''}|${r.date||''}|${Number(r.hours)||0}|${r.description||''}`));
    for (const t of data.time_entries) {
      let cid = t.client_id;
      if (cid && !knownC.has(cid)) cid = clientMap[cid] || null;
      if (!cid && t.client_name) cid = nameToC.get(String(t.client_name).toLowerCase()) || null;
      // A FieldNotes ticket may have been renumbered by FieldKit; map it.
      let ticketId = t.ticket_id != null && t.ticket_id !== '' ? Number(t.ticket_id) : null;
      if (ticketId != null) {
        const mapped = ticketMap[String(ticketId)];
        if (mapped && knownT.has(Number(mapped))) ticketId = Number(mapped);
        else if (knownT.has(ticketId)) ticketId = ticketId;
        else ticketId = null;
      }
      // If the phone entry has no customer, fall back to the ticket's customer.
      if (!cid && ticketId != null) {
        const tk = db.prepare('SELECT customer_name FROM tickets WHERE id=?').get(ticketId);
        if (tk && tk.customer_name) cid = nameToC.get(String(tk.customer_name).toLowerCase()) || null;
      }
      if (!cid && ticketId == null) continue;
      const date = t.date || new Date().toISOString().slice(0,10);
      const hours = Number(t.hours) || 0;
      const desc = t.description || '';
      const sig = `${cid}|${ticketId||''}|${date}|${hours}|${desc}`;
      if (timeSigs.has(sig)) continue;
      timeSigs.add(sig);
      insT.run(cid, desc, hours, Number(t.rate)||0, date, t.service || '', ticketId);
      customerUpdates.push({ kind: 'time', clientId: cid ? Number(cid) : null, ticketId, description: desc, hours, date, service: t.service || '' });
    }
  }

  state.clientMap = clientMap;
  state.ticketMap = ticketMap;
  state.deletedClientIds = deletedClientIds;
  state.deletedTicketIds = deletedTicketIds;
  saveSyncState(state);

  // Every update provided by the FieldNote sync is emailed to the customer.
  result.customerUpdates = customerUpdates.length;
  for (const u of customerUpdates) {
    try {
      const mail = await sendFieldNotesCustomerEmail(u);
      if (mail && mail.ok) result.emailsSent++;
      else if (mail && mail.method === 'none') result.emailsSkipped++;
      else { result.emailsFailed++; result.emailErrors.push((mail && mail.error) || 'email failed'); }
    } catch (err) {
      result.emailsFailed++;
      result.emailErrors.push((err && err.message) || String(err));
    }
  }
  return result;
}

let notesHttpServer = null;
ipcMain.handle('fieldnotes:getData', () => getFieldNotesData());

function findAdb() {
  const home = app.getPath('home');
  const candidates = [
    path.join(home, 'android-tools', 'sdk', 'platform-tools', 'adb'),
    path.join(home, 'Android', 'Sdk', 'platform-tools', 'adb'),
    '/usr/bin/adb',
    '/usr/local/bin/adb',
    '/opt/android-sdk/platform-tools/adb',
    '/usr/lib/android-sdk/platform-tools/adb'
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return 'adb'; // last resort: rely on PATH
}

function usbLog(msg) {
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'fieldnotes-usb.log'), `[${new Date().toISOString()}] ${msg}\n`); } catch {}
}

ipcMain.handle('fieldnotes:usbSync', async () => {
  const adb = findAdb();
  usbLog('start using adb=' + adb);
  if (!adb) { usbLog('FAIL no adb'); return { ok: false, error: 'adb not found. Install Android platform-tools.' }; }
  const pkg = 'com.fieldkit.fieldnotes';
  const remoteDir = `/sdcard/Android/data/${pkg}/files`;
  const tmpDir = app.getPath('temp');
  const src = path.join(tmpDir, 'fieldnotes-sync.json');
  const dst = path.join(tmpDir, 'fieldnotes-notes.json');
  const messages = [];
  try {
    const { stdout: devs } = await execFileAsync(adb, ['devices']);
    const all = devs.split('\n').slice(1).map(l => l.trim()).filter(Boolean);
    usbLog('devices: ' + all.join(' | '));
    if (all.some(l => /\tunauthorized$/.test(l))) {
      usbLog('FAIL unauthorized');
      return { ok: false, error: 'Phone is unauthorized. Unlock the phone and tap "Allow" on the USB debugging prompt, then try again.' };
    }
    const devices = all.filter(l => /\tdevice$/.test(l));
    if (!devices.length) {
      usbLog('FAIL no online device');
      return { ok: false, error: 'No USB device found. Plug in the phone, enable USB debugging, and approve this computer on the phone.' };
    }
    // prefer a wired device (no "host:port") over a wireless-adb device
    const serials = devices.map(l => l.split('\t')[0]);
    const serial = serials.find(s => !s.includes(':')) || serials[0];
    const a = (args) => execFileAsync(adb, ['-s', serial, ...args]);
    fs.writeFileSync(src, JSON.stringify(getFieldNotesData(), null, 2), 'utf8');
    try { await a(['shell', 'mkdir', '-p', remoteDir]); } catch (e) {
      usbLog('FAIL mkdir: ' + (e.stderr || e.message || e));
      return { ok: false, error: 'Could not create phone folder: ' + (e.stderr || e.message || e) };
    }
    try { await a(['push', src, `${remoteDir}/fieldnotes-sync.json`]); } catch (e) {
      usbLog('FAIL push: ' + (e.stderr || e.message || e));
      return { ok: false, error: 'Push failed: ' + (e.stderr || e.message || e) };
    }
    messages.push('Pushed FieldKit data to phone');
    try { await a(['shell', 'am', 'start', '-n', `${pkg}/.MainActivity`]); } catch {}
    // give the app time to start, import the pushed file, and write its notes
    await new Promise(r => setTimeout(r, 4500));
    let pulled = false;
    try {
      await a(['pull', `${remoteDir}/fieldnotes-notes.json`, dst]);
      pulled = true;
    } catch {
      messages.push('No phone notes file yet (add something on the phone first)');
    }
    if (pulled) {
      const json = JSON.parse(fs.readFileSync(dst, 'utf8'));
      const imported = await importFieldNotesData(json);
      messages.push(
        `Imported phone notes into FieldKit ` +
        `(customers +${imported.clientsAdded || 0} / ~${imported.clientsUpdated || 0} / -${imported.clientsDeleted || 0}` +
        `${imported.ticketsDeleted ? `, tickets -${imported.ticketsDeleted}` : ''})`
      );
      if (imported.customerUpdates) {
        messages.push(
          `Customer emails: ${imported.emailsSent || 0} sent` +
          `${imported.emailsSkipped ? `, ${imported.emailsSkipped} skipped (no customer email)` : ''}` +
          `${imported.emailsFailed ? `, ${imported.emailsFailed} failed` : ''}` +
          ` for ${imported.customerUpdates} synced update${imported.customerUpdates === 1 ? '' : 's'}`
        );
      }
      for (const mailErr of (imported.emailErrors || []).slice(0, 3)) messages.push('Email: ' + mailErr);
      const numbered = imported.ticketsNumbered || [];
      if (numbered.length) {
        messages.push('Phone tickets now use FieldKit numbers: ' + numbered.map(t => '#' + t.id).join(', '));
      }
      for (const warning of (imported.errors || []).slice(0, 3)) messages.push(warning);
      // Push the number map back on this same sync. Leave the just-numbered
      // tickets out of the list so an older FieldNotes build does not add them
      // as duplicates; the updated app renames its local ticket from ticketMap.
      try {
        const followup = getFieldNotesData();
        const justNumbered = new Set((imported.ticketsNumbered || []).map(t => Number(t.id)));
        if (justNumbered.size) {
          followup.tickets = (followup.tickets || []).filter(t => !justNumbered.has(Number(t.id)));
        }
        fs.writeFileSync(src, JSON.stringify(followup, null, 2), 'utf8');
        await a(['push', src, `${remoteDir}/fieldnotes-sync.json`]);
        messages.push('Sent FieldKit ticket numbers back to the phone');
      } catch (e) {
        messages.push('Could not send ticket numbers back to the phone: ' + (e.stderr || e.message || e));
      }
    }
    usbLog('OK serial=' + serial + ' ' + messages.join('; '));
    return { ok: true, serial, messages };
  } catch (err) {
    usbLog('EXCEPTION ' + (err.stack || err.message || String(err)));
    return { ok: false, error: (err.stderr || err.message || String(err)).toString().trim() };
  }
});
ipcMain.handle('fieldnotes:pickSyncDir', async () => {
  const res = await dialog.showOpenDialog(mainWindow, { title: 'Select FieldNotes sync folder', properties: ['openDirectory','createDirectory'] });
  return res.canceled ? null : res.filePaths[0];
});
ipcMain.handle('fieldnotes:quickExport', async () => {
  // try common sync locations
  const home = app.getPath('home');
  const candidates = [
    path.join(home, 'Sync', 'FieldNotes'),
    path.join(home, 'Sync'),
    path.join(home, 'Documents', 'Sync'),
    path.join(home, 'fieldnotes-sync')
  ];
  let dir = null;
  for (const c of candidates) {
    try { if (fs.existsSync(c)) { dir = c; break; } } catch {}
  }
  if (!dir) {
    // create one in home/Sync/FieldNotes if possible
    dir = candidates[0];
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  }
  const data = getFieldNotesData();
  const file = path.join(dir, 'fieldnotes-sync.json');
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  return { ok: true, path: file, dir };
});
ipcMain.handle('fieldnotes:exportToFile', async (e, dir) => {
  if (!dir) return { ok: false };
  const data = getFieldNotesData();
  const file = path.join(dir, 'fieldnotes-sync.json');
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
  return { ok: true, path: file };
});
ipcMain.handle('fieldnotes:importData', (e, data) => importFieldNotesData(data));
ipcMain.handle('fieldnotes:startServer', async () => {
  if (notesHttpServer) {
    return { ok: true, url: notesHttpServer.url, port: notesHttpServer.port };
  }
  const http = require('http');
  const os = require('os');
  const srv = http.createServer((req, res) => {
    if (req.url === '/fieldnotes.json' || req.url === '/fieldnotes') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify(getFieldNotesData()));
    } else {
      res.writeHead(404); res.end('no');
    }
  });
  await new Promise(resolve => srv.listen(0, '0.0.0.0', resolve));
  const port = srv.address().port;
  let ip = '127.0.0.1';
  const nets = os.networkInterfaces();
  outer: for (const k of Object.keys(nets)) {
    for (const n of nets[k]) {
      if (n.family === 'IPv4' && !n.internal) { ip = n.address; break outer; }
    }
  }
  notesHttpServer = { server: srv, port, url: `http://${ip}:${port}/fieldnotes.json` };
  return { ok: true, url: notesHttpServer.url, port };
});
ipcMain.handle('fieldnotes:stopServer', () => {
  if (notesHttpServer) { try { notesHttpServer.server.close(); } catch(e){} notesHttpServer = null; }
  return { ok: true };
});

// Renders an HTML document in a hidden window, converts to A4 PDF, asks
// where to save it, then opens it. Shared by invoice + ticket-notes printing.
async function saveHtmlAsPdf(html, dialogOpts) {
  const win = new BrowserWindow({ show: false, width: 900, height: 1300 });
  const tmp = path.join(app.getPath('temp'), `syco-print-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  try {
    await win.loadFile(tmp);
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 }
    });
    win.destroy();

    const save = await dialog.showSaveDialog(mainWindow, dialogOpts);
    if (save.canceled || !save.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(save.filePath, pdf);
    shell.openPath(save.filePath);
    return { ok: true, path: save.filePath };
  } finally {
    fs.rm(tmp, { force: true }, () => {});
    if (!win.isDestroyed()) win.destroy();
  }
}

// PDF export for invoice: renders a print-optimized A4 document, converts
// to PDF via a hidden window, then asks where to save it and opens it.
// opts.includeTicketNotes adds the linked ticket's notes as a second page.
ipcMain.handle('invoice:print', async (e, invoiceId, opts) => {
  try {
    const inv = db.prepare(`
      SELECT inv.*, c.name as client_name, c.email as client_email, c.address as client_address
      FROM invoices inv LEFT JOIN clients c ON c.id=inv.client_id WHERE inv.id=?
    `).get(invoiceId);
    if (!inv) return { ok: false, error: 'Invoice not found' };
    inv.lines = db.prepare('SELECT * FROM invoice_lines WHERE invoice_id=? ORDER BY id').all(invoiceId);
    const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};

    let ticket = null;
    if (inv.ticket_id && opts && opts.includeTicketNotes) {
      ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(inv.ticket_id) || null;
      if (ticket) {
        ticket.threads = db.prepare('SELECT * FROM ticket_threads WHERE ticket_id=? ORDER BY created_at, id').all(ticket.id);
      }
    }

    const html = buildInvoiceHtml(inv, biz, { ticket });
    return await saveHtmlAsPdf(html, {
      title: 'Save Invoice PDF',
      defaultPath: `${inv.number || 'invoice'}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

// PDF export for a ticket's notes/thread (standalone printout).
ipcMain.handle('ticket:printNotes', async (e, ticketId) => {
  try {
    const ticket = db.prepare('SELECT * FROM tickets WHERE id=?').get(ticketId);
    if (!ticket) return { ok: false, error: 'Ticket not found' };
    ticket.threads = db.prepare('SELECT * FROM ticket_threads WHERE ticket_id=? ORDER BY created_at, id').all(ticketId);
    const biz = db.prepare('SELECT * FROM business LIMIT 1').get() || {};

    const html = buildTicketNotesHtml(ticket, biz);
    return await saveHtmlAsPdf(html, {
      title: 'Save Ticket Notes PDF',
      defaultPath: `ticket-${ticket.id}-notes.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    });
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

console.log('FieldKit main ready (vault mode)');