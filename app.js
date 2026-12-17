let currentSection = 'dashboard';
let techs = [];
let items = [];
let clients = [];
let products = [];
let discounts = [];
let ticketsCache = [];
let kanbanCache = [];
let invoicesCache = [];
let shipmentsCache = [];

const SHIP_STATUSES = ['pending', 'preparing', 'shipped', 'in_transit', 'delivered', 'returned', 'cancelled'];

function shipStatusLabel(status) {
  return (status || 'pending').replace(/_/g, ' ');
}

function shipUpdateMessage(s) {
  const item = s.item_name || (s.item_id ? 'Item #' + s.item_id : 'Shipment #' + s.id);
  const lines = [`Shipping update — ${item}`];
  if (s.to_name) lines.push(`To: ${s.to_name}`);
  lines.push(`Status: ${shipStatusLabel(s.status)}`);
  if (s.tracking) lines.push(`Tracking: ${s.tracking}`);
  if (s.shipped_at) lines.push(`Shipped: ${String(s.shipped_at).slice(0, 16).replace('T', ' ')}`);
  if (s.status_notes) lines.push(`Status notes: ${s.status_notes}`);
  if (s.notes) lines.push(`Notes: ${s.notes}`);
  return lines.join('\n');
}

let vaultPath = null;
let vaultPassword = null;
let vaultName = 'Untitled';
let pendingVault = null;  // for open flow

const $ = (id) => document.getElementById(id);

const LAST_VAULT_KEY = 'syco:lastVault';
function getLastVaultPath() {
  try { return localStorage.getItem(LAST_VAULT_KEY); } catch { return null; }
}
function setLastVaultPath(path) {
  try {
    if (path) localStorage.setItem(LAST_VAULT_KEY, path);
    else localStorage.removeItem(LAST_VAULT_KEY);
  } catch {}
}

const ACTIVE_TECH_KEY = 'syco:activeTech';
let activeTechId = null;
try { activeTechId = parseInt(localStorage.getItem(ACTIVE_TECH_KEY)) || null; } catch {}

function getActiveTech() {
  return techs.find(t => t.id === activeTechId) || techs.find(t => t.active) || techs[0] || null;
}
function activeTechName() {
  const t = getActiveTech();
  return t ? t.name : 'Tech';
}
function populateTechDropdown() {
  const dd = $('tech-dropdown');
  if (!dd) return;
  if (!techs.length) {
    dd.innerHTML = '<option value="">No technicians</option>';
    dd.disabled = true;
    activeTechId = null;
    return;
  }
  dd.disabled = false;
  if (!techs.some(t => t.id === activeTechId)) {
    const pref = techs.find(t => t.active) || techs[0];
    activeTechId = pref ? pref.id : null;
    try { localStorage.setItem(ACTIVE_TECH_KEY, String(activeTechId)); } catch {}
  }
  dd.innerHTML = techs.map(t =>
    `<option value="${t.id}">${escapeHtml(t.name)}${t.active ? '' : ' (inactive)'}</option>`
  ).join('');
  dd.value = String(activeTechId);
}
const show = (id) => { 
  document.querySelectorAll('.section').forEach(s => s.classList.remove('active')); 
  const sec = $(id);
  if (sec) sec.classList.add('active');
  currentSection = id; 
  const title = $('top-title');
  if (title) title.textContent = id === 'kanban' ? 'Live Status' : id[0].toUpperCase() + id.slice(1);
  if (id==='kanban') renderKanban();
  if (id==='products') { renderProducts(); renderDiscounts(); }
  if (id==='clients') renderClients();
  if (id==='time') { renderTime(); populateTimerClients(); populateTimerProducts(); } 
  if (id==='appointments') loadAppointments();
  if (id==='settings') { renderSettings(); refreshCalendarOptions(); }
};
const hideModal = () => { const m = $('modal'); if (m) { m.classList.remove('active'); $('modal-content').innerHTML = ''; } };
const showModal = (html) => { $('modal-content').innerHTML = html; $('modal').classList.add('active'); };
const closeInvoiceDetail = () => { const d = $('invoice-detail'); if (d) { d.style.display = 'none'; d.innerHTML = ''; } };

function navSetup() {
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      show(btn.dataset.section);
    };
  });
}

async function refreshAll() {
  techs = await window.syco.listTech();
  populateTechDropdown();
  items = await window.syco.listItems();
  const tks = await window.syco.listTickets();
  ticketsCache = tks;
  kanbanCache = await window.syco.listKanban();
  clients = await window.syco.listClients();
  products = await window.syco.listProducts();
  discounts = await window.syco.listDiscounts();
  timeEntries = await window.syco.listTime();
  business = await window.syco.getBusiness();
  renderBrand();
  const invs = await window.syco.listInvoices();
  invoicesCache = invs;

  renderDashboard();
  renderTickets();
  renderInventory();
  renderInvoices();
  renderClients();
  renderProducts();
  renderDiscounts();
  renderTime();
  renderTechnicians();
  renderShipping();
  populateTimerClients();
  populateTimerProducts();
  if (currentSection === 'kanban') renderKanban();
  if (currentSection === 'appointments') loadAppointments();
  if (currentSection === 'settings') renderSettings();
}

function renderBrand() {
  const el = $('brand-biz');
  if (el) el.textContent = (business && business.name) || '';
}

function renderDashboard() {
  const open = ticketsCache.filter(t => ['open','in_progress'].includes(ticketColumn(t))).length;
  $('stat-tickets').textContent = open;
  $('stat-tech').textContent = techs.filter(t => t.active).length;
  const stock = items.filter(i => (i.quantity || 0) > 0).reduce((a,i)=>a+(i.quantity||0),0);
  $('stat-items').textContent = stock;
  $('stat-invoices').textContent = invoicesCache.filter(i => i.status === 'draft').length;

  const recent = [...ticketsCache].sort((a,b)=> (b.updated_at||'').localeCompare(a.updated_at||'')).slice(0,5);
  $('dash-tickets').innerHTML = recent.length ? `<table><thead><tr><th>#</th><th>Title</th><th>Status</th></tr></thead><tbody>` +
    recent.map(t => `<tr><td>${t.id}</td><td>${escapeHtml(t.title)}</td><td><span class="pill ${t.status}">${t.status}</span></td></tr>`).join('') + `</tbody></table>` : '<div class="muted">No tickets yet</div>';
}

function ticketAgeDays(t) {
  const raw = t.updated_at || t.created_at || '';
  if (!raw) return 0;
  const normalized = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : String(raw).replace(' ', 'T') + 'Z';
  const then = Date.parse(normalized);
  if (!Number.isFinite(then)) return 0;
  return (Date.now() - then) / 86400000;
}
function ticketIsStale(t) {
  const raw = business && business.ticket_stale_days;
  const limit = raw == null || raw === '' ? 14 : Number(raw) || 0;
  if (!limit) return false;
  if (['closed', 'done', 'archived'].includes(String(t.status || '').toLowerCase())) return false;
  return ticketAgeDays(t) >= limit;
}
function staleBadge(t) {
  return ticketIsStale(t) ? '<span class="stale-badge" title="Not updated within the configured limit">stale</span>' : '';
}

function renderTickets() {
  const body = $('tickets-body');
  body.innerHTML = '';
  ticketsCache.forEach(t => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${t.id}${staleBadge(t)}</td>
      <td>${escapeHtml(t.title)}</td>
      <td>${escapeHtml(t.customer_name || '')}<br><span class="muted">${escapeHtml(t.customer_email || '')}</span></td>
      <td><span class="pill ${t.status}">${t.status}</span></td>
      <td>${t.priority || ''}</td>
      <td>${escapeHtml(t.tech_name || 'unassigned')}</td>
      <td class="row">
        <button class="btn small" onclick="viewTicket(${t.id})">Open</button>
        <button class="btn small" onclick="quickMail(${t.id})">Email</button>
        <button class="btn small" onclick="quickText(${t.id})">Text</button>
        <button class="btn small" onclick="openGroveField(${t.id})" title="Open a lightweight Grove Field walk for this ticket">Grove</button>
        ${ticketIsStale(t) ? `<button class="btn small danger" onclick="deleteTicket(${t.id})">Delete stale</button>` : ''}
      </td>`;
    body.appendChild(tr);
  });
  const groveSelect = $('grove-ticket-select');
  if (groveSelect) {
    const previous = groveSelect.value;
    groveSelect.innerHTML = ticketsCache.map(t =>
      `<option value="${t.id}">#${t.id} — ${escapeHtml(t.title || '')}</option>`
    ).join('');
    if (previous && ticketsCache.some(t => String(t.id) === previous)) groveSelect.value = previous;
  }
}

async function openGroveField(id) {
  try {
    const result = await window.syco.openGroveField(id);
    if (result && result.ok === false && result.error) alert(result.error);
  } catch (error) {
    alert(error.message || 'Could not open Grove Field.');
  }
}

function openGroveForSelectedTicket() {
  const id = $('grove-ticket-select')?.value;
  if (!id) { alert('Create a ticket first.'); return; }
  openGroveField(id);
}

function clientDatalist(id) {
  return `<datalist id="${id}">` + clients.map(c =>
    `<option value="${escapeHtml(c.name)}">${escapeHtml(c.email || '')} ${escapeHtml(c.phone || '')}</option>`
  ).join('') + `</datalist>`;
}

function autofillFromClient(nameId, emailId, phoneId) {
  const name = ($(nameId)?.value || '').trim().toLowerCase();
  if (!name) return;
  const c = clients.find(x => (x.name || '').toLowerCase() === name);
  if (!c) return;
  if (emailId && $(emailId)) $(emailId).value = c.email || '';
  if (phoneId && $(phoneId)) $(phoneId).value = c.phone || '';
}

function ticketThreadsHtml(threads) {
  return (threads || []).map(th => `<div style="margin:4px 0;padding-bottom:4px;border-bottom:1px dashed #334155"><b>${escapeHtml(th.author)}</b> <span class="muted">${th.created_at}</span><br>${escapeHtml(th.message)}${th.is_internal?' <span class="tag">internal</span>':''}</div>`).join('');
}

async function viewTicket(id, opts = {}) {
  const data = await window.syco.getTicket(id);
  // When dragging onto a column, preselect that column; otherwise the ticket's own.
  const targetParent = opts.moveTo || parentColumn(data.status);
  const curSub = opts.moveTo ? null : currentSubKey(data.status);
  const curParent = targetParent;
  const moveBanner = opts.moveTo ? `
    <div class="summary-box" style="border-color:#22c55e;margin-top:0">
      Move to <b>${escapeHtml(COLUMNS.find(c => c.key === opts.moveTo)?.label || opts.moveTo)}</b> —
      pick its sub-status, add a comment, then <b>Save &amp; Post</b>.
    </div>` : '';
  const subSelect = (parentKey, selKey, domId) => {
    const c = COLUMNS.find(x => x.key === parentKey);
    const subs = c && c.subs ? c.subs : [];
    if (!subs.length) return '';
    return `<select id="${domId}" class="btn small" style="width:auto" title="Sub-status">
      ${subs.map(s => `<option value="${s.key}" ${s.key === (selKey || subs[0].key) ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
    </select>`;
  };
  const content = `
    ${moveBanner}
    <h3>Ticket #${data.id} — ${escapeHtml(data.title)}</h3>
    <p>${escapeHtml(data.description || '')}</p>
    <div class="row" style="margin:8px 0">
      <select id="t-status" class="btn small" style="width:auto" onchange="syncSubStatus()">
        ${COLUMNS.map(c => `<option value="${c.key}" ${c.key===curParent?'selected':''}>${escapeHtml(c.label)}</option>`).join('')}
      </select>
      ${subSelect(curParent, curSub, 't-substatus')}
      <select id="t-tech" class="btn small" style="width:auto">
        <option value="">unassigned</option>
        ${techs.map(th => `<option value="${th.id}" ${th.id==data.assigned_to?'selected':''}>${escapeHtml(th.name)}</option>`).join('')}
      </select>
      <select id="t-pri" class="btn small" style="width:auto">
        ${['low','normal','high','urgent'].map(p=>`<option ${p===data.priority?'selected':''}>${p}</option>`).join('')}
      </select>
    </div>
    <div class="row" style="margin:8px 0">
      <input id="t-cname" list="t-client-list" placeholder="Customer (search clients)" value="${escapeHtml(data.customer_name||'')}" style="flex:1" oninput="autofillFromClient('t-cname','t-email','t-phone')">
      <input id="t-email" placeholder="Email" value="${escapeHtml(data.customer_email||'')}" style="flex:1">
      <input id="t-phone" placeholder="Phone" value="${escapeHtml(data.customer_phone||'')}" style="flex:1">
    </div>
    ${clientDatalist('t-client-list')}
    <div style="margin:12px 0">
      <strong>Thread</strong>
      <div id="thread-list" style="max-height:200px;overflow:auto;margin:6px 0;padding:4px;border:1px solid #334155;border-radius:6px;background:#0f172a">
        ${ticketThreadsHtml(data.threads)}
      </div>
      <div class="row">
        <input id="thread-msg" placeholder="Add update / comment to post..." style="flex:1">
        <label style="display:flex;align-items:center;gap:4px;font-size:12px"><input type="checkbox" id="thread-int"> internal</label>
      </div>
    </div>
    <div class="row" style="flex-wrap:wrap;align-items:center">
      <button class="btn primary" onclick="saveAndPostTicket(${data.id})">Save &amp; Post</button>
      <button class="btn" onclick="savePostAndEmail(${data.id})">Save, Post &amp; Email Customer</button>
      <button class="btn" onclick="savePostAndText(${data.id})">Save, Post &amp; Text Customer</button>
      <button class="btn" id="btn-sync-mail" onclick="syncTicketMessages(${data.id})" title="Pull new customer replies from Betterbird">Sync Messages from Betterbird</button>
      <button class="btn" onclick="printTicketNotes(${data.id})">Print Notes</button>
      <button class="btn danger" onclick="deleteTicket(${data.id})">Delete Ticket</button>
      <button class="btn" onclick="hideModal()">Close</button>
      <span id="t-save-status" class="muted" style="font-size:12px"></span>
    </div>
  `;
  $('modal-content').innerHTML = content;
  $('modal').classList.add('active');
  window.__pendingSubStatus = opts.sub || null;
  const subSel = document.getElementById('t-substatus');
  if (subSel && subSel.tagName === 'SELECT') {
    subSel.onchange = () => { window.__pendingSubStatus = subSel.value; };
  }
  if (opts.moveTo) {
    const msg = $('thread-msg');
    if (msg) msg.focus();
  }
  syncTicketMessages(id, { silent: true });
}

let ticketSyncToken = 0;

async function syncTicketMessages(ticketId, opts = {}) {
  const token = ++ticketSyncToken;
  const idleLabel = 'Sync Messages from Betterbird';
  const btn = document.getElementById('btn-sync-mail');
  if (btn && !opts.silent) {
    btn.disabled = true;
    btn.textContent = 'Syncing…';
  }

  let res;
  try {
    res = await window.syco.importLatestMail(ticketId);
  } catch (err) {
    res = { ok: false, imported: 0, error: (err && err.message) || String(err) };
  }
  if (token !== ticketSyncToken) return res;

  const currentBtn = document.getElementById('btn-sync-mail');
  if (currentBtn) {
    currentBtn.disabled = false;
    currentBtn.textContent = idleLabel;
  }

  const imported = res && res.imported ? res.imported : (res && res.ok && res.id ? 1 : 0);
  if (imported > 0) {
    const data = await window.syco.getTicket(ticketId);
    if (token !== ticketSyncToken) return res;
    const list = document.getElementById('thread-list');
    if (list && data) list.innerHTML = ticketThreadsHtml(data.threads);
    await refreshAll();
    if (token !== ticketSyncToken) return res;
    flashTicketStatus(`Synced ${imported} customer message${imported === 1 ? '' : 's'} from Betterbird`);
  } else if (!opts.silent) {
    if (res && res.ok === false) flashTicketStatus(`Sync failed: ${res.error || 'unknown error'}`);
    else flashTicketStatus('No new customer messages found in Betterbird');
  }
  return res;
}

function ticketSubs(parentKey) {
  const col = COLUMNS.find(c => c.key === parentKey);
  return col && col.subs ? col.subs : [];
}

function subStatusValue() {
  const el = document.getElementById('t-substatus');
  if (!el || el.tagName !== 'SELECT') return '';
  return el.value || '';
}

function syncSubStatus(preserveValue) {
  const parentEl = $('t-status');
  if (!parentEl) return;
  const subs = ticketSubs(parentEl.value);

  let sel = document.getElementById('t-substatus');
  if (sel && sel.tagName !== 'SELECT') sel = null;

  if (!subs.length) { if (sel) sel.remove(); return; }

  if (!sel) {
    const anchor = $('t-tech') || parentEl.nextSibling;
    sel = document.createElement('select');
    sel.id = 't-substatus';
    sel.className = 'btn small';
    sel.style.width = 'auto';
    sel.title = 'Sub-status';
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(sel, anchor);
    else parentEl.parentNode.appendChild(sel);
    preserveValue = false; // freshly created: default to first sub
  }

  const want = subs.some(s => s.key === preserveValue) ? preserveValue : subs[0].key;
  sel.innerHTML = subs.map(s => `<option value="${s.key}" ${s.key === want ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('');
}

function collectTicketMeta(id) {
  const existing = ticketsCache.find(t => t.id === id) || {};
  const parent = $('t-status').value;
  const subs = ticketSubs(parent);
  let status = parent;
  if (subs.length) {
    const forced = window.__pendingSubStatus;
    const chosen = subs.some(s => s.key === forced) ? forced
      : subs.some(s => s.key === subStatusValue()) ? subStatusValue()
      : subs[0].key;
    status = chosen;
  }
  return {
    ...existing,
    status,
    assigned_to: $('t-tech').value ? parseInt($('t-tech').value) : null,
    priority: $('t-pri').value,
    customer_name: ($('t-cname')?.value || '').trim(),
    customer_email: ($('t-email')?.value || '').trim(),
    customer_phone: ($('t-phone')?.value || '').trim()
  };
}

async function saveAndPostTicket(id, opts = {}) {
  const meta = collectTicketMeta(id);
  const saved = await window.syco.updateTicket(id, meta);
  window.__pendingSubStatus = null;
  if (saved && saved.ok === false) {
    alert('Could not save the ticket: ' + (saved.error || 'unknown error'));
    return { meta, msg: '', saved };
  }
  const msg = ($('thread-msg')?.value || '').trim();
  // Sending to the customer (email/text) must always be customer-visible
  const internal = !opts.external && ($('thread-int')?.checked === true);
  if (msg) await window.syco.addTicketThread(id, activeTechName(), msg, internal);
  // Push the change into the caches so the Live Status board reflects it immediately.
  await refreshAll();
  flashTicketStatus(`Saved — status: ${statusLabel(meta.status)}`);
  return { meta, msg, saved };
}

function flashTicketStatus(text) {
  const el = document.getElementById('t-save-status');
  if (!el) return;
  el.textContent = text;
  el.style.color = '#86efac';
  clearTimeout(flashTicketStatus._t);
  flashTicketStatus._t = setTimeout(() => { el.textContent = ''; }, 3000);
}

function showToast(text) {
  let el = document.getElementById('app-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-toast';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 6000);
}

function callSentNote(res, fallbackNumber, copiedTo) {
  const copyNote = copiedTo ? ` Status copied to ${copiedTo}.` : '';
  if (res && res.via === 'valent') {
    return `Call sent to ${res.device || 'your phone'} — tap the KDE Connect notification on the phone to open the dialer.${copyNote}`;
  }
  return `Dialing ${fallbackNumber}.${copyNote}`;
}

async function saveTicketMeta(id) {
  await saveAndPostTicket(id);
  await refreshAll();
  await viewTicket(id);
}

async function addThread(tid) {
  const msg = ($('thread-msg')?.value || '').trim();
  if (!msg) return;
  const internal = $('thread-int')?.checked === true;
  await window.syco.addTicketThread(tid, activeTechName(), msg, internal);
  await refreshAll();
  await viewTicket(tid);
}

async function savePostAndEmail(id) {
  const { meta, msg } = await saveAndPostTicket(id, { external: true });
  await refreshAll();
  if (!meta.customer_email) {
    alert('No customer email set on this ticket.');
  } else {
    await window.syco.mailTicket(meta, msg || 'An update is available on your support ticket.');
  }
  await viewTicket(id);
}

function ticketStatusMessage(ticket, msg, id) {
  const lines = [`Ticket #${id}: ${ticket.title || ''}`.trim(), `Status: ${statusLabel(ticket.status)}`];
  if (msg) lines.push('', msg);
  return lines.join('\n');
}

async function savePostAndText(id) {
  const { meta, msg } = await saveAndPostTicket(id, { external: true });
  await refreshAll();
  let note = '';
  if (!meta.customer_phone) {
    alert('No customer phone number set on this ticket.');
  } else {
    const statusText = ticketStatusMessage(meta, msg, id);
    const res = await window.syco.textTicket(meta.customer_phone, statusText);
    if (res && res.ok === false) {
      try { await navigator.clipboard.writeText(statusText); } catch (e) {}
      const copied = res.clipboard === 'phone' ? 'your phone clipboard' : 'your clipboard';
      alert('Could not open the dialer on this system (' + (res.error || 'no handler') + ').\n\nThe ticket status was copied to ' + copied + ' so you can paste it into a message.');
    } else {
      const copiedTo = res && res.clipboard === 'phone' ? 'your phone clipboard' : 'your clipboard';
      note = callSentNote(res, meta.customer_phone, copiedTo);
    }
  }
  await viewTicket(id);
  if (note) flashTicketStatus(note);
}

async function sendMailForTicket(id) {
  return savePostAndEmail(id);
}

async function latestPublicUpdate(id) {
  const data = await window.syco.getTicket(id);
  const threads = (data.threads || [])
    .filter(th => !th.is_internal && !(th.author === 'System' && th.message === 'Ticket created'))
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')) || (a.id - b.id));
  return threads.length ? threads[threads.length - 1] : null;
}

async function quickMail(id) {
  const tk = ticketsCache.find(t => t.id === id);
  if (!tk) return;
  if (!tk.customer_email) { alert('No customer email on this ticket.'); return; }
  const latest = await latestPublicUpdate(id);
  const msg = latest ? latest.message
    : (tk.description ? `Update on ticket #${tk.id}: ${tk.title}\n\n${tk.description}` : `Update on ticket #${tk.id}: ${tk.title}`);
  await window.syco.mailTicket(tk, msg);
}

async function quickText(id) {
  const tk = ticketsCache.find(t => t.id === id);
  if (!tk) return;
  if (!tk.customer_phone) { alert('No customer phone on this ticket.'); return; }
  const latest = await latestPublicUpdate(id);
  const statusText = latest ? latest.message : ticketStatusMessage(tk, '', tk.id);
  const res = await window.syco.textTicket(tk.customer_phone, statusText);
  if (res && res.ok === false) {
    try { await navigator.clipboard.writeText(statusText); } catch (e) {}
    const copied = res.clipboard === 'phone' ? 'your phone clipboard' : 'your clipboard';
    alert('Could not open the dialer on this system (' + (res.error || 'no handler') + ').\n\nThe latest update was copied to ' + copied + '.');
  } else {
    const copiedTo = res && res.clipboard === 'phone' ? 'your phone clipboard' : 'your clipboard';
    showToast(callSentNote(res, tk.customer_phone, copiedTo));
  }
}

async function deleteTicket(id) {
  if (!confirm('Delete this ticket?')) return;
  const res = await window.syco.deleteTicket(id);
  hideModal();
  await refreshAll();
  if (res && res.emailSent) {
    showToast('Ticket deleted — opening your email app with the custom deletion response.');
  } else if (res && res.ignoredSources > 0) {
    showToast('Ticket deleted. Inquiry sources recorded so the checker will skip recreating it.');
  } else {
    showToast('Ticket deleted.');
  }
}

async function printTicketNotes(id) {
  const res = await window.syco.printTicketNotes(id);
  if (res && res.ok) return;
  if (res && res.canceled) return;
  alert('Could not print the ticket notes: ' + ((res && res.error) || 'unknown error'));
}

async function pullLatestRepliesOnStartup() {
  try {
    const res = await window.syco.importAllLatestMail();
    let refreshed = false;
    if (res && res.ok && res.imported > 0) {
      await refreshAll();
      refreshed = true;
      showToast(`Pulled ${res.imported} customer repl${res.imported === 1 ? 'y' : 'ies'}`);
    }
    if (res && res.ok && res.inquiriesCreated > 0) {
      if (!refreshed) await refreshAll();
      const n = res.inquiriesCreated;
      showToast(`Created ${n} pending ticket${n === 1 ? '' : 's'} from online inquiry emails`);
    }
  } catch (e) {
    // Startup mail pull is best-effort; the app remains usable if mail is unavailable.
  }
}

async function checkOnlineInquiries() {
  let res;
  try {
    res = await window.syco.importOnlineInquiries();
  } catch (err) {
    res = { ok: false, created: 0, error: (err && err.message) || String(err) };
  }
  if (res && res.ok && res.created > 0) {
    await refreshAll();
    const n = res.created;
    showToast(`Created ${n} pending ticket${n === 1 ? '' : 's'} from online inquiry emails`);
  } else if (res && res.ok) {
    showToast('No new online inquiry emails found in mail database');
  } else if (res) {
    showToast('Inquiry check failed: ' + (res.error || 'unknown'));
  }
}

function showNewTicket() {
  const active = getActiveTech();
  const techOpts = techs.map(t => `<option value="${t.id}" ${active && t.id === active.id ? 'selected' : ''}>${escapeHtml(t.name)}</option>`).join('');
  $('modal-content').innerHTML = `
    <h3>New Ticket</h3>
    <div class="field"><label>Title</label><input id="nt-title"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Customer (search clients)</label><input id="nt-cname" list="nt-client-list" placeholder="Type to search clients..." oninput="autofillFromClient('nt-cname','nt-email','nt-phone')"></div>
      <div class="field" style="flex:1"><label>Email</label><input id="nt-email"></div>
    </div>
    ${clientDatalist('nt-client-list')}
    <div class="field"><label>Phone</label><input id="nt-phone"></div>
    <div class="field"><label>Description</label><textarea id="nt-desc" rows="3"></textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Priority</label><select id="nt-pri"><option>low</option><option selected>normal</option><option>high</option><option>urgent</option></select></div>
      <div class="field" style="flex:1"><label>Assign</label><select id="nt-tech"><option value="">unassigned</option>${techOpts}</select></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createTicket()">Create</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createTicket() {
  const data = {
    title: $('nt-title').value.trim(),
    customer_name: $('nt-cname').value.trim(),
    customer_email: $('nt-email').value.trim(),
    customer_phone: $('nt-phone').value.trim(),
    description: $('nt-desc').value.trim(),
    priority: $('nt-pri').value,
    assigned_to: $('nt-tech').value ? parseInt($('nt-tech').value) : null
  };
  if (!data.title) return alert('Title required');
  await window.syco.addTicket(data);
  hideModal();
  await refreshAll();
}

function renderInventory() {
  const body = $('inventory-body');
  body.innerHTML = '';
  items.forEach(it => {
    const tr = document.createElement('tr');
    const link = it.purchase_link ? `<button class="btn small" onclick="window.syco.openExternal('${it.purchase_link.replace(/'/g,'')}')">Buy</button>` : '';
    tr.innerHTML = `
      <td>${escapeHtml(it.name)}</td>
      <td>${escapeHtml(it.type)}</td>
      <td>$${(it.price||0).toFixed(2)}</td>
      <td>${it.quantity||0}</td>
      <td>${link}</td>
      <td>${escapeHtml(it.assigned_name || '—')}</td>
      <td>${escapeHtml(it.status)}</td>
      <td class="row">
        <button class="btn small" onclick="editItem(${it.id})">Edit</button>
        <button class="btn small danger" onclick="delItem(${it.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

function showNewItem() {
  const techOpts = techs.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  $('modal-content').innerHTML = `
    <h3>New Item</h3>
    <div class="field"><label>Name</label><input id="ni-name"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Type</label><select id="ni-type"><option>device</option><option>part</option><option>accessory</option><option>other</option></select></div>
      <div class="field" style="flex:1"><label>Serial</label><input id="ni-serial"></div>
    </div>
    <div class="field"><label>Purchase Link (any website)</label><input id="ni-link" placeholder="https://..."></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Price</label><input id="ni-price" type="number" step="0.01" value="0"></div>
      <div class="field" style="flex:1"><label>Qty</label><input id="ni-qty" type="number" value="1"></div>
    </div>
    <div class="field"><label>Assign to</label><select id="ni-tech"><option value="">unassigned</option>${techOpts}</select></div>
    <div class="field"><label>Status</label><select id="ni-status"><option>in_stock</option><option>assigned</option><option>shipped</option><option>maintenance</option></select></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createItem()">Add Item</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createItem() {
  const data = {
    name: $('ni-name').value.trim(),
    type: $('ni-type').value,
    serial: $('ni-serial').value.trim(),
    purchase_link: $('ni-link').value.trim(),
    price: parseFloat($('ni-price').value) || 0,
    quantity: parseInt($('ni-qty').value) || 1,
    assigned_to: $('ni-tech').value ? parseInt($('ni-tech').value) : null,
    status: $('ni-status').value
  };
  if (!data.name) return;
  await window.syco.addItem(data);
  hideModal();
  await refreshAll();
}

async function editItem(id) {
  const it = items.find(x => x.id === id);
  if (!it) return;
  const techOpts = techs.map(t => `<option value="${t.id}" ${t.id==it.assigned_to?'selected':''}>${escapeHtml(t.name)}</option>`).join('');
  $('modal-content').innerHTML = `
    <h3>Edit Item #${id}</h3>
    <div class="field"><label>Name</label><input id="ei-name" value="${escapeHtml(it.name)}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Type</label><select id="ei-type"><option ${it.type==='device'?'selected':''}>device</option><option ${it.type==='part'?'selected':''}>part</option><option ${it.type==='accessory'?'selected':''}>accessory</option><option ${it.type==='other'?'selected':''}>other</option></select></div>
      <div class="field" style="flex:1"><label>Serial</label><input id="ei-serial" value="${escapeHtml(it.serial||'')}"></div>
    </div>
    <div class="field"><label>Purchase Link</label><input id="ei-link" value="${escapeHtml(it.purchase_link||'')}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Price</label><input id="ei-price" type="number" step="0.01" value="${it.price||0}"></div>
      <div class="field" style="flex:1"><label>Qty</label><input id="ei-qty" type="number" value="${it.quantity||0}"></div>
    </div>
    <div class="field"><label>Assign to</label><select id="ei-tech"><option value="">unassigned</option>${techOpts}</select></div>
    <div class="field"><label>Status</label><select id="ei-status"><option ${it.status==='in_stock'?'selected':''}>in_stock</option><option ${it.status==='assigned'?'selected':''}>assigned</option><option ${it.status==='shipped'?'selected':''}>shipped</option><option ${it.status==='maintenance'?'selected':''}>maintenance</option></select></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveItem(${id})">Save</button>
      <button class="btn danger" onclick="delItem(${id},true)">Delete</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveItem(id) {
  const data = {
    name: $('ei-name').value.trim(),
    type: $('ei-type').value,
    serial: $('ei-serial').value.trim(),
    purchase_link: $('ei-link').value.trim(),
    price: parseFloat($('ei-price').value)||0,
    quantity: parseInt($('ei-qty').value)||0,
    assigned_to: $('ei-tech').value ? parseInt($('ei-tech').value) : null,
    status: $('ei-status').value,
    notes: ''
  };
  await window.syco.updateItem(id, data);
  hideModal();
  await refreshAll();
}

async function delItem(id, fromModal) {
  if (!confirm('Delete item?')) return;
  await window.syco.deleteItem(id);
  if (fromModal) hideModal();
  await refreshAll();
}

function renderInvoices() {
  const body = $('invoices-body');
  body.innerHTML = '';
  invoicesCache.forEach(inv => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(inv.number)}</td>
      <td>${escapeHtml(inv.client_name || '—')}</td>
      <td><span class="pill">${inv.status}</span></td>
      <td>$${(inv.total||0).toFixed(2)}</td>
      <td class="row">
        <button class="btn small" onclick="viewInvoice(${inv.id})">View</button>
        <button class="btn small" onclick="setInvoiceStatus(${inv.id}, 'paid')">Mark Paid</button>
      </td>`;
    body.appendChild(tr);
  });
}

function ticketsForClient(clientName, clientEmail) {
  const name = (clientName || '').trim().toLowerCase();
  const email = (clientEmail || '').trim().toLowerCase();
  return ticketsCache.filter(t => {
    const tn = (t.customer_name || '').trim().toLowerCase();
    const te = (t.customer_email || '').trim().toLowerCase();
    return (name && tn === name) || (email && te && te === email);
  });
}

/* ============ Plain-English (de-jargon) summary of ticket notes ============ */

const JARGON_GLOSSARY = [
  { re: /\bBSOD\b/gi, label: 'BSOD', replacement: 'a blue screen crash', meaning: 'Windows hitting a fatal error and stopping with a blue screen' },
  { re: /\bboot loop\b/gi, label: 'boot loop', replacement: 'cycle of endless restarts', meaning: 'the machine keeps rebooting instead of starting up' },
  { re: /\bno POST\b|\bwon'?t POST\b/gi, label: 'no POST', replacement: 'no sign of life', meaning: 'powers on but stops before anything appears on screen' },
  { re: /\bre-?imag(?:e|ed|es|ing)\b/gi, label: 'reimage', replacement: 'reinstalled the operating system clean', meaning: 'wiping the disk and installing the operating system fresh' },
  { re: /\bdefrag(?:ment)?(?:ed|ing|s)?\b/gi, label: 'defrag', replacement: 'reorganizing files on the disk', meaning: 'putting file pieces together so the disk can find them faster' },
  { re: /\bDNS\b/gi, label: 'DNS', replacement: 'the internet address lookup service', meaning: 'turns website names into the numeric addresses computers use' },
  { re: /\bDHCP\b/gi, label: 'DHCP', replacement: 'the automatic network setup service', meaning: 'hands out network addresses and settings automatically' },
  { re: /\bIP(?:v[46])?\s+address(?:es)?\b/gi, label: 'IP address', replacement: 'network address', meaning: 'the number that identifies a device on a network' },
  { re: /\bRAM\b/gi, label: 'RAM', replacement: 'memory', meaning: 'the short-term working space the computer uses while running' },
  { re: /\bHDD\b/gi, label: 'HDD', replacement: 'hard drive', meaning: 'the storage disk that holds your files' },
  { re: /\bSSD\b/gi, label: 'SSD', replacement: 'solid-state drive', meaning: 'a fast storage drive with no moving parts' },
  { re: /\bGPU\b/gi, label: 'GPU', replacement: 'graphics chip', meaning: 'the chip that draws pictures and video' },
  { re: /\bPSU\b/gi, label: 'PSU', replacement: 'power supply', meaning: 'the part that feeds electricity to the computer' },
  { re: /\bCPU\b/gi, label: 'CPU', replacement: 'main processor', meaning: 'the chip that does the actual computing' },
  { re: /\bIMAP\b/gi, label: 'IMAP', replacement: 'the mail sync service', meaning: 'keeps email the same across phone and computer' },
  { re: /\bSMTP\b/gi, label: 'SMTP', replacement: 'the outgoing mail server', meaning: 'the service that actually sends email out' },
  { re: /\bVPN\b/gi, label: 'VPN', replacement: 'a private network tunnel', meaning: 'routes internet traffic through an encrypted tunnel' },
  { re: /\bLAN\b/gi, label: 'LAN', replacement: 'the local network', meaning: 'the devices wired or wireless inside the building' },
  { re: /\bBIOS\b|\bUEFI\b/gi, label: 'BIOS/UEFI', replacement: 'the startup settings', meaning: 'the built-in menu that runs before the operating system loads' },
  { re: /\bMFA\b|\b2FA\b/gi, label: 'MFA/2FA', replacement: 'two-step login approval', meaning: 'a second check, like a phone code, after the password' },
  { re: /\bTLS\b|\bSSL\b/gi, label: 'TLS/SSL', replacement: 'the secure connection lock', meaning: 'the encryption that keeps https: sites private' },
  { re: /\bransomware\b/gi, label: 'ransomware', replacement: 'file-locking extortion software', meaning: 'malware that locks your files and demands payment' },
  { re: /\bphishing\b/gi, label: 'phishing', replacement: 'scam messages', meaning: 'fake emails or sites that trick you into giving up passwords' },
  { re: /\btrojan\b/gi, label: 'trojan', replacement: 'disguised harmful program', meaning: 'malware that looks like a normal app' },
  { re: /\bmalware\b/gi, label: 'malware', replacement: 'harmful software', meaning: 'programs made to damage, spy, or steal' },
  { re: /\bfirmware\b/gi, label: 'firmware', replacement: 'built-in hardware software', meaning: 'the low-level software baked into a device' },
  { re: /\bdriver(?:s)?\b/gi, label: 'driver', replacement: 'device software', meaning: 'the software that lets Windows talk to a device' },
  { re: /\blatency\b/gi, label: 'latency', replacement: 'delay', meaning: 'how long data takes to go out and come back' },
  { re: /\bbandwidth\b/gi, label: 'bandwidth', replacement: 'internet capacity', meaning: 'how much data the connection can carry at once' },
  { re: /\bpacket loss\b/gi, label: 'packet loss', replacement: 'data going missing in transit', meaning: 'pieces of data never arriving, which causes stalls' },
  { re: /\bthermal throttl(?:e|es|ed|ing)\b/gi, label: 'thermal throttling', replacement: 'overheating slowdowns', meaning: 'the machine slowing itself down to stay cool' },
  { re: /\bthrottl(?:e|es|ed|ing)\b/gi, label: 'throttling', replacement: 'slowing down on purpose', meaning: 'the system reducing speed, usually to stay cool' },
  { re: /\bcorruption\b/gi, label: 'corruption', replacement: 'file damage', meaning: 'file contents scrambled so programs misbehave' },
  { re: /\bcorrupt(?:ed)?\b/gi, label: 'corrupt', replacement: 'damaged', meaning: 'file contents scrambled so programs misbehave' },
  { re: /\bunbootable\b/gi, label: 'unbootable', replacement: 'unable to start up', meaning: 'the machine never reaches the desktop' },
  { re: /\bOOM\b/gi, label: 'OOM', replacement: 'out of memory', meaning: 'the program ran out of working memory and quit' },
  { re: /\bSMART\b/gi, label: 'SMART', replacement: 'drive health', meaning: "the drive's own built-in warning report about failing" },
  { re: /\bping\b/gi, label: 'ping', replacement: 'a quick reachability test', meaning: 'a tiny signal sent to see if another machine replies' },
  { re: /\bkernel panic\b/gi, label: 'kernel panic', replacement: 'system-level crash', meaning: 'the core of the operating system hitting a fatal error' },
  { re: /\bOS\b/gi, label: 'OS', replacement: 'operating system', meaning: 'the main software (Windows, macOS, Linux) that runs everything' }
];

function dejargon(text, used) {
  let out = String(text || '');
  for (const g of JARGON_GLOSSARY) {
    const before = out;
    out = out.replace(g.re, g.replacement);
    if (out !== before && !used.has(g.label)) used.set(g.label, g.meaning);
  }
  return out;
}

function polish(text) {
  let s = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\b(a|an|the|and|of|to)\s+\1\b/gi, '$1')
    .trim();
  s = s.replace(/(^|[.!?]\s+)([a-z])/g, (m, p, c) => p + c.toUpperCase());
  return s;
}

function firstSentence(text, max) {
  const s = String(text || '');
  const m = s.match(/^[^.!?]*[.!?]?/);
  let out = (m ? m[0] : s).trim() || s;
  if (out.length > max) out = out.slice(0, max).replace(/\s+\S*$/, '') + '…';
  return out;
}

function buildPlainSummary(ticket) {
  if (!ticket || !ticket.id) return '';
  const used = new Map();
  const entries = [];
  if ((ticket.description || '').trim()) {
    entries.push({ who: ticket.customer_name || 'Customer', text: ticket.description });
  }
  (ticket.threads || []).forEach(th => {
    const m = (th.message || '').trim();
    if (!m || m === 'Ticket created') return;
    entries.push({ who: th.author || 'Tech', text: m });
  });
  if (!entries.length) return '';

  const plain = entries.map(e => ({ who: e.who, plain: polish(dejargon(e.text, used)) }));

  let problem = plain[0].plain;
  if (problem.length > 600) problem = problem.slice(0, 600).replace(/\s+\S*$/, '') + '…';

  const latest = plain.slice(-3);
  const jargon = [...used.entries()]
    .map(([label, meaning]) => `<li><b>${escapeHtml(label)}</b> — ${escapeHtml(meaning)}</li>`)
    .join('');

  return `
    <details class="summary-box">
      <summary>Plain-English summary of ticket notes</summary>
      <h5>What was reported</h5>
      <p style="margin:4px 0">${escapeHtml(problem)}</p>
      ${plain.length > 1 ? `
      <h5>Latest notes, in plain words</h5>
      <ul>${latest.map(e => `<li><b>${escapeHtml(e.who)}:</b> ${escapeHtml(firstSentence(e.plain, 160))}</li>`).join('')}</ul>` : ''}
      ${jargon ? `<h5>Jargon translated</h5><ul>${jargon}</ul>` : ''}
    </details>`;
}

function invoiceLineDiscount(line) {
  const gross = (Number(line.quantity) || 0) * (Number(line.unit_price) || 0);
  if (line.discount_type === 'fixed') {
    const value = Math.max(0, Number(line.discount_value) || 0);
    return { gross, amount: Math.min(gross, value), type: 'fixed', value };
  }
  const value = Math.min(100, Math.max(0, Number(line.discount) || 0));
  return { gross, amount: gross * value / 100, type: 'percent', value };
}

function invoiceDiscountLabel(line) {
  const disc = invoiceLineDiscount(line);
  if (!disc.amount) return '';
  const valueText = disc.type === 'fixed' ? '$' + disc.value.toFixed(2) : disc.value + '%';
  return (line.discount_name ? escapeHtml(line.discount_name) + ' · ' : '') + valueText;
}

async function viewInvoice(id) {
  const inv = await window.syco.getInvoice(id);
  business = business || await window.syco.getBusiness() || {};
  let sub = 0;
  let discTotal = 0;
  let linesHtml = inv.lines.map((l, idx) => {
    const disc = invoiceLineDiscount(l);
    const net = disc.gross - disc.amount;
    sub += disc.gross;
    discTotal += disc.amount;
    return `
    <tr>
      <td class="muted">${idx + 1}</td>
      <td>${escapeHtml(l.description)}</td>
      <td>${l.quantity}</td>
      <td>$${(l.unit_price||0).toFixed(2)}</td>
      <td>${invoiceDiscountLabel(l)}</td>
      <td>$${net.toFixed(2)}</td>
      <td><button class="btn small danger" onclick="removeLine(${id},${l.id})">×</button></td>
    </tr>`;
  }).join('');
  const grandTotal = sub - discTotal;

  const logoHtml = business.logo_base64 ? `<img src="${business.logo_base64}" style="max-height:60px;max-width:200px;float:left;margin-right:10px">` : '';
  const qrHtml = business.venmo_qr_base64 ? `<img src="${business.venmo_qr_base64}" style="max-height:80px;max-width:80px;float:right">` : '';

  const linkedTicketId = inv.ticket_id || null;
  let clientTickets = ticketsForClient(inv.client_name, inv.client_email);
  if (linkedTicketId && !clientTickets.some(t => t.id == linkedTicketId)) {
    const lt = ticketsCache.find(t => t.id == linkedTicketId);
    if (lt) clientTickets = [lt, ...clientTickets];
  }
  const ticketOpts = ['<option value="">No ticket</option>']
    .concat(clientTickets.map(t => `<option value="${t.id}" ${linkedTicketId == t.id ? 'selected' : ''}>#${t.id} ${escapeHtml(t.title)}</option>`))
    .join('');
  const ticketHint = clientTickets.length ? '' : 'No tickets on file for this client.';
  const hasLinkedTicket = !!linkedTicketId;

  let linkedTicket = null;
  if (linkedTicketId) {
    try { linkedTicket = await window.syco.getTicket(linkedTicketId); } catch { linkedTicket = null; }
  }
  const summaryHtml = buildPlainSummary(linkedTicket);

  const unbilledTime = (timeEntries || [])
    .filter(t => !t.invoice_id && inv.client_id && t.client_id == inv.client_id)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.id - b.id);
  const unbilledTimeHtml = unbilledTime.length ? `
    <details class="summary-box">
      <summary>Add tracked time (${unbilledTime.length} unbilled)</summary>
      <div style="max-height:200px;overflow:auto;margin:8px 0">
        ${unbilledTime.map(t => `
          <label style="display:flex;align-items:flex-start;gap:8px;padding:5px 0;cursor:pointer;border-bottom:1px solid #334155">
            <input type="checkbox" class="inv-time-check" value="${t.id}" style="width:auto;margin-top:3px">
            <span style="font-size:13px">
              <b>${escapeHtml(t.date || '')}</b>${t.service_name ? ` · ${escapeHtml(t.service_name)}` : ''}
              — ${escapeHtml(t.description || 'Tracked time')}
              <span class="muted">${t.hours} hrs @ $${(t.rate||0).toFixed(2)} = $${((t.hours||0)*(t.rate||0)).toFixed(2)}</span>
            </span>
          </label>`).join('')}
      </div>
      <button class="btn small primary" onclick="addTrackedTimeToInvoice(${id})">Add Selected Time</button>
    </details>` : '<div class="muted" style="margin:8px 0">No unbilled tracked time for this client.</div>';

  // add line form using current items or products for quick add
  const itemOpts = items.map(it => `<option value="i${it.id}">${escapeHtml(it.name)} ($${it.price})</option>`).join('');
  const prodOpts = products.map(p => `<option value="p${p.id}">${escapeHtml(p.name)} ($${p.price})</option>`).join('');
  const discountOpts = discounts.map(d => `<option value="${d.id}">${escapeHtml(d.name)} (${discountValueLabel(d)})</option>`).join('');
  const detail = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div>${logoHtml}<h3 style="margin:0">${escapeHtml(inv.number)} — ${escapeHtml(inv.client_name || '')} <span class="pill">${inv.status}</span></h3></div>
      ${qrHtml}
    </div>
    <div class="muted">${escapeHtml(inv.client_email||'')} ${escapeHtml(inv.client_address||'')}</div>
    <div class="row" style="align-items:center;gap:16px;margin:8px 0;clear:both">
      <div><span class="muted">Date</span> <b>${inv.issue_date || ''}</b></div>
      <div class="row" style="align-items:center;gap:6px">
        <span class="muted">Due date</span>
        <input type="date" id="inv-due" value="${escapeHtml(inv.due_date || '')}" onchange="saveInvoiceDetails(${id})" style="width:150px;padding:4px 6px">
      </div>
      <div class="muted" id="inv-meta-status"></div>
    </div>
    <table style="margin:8px 0">
      <thead><tr><th>#</th><th>Description</th><th>Qty</th><th>Price</th><th>Disc</th><th>Line Total</th><th></th></tr></thead>
      <tbody>${linesHtml || '<tr><td colspan="7" class="muted">No lines</td></tr>'}</tbody>
    </table>
    <div class="row" style="align-items:end;flex-wrap:wrap">
      <div style="flex:1">
        <div class="field"><label>From Inventory</label><select id="il-item"><option value="">Custom...</option>${itemOpts}</select></div>
      </div>
      <div style="flex:1">
        <div class="field"><label>From Products/Services</label><select id="il-product"><option value="">Custom...</option>${prodOpts}</select></div>
      </div>
      <div class="field" style="flex:2"><label>Description</label><input id="il-desc" value="Service"></div>
      <div class="field"><label>Qty</label><input id="il-qty" type="number" value="1" style="width:60px"></div>
      <div class="field"><label>Unit $</label><input id="il-price" type="number" step="0.01" value="0" style="width:80px"></div>
      <div class="field"><label>Discount</label><select id="il-discount" style="width:180px"><option value="">None</option>${discountOpts}</select></div>
      <button class="btn primary small" onclick="addLineToInv(${id})">Add</button>
    </div>
    <div class="row" style="margin-top:8px;align-items:end;gap:16px">
      <div class="field" style="flex:1;max-width:340px;margin:0">
        <label>Linked ticket (this client's tickets only)</label>
        <select id="inv-ticket" onchange="linkTicketToInvoice(${id})">${ticketOpts}</select>
      </div>
      <div class="muted" style="padding-bottom:8px">${escapeHtml(ticketHint)}</div>
    </div>
    ${unbilledTimeHtml}
    ${summaryHtml}
    <div class="row" style="margin-top:8px;align-items:start;gap:16px">
      <div style="flex:2">
        <div class="field"><label>Notes (shown on printed invoice)</label>
          <textarea id="inv-notes" rows="3" onchange="saveInvoiceDetails(${id})" placeholder="Work performed, warranty info, payment terms...">${escapeHtml(inv.notes || '')}</textarea>
        </div>
      </div>
      <div style="flex:1;max-width:280px;margin-left:auto">
        <table style="width:100%">
          <tr><td class="muted">Subtotal</td><td style="text-align:right">$${sub.toFixed(2)}</td></tr>
          ${discTotal > 0 ? `<tr><td class="muted">Discount</td><td style="text-align:right">-$${discTotal.toFixed(2)}</td></tr>` : ''}
          <tr><td><b>Total</b></td><td style="text-align:right"><b>$${grandTotal.toFixed(2)}</b></td></tr>
        </table>
      </div>
    </div>
    <div class="row" style="margin-top:8px;clear:both;align-items:center">
      <button class="btn" onclick="closeInvoiceDetail()">Close</button>
      <button class="btn" onclick="setInvoiceStatus(${id}, 'confirmed')">Confirm</button>
      <button class="btn" onclick="setInvoiceStatus(${id}, 'paid')">Paid</button>
      <button class="btn primary" onclick="printInvoice(${id})">Print / PDF</button>
      <button class="btn" onclick="emailInvoice(${id})">Email Invoice</button>
      <button class="btn danger" onclick="deleteInvoice(${id})">Delete</button>
      <label style="display:flex;align-items:center;gap:6px;font-size:12px;margin-left:auto;cursor:pointer">
        <input type="checkbox" id="inv-inc-ticket" style="width:auto" ${hasLinkedTicket ? 'checked' : 'disabled'}>
        Ticket notes on page 2
      </label>
    </div>`;
  $('invoice-detail').innerHTML = detail;
  $('invoice-detail').style.display = 'block';
  $('modal').classList.remove('active');
}

async function saveInvoiceDetails(id) {
  const due = $('inv-due');
  const notes = $('inv-notes');
  if (!due || !notes) return;
  await window.syco.updateInvoiceDetails(id, { due_date: due.value, notes: notes.value });
  const status = $('inv-meta-status');
  if (status) {
    status.textContent = 'Saved';
    setTimeout(() => { if (status.textContent === 'Saved') status.textContent = ''; }, 2500);
  }
}

async function addLineToInv(invId) {
  const itemSel = $('il-item');
  const prodSel = $('il-product');
  let desc = $('il-desc').value.trim();
  let qty = parseInt($('il-qty').value) || 1;
  let price = parseFloat($('il-price').value) || 0;
  const discountId = parseInt($('il-discount').value) || null;
  let linked = null;

  if (itemSel && itemSel.value && itemSel.value.startsWith('i')) {
    const id = parseInt(itemSel.value.slice(1));
    const it = items.find(x => x.id == id);
    if (it) {
      linked = it.id;
      if (!desc || desc === 'Service') desc = it.name;
      if (!price) price = it.price || 0;
    }
  } else if (prodSel && prodSel.value && prodSel.value.startsWith('p')) {
    const id = parseInt(prodSel.value.slice(1));
    const p = products.find(x => x.id == id);
    if (p) {
      if (!desc || desc === 'Service') desc = p.name;
      if (!price) price = p.price || 0;
    }
  }

  await window.syco.addInvoiceLine(invId, { description: desc, quantity: qty, unit_price: price, discount_id: discountId, linked_item_id: linked });
  await refreshAll();
  viewInvoice(invId);
}

async function removeLine(invId, lineId) {
  await window.syco.deleteInvoiceLine(lineId);
  await refreshAll();
  viewInvoice(invId);
}

async function addTrackedTimeToInvoice(invId) {
  const ids = [...document.querySelectorAll('.inv-time-check:checked')]
    .map(cb => parseInt(cb.value))
    .filter(Boolean);
  if (!ids.length) return alert('Select at least one tracked time entry.');
  const res = await window.syco.addTimeToInvoice(invId, ids);
  if (res && res.ok === false) return alert('Could not add time: ' + (res.error || 'unknown error'));
  await refreshAll();
  viewInvoice(invId);
}

async function emailInvoice(id) {
  await saveInvoiceDetails(id);
  const res = await window.syco.emailInvoice(id);
  if (res && res.ok) return;
  alert('Could not email invoice: ' + ((res && res.error) || 'unknown error'));
}

async function setInvoiceStatus(id, status) {
  await window.syco.updateInvoiceStatus(id, status);
  await refreshAll();
  viewInvoice(id);
}

async function deleteInvoice(id) {
  if (!confirm('Delete invoice?')) return;
  await window.syco.deleteInvoice(id);
  closeInvoiceDetail();
  await refreshAll();
}

async function linkTicketToInvoice(invId) {
  const sel = $('inv-ticket');
  const ticketId = sel && sel.value ? parseInt(sel.value) : null;
  const res = await window.syco.linkInvoiceTicket(invId, ticketId);
  if (res && res.ok === false) alert('Could not link ticket: ' + (res.error || 'unknown error'));
  await viewInvoice(invId);
}

async function printInvoice(id) {
  const inc = $('inv-inc-ticket');
  const opts = { includeTicketNotes: !!(inc && !inc.disabled && inc.checked) };
  const res = await window.syco.printInvoice(id, opts);
  if (res && res.ok) return; // PDF saved + opened by main process
  if (res && res.canceled) return;
  alert('Could not create the invoice PDF: ' + ((res && res.error) || 'unknown error'));
}

function showNewInvoice() {
  if (!clients.length) return alert('Add a client first');
  const datalistId = 'client-datalist';
  const options = clients.map(c => `<option value="${escapeHtml(c.name)}" data-id="${c.id}">`).join('');
  $('modal-content').innerHTML = `
    <h3>New Invoice</h3>
    <div class="field">
      <label>Client</label>
      <input id="inv-client-search" list="${datalistId}" placeholder="Type to search clients..." />
      <datalist id="${datalistId}">${options}</datalist>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createInvoice()">Create Draft</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createInvoice() {
  const searchInput = $('inv-client-search');
  const clientName = searchInput ? searchInput.value.trim() : '';
  let client = clients.find(c => c.name === clientName);
  if (!client) {
    // fallback if exact match not found, use first or alert
    client = clients[0];
    if (!client) return alert('Select a valid client');
  }
  const res = await window.syco.addInvoice({ client_id: client.id });
  hideModal();
  await refreshAll();
  viewInvoice(res.id);
}

function showNewClient() {
  $('modal-content').innerHTML = `
    <h3>New Client</h3>
    <div class="field"><label>Name</label><input id="nc-name"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Email</label><input id="nc-email"></div>
      <div class="field" style="flex:1"><label>Phone</label><input id="nc-phone"></div>
    </div>
    <div class="field"><label>Address</label><input id="nc-addr"></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createClient()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createClient() {
  const d = {
    name: $('nc-name').value.trim(),
    email: $('nc-email').value.trim(),
    phone: $('nc-phone').value.trim(),
    address: $('nc-addr').value.trim()
  };
  if (!d.name) return;
  await window.syco.addClient(d);
  hideModal();
  await refreshAll();
}

function renderTechnicians() {
  const body = $('tech-body');
  body.innerHTML = '';
  techs.forEach(t => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(t.name)}</td>
      <td>${escapeHtml(t.email || '')}</td>
      <td>${escapeHtml(t.phone || '')}</td>
      <td>${t.active ? 'Yes' : 'No'}</td>
      <td class="row">
        <button class="btn small" onclick="editTech(${t.id})">Edit</button>
        <button class="btn small danger" onclick="delTech(${t.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

let filteredProducts = [];

function discountValueLabel(discount) {
  const value = Number(discount.value) || 0;
  return discount.type === 'fixed' ? '$' + value.toFixed(2) : value + '%';
}

function renderDiscounts() {
  const body = $('discounts-body');
  if (!body) return;
  body.innerHTML = '';
  if (!discounts.length) {
    body.innerHTML = '<tr><td colspan="4" class="muted">No discounts defined yet</td></tr>';
    return;
  }
  discounts.forEach(discount => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(discount.name)}</td>
      <td>${discount.type === 'fixed' ? 'Amount off' : 'Percent off'}</td>
      <td>${discountValueLabel(discount)}</td>
      <td class="row">
        <button class="btn small" onclick="editDiscount(${discount.id})">Edit</button>
        <button class="btn small danger" onclick="delDiscount(${discount.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

function syncDiscountValueLabel(prefix) {
  const type = $(prefix + '-type').value;
  const label = $(prefix + '-value-label');
  const input = $(prefix + '-value');
  if (label) label.textContent = type === 'fixed' ? 'Amount off ($)' : 'Percent off (%)';
  if (input) {
    input.max = type === 'percent' ? '100' : '';
    input.placeholder = type === 'fixed' ? '25.00' : '10';
  }
}

function showNewDiscount() {
  $('modal-content').innerHTML = `
    <h3>New Discount</h3>
    <div class="field"><label>Name</label><input id="ndisc-name" placeholder="Senior discount"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Type</label><select id="ndisc-type" onchange="syncDiscountValueLabel('ndisc')">
        <option value="percent">Percent off</option>
        <option value="fixed">Amount off</option>
      </select></div>
      <div class="field" style="flex:1"><label id="ndisc-value-label">Percent off (%)</label><input id="ndisc-value" type="number" min="0" max="100" step="0.01" value="10"></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createDiscount()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createDiscount() {
  const data = {
    name: $('ndisc-name').value.trim(),
    type: $('ndisc-type').value,
    value: parseFloat($('ndisc-value').value) || 0
  };
  if (!data.name) return alert('Discount name is required.');
  const res = await window.syco.addDiscount(data);
  if (res && res.ok === false) return alert('Could not add discount: ' + res.error);
  hideModal();
  await refreshAll();
}

function editDiscount(id) {
  const discount = discounts.find(x => x.id === id);
  if (!discount) return;
  $('modal-content').innerHTML = `
    <h3>Edit Discount</h3>
    <div class="field"><label>Name</label><input id="edisc-name" value="${escapeHtml(discount.name)}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Type</label><select id="edisc-type" onchange="syncDiscountValueLabel('edisc')">
        <option value="percent" ${discount.type === 'percent' ? 'selected' : ''}>Percent off</option>
        <option value="fixed" ${discount.type === 'fixed' ? 'selected' : ''}>Amount off</option>
      </select></div>
      <div class="field" style="flex:1"><label id="edisc-value-label">${discount.type === 'fixed' ? 'Amount off ($)' : 'Percent off (%)'}</label><input id="edisc-value" type="number" min="0" step="0.01" value="${Number(discount.value) || 0}" ${discount.type === 'percent' ? 'max="100"' : ''}></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveDiscount(${id})">Save</button>
      <button class="btn danger" onclick="delDiscount(${id},true)">Delete</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveDiscount(id) {
  const data = {
    name: $('edisc-name').value.trim(),
    type: $('edisc-type').value,
    value: parseFloat($('edisc-value').value) || 0
  };
  if (!data.name) return alert('Discount name is required.');
  const res = await window.syco.updateDiscount(id, data);
  if (res && res.ok === false) return alert('Could not save discount: ' + res.error);
  hideModal();
  await refreshAll();
}

async function delDiscount(id, fromModal) {
  if (!confirm('Delete this discount option?')) return;
  await window.syco.deleteDiscount(id);
  if (fromModal) hideModal();
  await refreshAll();
}

function renderProducts() {
  const body = $('products-body');
  if (!body) return;
  body.innerHTML = '';
  const list = filteredProducts.length ? filteredProducts : products;
  list.forEach(p => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(p.name)}</td>
      <td>${escapeHtml(p.description || '')}</td>
      <td>$${(p.price||0).toFixed(2)}</td>
      <td>${escapeHtml(p.type || 'service')}</td>
      <td class="row">
        <button class="btn small" onclick="editProduct(${p.id})">Edit</button>
        <button class="btn small danger" onclick="delProduct(${p.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

function filterProducts() {
  const q = ($('product-search')?.value || '').toLowerCase();
  if (!q) {
    filteredProducts = [];
  } else {
    filteredProducts = products.filter(p =>
      (p.name || '').toLowerCase().includes(q) ||
      (p.description || '').toLowerCase().includes(q)
    );
  }
  renderProducts();
}

function showNewProduct() {
  $('modal-content').innerHTML = `
    <h3>New Product / Service</h3>
    <div class="field"><label>Name</label><input id="np-name"></div>
    <div class="field"><label>Description</label><textarea id="np-desc" rows="2"></textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Price</label><input id="np-price" type="number" step="0.01" value="0"></div>
      <div class="field" style="flex:1"><label>Type</label><select id="np-type"><option value="service">Service</option><option value="product">Product</option></select></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createProduct()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createProduct() {
  const data = {
    name: $('np-name').value.trim(),
    description: $('np-desc').value.trim(),
    price: parseFloat($('np-price').value) || 0,
    type: $('np-type').value
  };
  if (!data.name) return;
  await window.syco.addProduct(data);
  hideModal();
  await refreshAll();
}

async function editProduct(id) {
  const p = products.find(x => x.id === id);
  if (!p) return;
  $('modal-content').innerHTML = `
    <h3>Edit Product</h3>
    <div class="field"><label>Name</label><input id="ep-name" value="${escapeHtml(p.name)}"></div>
    <div class="field"><label>Description</label><textarea id="ep-desc" rows="2">${escapeHtml(p.description||'')}</textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Price</label><input id="ep-price" type="number" step="0.01" value="${p.price||0}"></div>
      <div class="field" style="flex:1"><label>Type</label><select id="ep-type">
        <option value="service" ${p.type==='service'?'selected':''}>Service</option>
        <option value="product" ${p.type==='product'?'selected':''}>Product</option>
      </select></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveProduct(${id})">Save</button>
      <button class="btn danger" onclick="delProduct(${id},true)">Delete</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveProduct(id) {
  const data = {
    name: $('ep-name').value.trim(),
    description: $('ep-desc').value.trim(),
    price: parseFloat($('ep-price').value)||0,
    type: $('ep-type').value
  };
  await window.syco.updateProduct(id, data);
  hideModal();
  await refreshAll();
}

async function delProduct(id, fromModal) {
  if (!confirm('Delete this product/service?')) return;
  await window.syco.deleteProduct(id);
  if (fromModal) hideModal();
  await refreshAll();
}

let filteredClients = [];
let timerInterval = null;
let timerStart = null;
let timerClientId = null;
let business = {};

function renderClients() {
  const body = $('clients-body');
  if (!body) return;
  body.innerHTML = '';
  const list = filteredClients.length ? filteredClients : clients;
  list.forEach(c => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(c.name)}</td>
      <td>${escapeHtml(c.email || '')}</td>
      <td>${escapeHtml(c.phone || '')}</td>
      <td>${escapeHtml(c.address || '')}</td>
      <td class="row">
        <button class="btn small" onclick="emailClient(${c.id})" ${c.email ? '' : 'disabled title="No email on file"'}>Email</button>
        <button class="btn small" onclick="callClient(${c.id})" ${c.phone ? '' : 'disabled title="No phone on file"'}>Call</button>
        <button class="btn small" onclick="editClient(${c.id})">Edit</button>
        <button class="btn small danger" onclick="delClient(${c.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

function filterClients() {
  const q = ($('client-search')?.value || '').toLowerCase();
  if (!q) {
    filteredClients = [];
  } else {
    filteredClients = clients.filter(c =>
      (c.name || '').toLowerCase().includes(q) ||
      (c.email || '').toLowerCase().includes(q) ||
      (c.phone || '').toLowerCase().includes(q)
    );
  }
  renderClients();
}

async function emailClient(id) {
  const c = clients.find(x => x.id === id);
  if (!c) return;
  if (!c.email) return alert('No email on file for this client.');
  const res = await window.syco.mailClient(c);
  if (res && res.ok === false) {
    try { await navigator.clipboard.writeText(c.email); } catch (e) {}
    alert('Could not open an email app on this system (' + (res.error || 'no handler') + ').\n\nThe email address was copied to your clipboard.');
  }
}

async function callClient(id) {
  const c = clients.find(x => x.id === id);
  if (!c) return;
  if (!c.phone) return alert('No phone number on file for this client.');
  const res = await window.syco.callClient(c.phone);
  if (res && res.ok === false) {
    try { await navigator.clipboard.writeText(c.phone); } catch (e) {}
    alert('Could not open a phone app or connected KDE Connect/Valent device (' + (res.error || 'no handler') + ').\n\nThe phone number was copied to your clipboard.');
  } else if (res && res.via === 'valent') {
    showToast(callSentNote(res, c.phone));
  }
}

function showNewClient() {
  $('modal-content').innerHTML = `
    <h3>New Client</h3>
    <div class="field"><label>Name</label><input id="nc-name"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Email</label><input id="nc-email"></div>
      <div class="field" style="flex:1"><label>Phone</label><input id="nc-phone"></div>
    </div>
    <div class="field"><label>Address</label><input id="nc-addr"></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createClient()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createClient() {
  const d = {
    name: $('nc-name').value.trim(),
    email: $('nc-email').value.trim(),
    phone: $('nc-phone').value.trim(),
    address: $('nc-addr').value.trim()
  };
  if (!d.name) return;
  await window.syco.addClient(d);
  hideModal();
  await refreshAll();
}

async function editClient(id) {
  const c = clients.find(x => x.id === id);
  if (!c) return;
  $('modal-content').innerHTML = `
    <h3>Edit Client</h3>
    <div class="field"><label>Name</label><input id="ec-name" value="${escapeHtml(c.name)}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Email</label><input id="ec-email" value="${escapeHtml(c.email||'')}"></div>
      <div class="field" style="flex:1"><label>Phone</label><input id="ec-phone" value="${escapeHtml(c.phone||'')}"></div>
    </div>
    <div class="field"><label>Address</label><input id="ec-addr" value="${escapeHtml(c.address||'')}"></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveClient(${id})">Save</button>
      <button class="btn danger" onclick="delClient(${id},true)">Delete</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveClient(id) {
  const d = {
    name: $('ec-name').value.trim(),
    email: $('ec-email').value.trim(),
    phone: $('ec-phone').value.trim(),
    address: $('ec-addr').value.trim()
  };
  await window.syco.updateClient(id, d);
  hideModal();
  await refreshAll();
}

async function delClient(id, fromModal) {
  if (!confirm('Delete this client?')) return;
  await window.syco.deleteClient(id);
  if (fromModal) hideModal();
  await refreshAll();
}

let timeEntries = [];

function renderTime() {
  const body = $('time-body');
  if (!body) return;
  const q = ($('time-search')?.value || '').trim().toLowerCase();
  const list = q
    ? timeEntries.filter(t => [t.date, t.client_name, t.ticket_title, t.service_name, t.description]
        .some(v => String(v || '').toLowerCase().includes(q)))
    : timeEntries;
  body.innerHTML = '';
  if (!list.length) {
    body.innerHTML = `<tr><td colspan="10" class="muted">${q ? 'No matching time entries' : 'No time entries yet'}</td></tr>`;
    return;
  }
  list.forEach(t => {
    const tr = document.createElement('tr');
    const rate = Number(t.rate) || 0;
    const rateAction = t.invoice_id
      ? '<span class="muted">Invoiced</span>'
      : `<button class="btn small" onclick="setTimeRate(${t.id})" title="${rate > 0 ? 'Edit the hourly rate' : 'Add the missing hourly rate'}">${rate > 0 ? 'Edit rate' : 'Add hourly rate'}</button>`;
    tr.innerHTML = `
      <td><input type="checkbox" class="time-check" value="${t.id}" style="width:auto" ${t.invoice_id ? 'disabled title="Already invoiced"' : ''}></td>
      <td>${escapeHtml(t.date || '')}</td>
      <td>${escapeHtml(t.client_name || '')}</td>
      <td>${t.ticket_id ? '#' + t.ticket_id + (t.ticket_title ? ' ' + escapeHtml(t.ticket_title) : '') : ''}</td>
      <td>${escapeHtml(t.service_name || '')}</td>
      <td>${escapeHtml(t.description || '')}</td>
      <td>${t.hours}</td>
      <td>$${rate.toFixed(2)}</td>
      <td>$${((t.hours||0)*rate).toFixed(2)}</td>
      <td class="row">
        ${t.invoice_id ? '<span class="muted">Invoiced</span>' : rateAction}
        <button class="btn small danger" onclick="delTime(${t.id})">×</button>
      </td>`;
    body.appendChild(tr);
  });
}

function filterTime() {
  renderTime();
}

function selectedTimeIds() {
  return [...document.querySelectorAll('.time-check:checked')]
    .map(cb => parseInt(cb.value))
    .filter(Boolean);
}

// Hourly rate editor for time entries (especially FieldNotes imports, which
// only send hours). Opens for one row or every selected row.
let timeRateContext = null;

function setTimeRate(id) {
  const t = timeEntries.find(x => x.id === id);
  if (t) openTimeRateModal([t], t.rate || 0);
}

function setSelectedTimeRates() {
  const ids = selectedTimeIds();
  if (!ids.length) return alert('Select one or more time entries first.');
  const entries = timeEntries.filter(t => ids.includes(t.id));
  const rates = [...new Set(entries.map(t => Number(t.rate) || 0))];
  openTimeRateModal(entries, rates.length === 1 ? rates[0] : 0);
}

function openTimeRateModal(entries, initialRate) {
  entries = (entries || []).filter(Boolean);
  if (!entries.length) return alert('Select one or more time entries first.');
  const invoiced = entries.filter(t => t.invoice_id);
  if (invoiced.length) {
    return alert('That time is already on an invoice. Remove it from the invoice first.');
  }
  const hours = entries.reduce((sum, t) => sum + (Number(t.hours) || 0), 0);
  timeRateContext = { ids: entries.map(t => t.id), hours };
  const detail = entries.length === 1
    ? `${entries[0].client_name || 'Time entry'} · ${Number(entries[0].hours) || 0} hrs${entries[0].description ? ' · ' + entries[0].description : ''}`
    : `${entries.length} time entries · ${hours.toFixed(2)} hrs`;
  showModal(`
    <h3>Set Hourly Rate</h3>
    <p class="muted" style="margin-top:0">${escapeHtml(detail)}</p>
    <div class="field"><label>Hourly rate ($/hr)</label>
      <input id="time-rate-input" type="number" min="0" step="0.01" value="${Number(initialRate) ? Number(initialRate).toFixed(2) : ''}" placeholder="e.g. 100" oninput="updateTimeRatePreview()">
    </div>
    <p class="muted" id="time-rate-preview" style="margin:6px 0 0"></p>
    <div class="row" style="margin-top:12px">
      <button class="btn" onclick="cancelTimeRate()">Cancel</button>
      <button class="btn primary" onclick="saveTimeRates()">Save rate</button>
    </div>`);
  updateTimeRatePreview();
  setTimeout(() => { const el = $('time-rate-input'); if (el) { el.focus(); el.select(); } }, 30);
}

function updateTimeRatePreview() {
  if (!timeRateContext) return;
  const el = $('time-rate-preview');
  if (!el) return;
  const rate = parseFloat($('time-rate-input').value) || 0;
  el.textContent = `Amount: $${(rate * timeRateContext.hours).toFixed(2)} for ${timeRateContext.hours.toFixed(2)} hrs`;
}

function cancelTimeRate() {
  timeRateContext = null;
  hideModal();
}

async function saveTimeRates() {
  const ctx = timeRateContext;
  if (!ctx) return;
  const rate = parseFloat($('time-rate-input').value);
  if (!isFinite(rate) || rate < 0) return alert('Enter a valid hourly rate.');
  const res = await window.syco.setTimeRate(ctx.ids, rate);
  if (!res || res.ok === false) return alert('Could not save the hourly rate.');
  cancelTimeRate();
  await refreshAll();
  showToast(`Hourly rate saved for ${ctx.ids.length} time ${ctx.ids.length === 1 ? 'entry' : 'entries'}. Press Ctrl+S to save the vault.`);
}

function startTimer() {
  if (timerInterval) return;
  timerStart = Date.now();
  timerInterval = setInterval(updateTimerDisplay, 1000);
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const display = $('timer-display');
  if (!display || !timerStart) return;
  const elapsed = Math.floor((Date.now() - timerStart) / 1000);
  const h = Math.floor(elapsed / 3600);
  const m = Math.floor((elapsed % 3600) / 60);
  const s = elapsed % 60;
  display.textContent = `${h.toString().padStart(2,'0')}:${m.toString().padStart(2,'0')}:${s.toString().padStart(2,'0')}`;
}

async function stopTimer() {
  if (!timerInterval) return;
  clearInterval(timerInterval);
  timerInterval = null;
  const elapsedMs = Date.now() - timerStart;
  const hours = (elapsedMs / 3600000).toFixed(2);
  const clientId = parseInt($('timer-client').value);
  const serviceInput = ($('timer-product')?.value || '').trim();
  const product = serviceInput
    ? products.find(p => (p.name || '').toLowerCase() === serviceInput.toLowerCase())
    : null;
  const desc = $('timer-desc').value.trim() || (product ? product.name : 'Billable time');
  const rate = parseFloat($('timer-rate').value) || 0;
  const date = new Date().toISOString().slice(0,10);

  if (!clientId) return alert('Select a client for the timer');

  await window.syco.addTime({
    client_id: clientId,
    description: desc,
    hours: parseFloat(hours),
    rate,
    date,
    product_id: product ? product.id : null,
    service: product ? product.name : serviceInput
  });
  $('timer-display').textContent = '00:00:00';
  timerStart = null;
  await refreshAll();
  renderTime();
}

async function delTime(id) {
  if (!confirm('Delete time entry?')) return;
  await window.syco.deleteTime(id);
  await refreshAll();
}

function populateTimerClients() {
  const sel = $('timer-client');
  if (!sel) return;
  sel.innerHTML = '<option value="">Select client...</option>' + clients.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
}

function populateTimerProducts() {
  const list = $('timer-product-list');
  if (!list) return;
  list.innerHTML = products.map(p =>
    `<option value="${escapeHtml(p.name)}">${escapeHtml(p.type || 'service')} · $${(p.price||0).toFixed(2)}</option>`
  ).join('');
}

let appointmentsCache = [];
let appointmentSuggestions = [];
let calendarInfo = { profiles: [], calendars: [] };
let smartSlots = [];

function localDateInputValue(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function localDateTimeValue(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fillCalendarSelect(select, preserve) {
  if (!select) return;
  const sourceSel = $('set-appt-source');
  const source = sourceSel ? sourceSel.value : (business && business.appt_calendar_source) || '';
  const list = calendarInfo.calendars.filter(c => !source || c.source === source);
  select.innerHTML = '<option value="">All calendars (busy times)</option>' + list.map(c =>
    `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`
  ).join('');
  if (preserve && list.some(c => String(c.id) === String(preserve))) select.value = preserve;
}

function onCalendarSourceChange() {
  fillCalendarSelect($('set-appt-calendar'), '');
}

function renderApptCalendarInfo() {
  const el = $('appt-cal-info');
  if (!el) return;
  if (!calendarInfo.calendars.length) {
    el.innerHTML = '<span class="muted">No Thunderbird / Betterbird calendars found yet. Open the app once, then press “Find smart times”.</span>';
    return;
  }
  const selected = calendarInfo.calendars.find(c => String(c.id) === String((business && business.appt_calendar_id) || ''));
  const targetNote = selected
    ? `Booked visits are written to <strong>${escapeHtml(selected.name)}</strong>.`
    : 'No specific calendar is selected, so booked visits write to the first detected calendar. Pick one in Settings to change that.';
  el.innerHTML = `<span class="muted">Using ${calendarInfo.calendars.length} calendar${calendarInfo.calendars.length === 1 ? '' : 's'}:</span><br>` +
    calendarInfo.calendars.slice(0, 12).map(c => `<span class="cal-chip">${escapeHtml(c.name)}</span>`).join('') +
    `<div class="muted" style="margin-top:6px">${targetNote}</div>`;
}

async function refreshCalendarOptions(showStatus) {
  try {
    calendarInfo = await window.syco.listCalendars();
  } catch (err) {
    calendarInfo = { profiles: [], calendars: [] };
  }
  const sourceSel = $('set-appt-source');
  if (sourceSel) {
    const keep = sourceSel.value || (business && business.appt_calendar_source) || '';
    sourceSel.innerHTML = '<option value="">Auto-detect (all calendars)</option>' + (calendarInfo.profiles || []).map(p =>
      `<option value="${escapeHtml(p.path)}">${escapeHtml(p.label || p.profile || p.path)}</option>`
    ).join('');
    if ([...sourceSel.options].some(o => o.value === keep)) sourceSel.value = keep;
    fillCalendarSelect($('set-appt-calendar'), (business && business.appt_calendar_id) || '');
  }
  renderApptCalendarInfo();
  const status = $('set-cal-status');
  if (status && showStatus) {
    status.textContent = calendarInfo.calendars.length
      ? `Detected ${calendarInfo.calendars.length} calendar(s) in ${calendarInfo.profiles.length} profile(s).`
      : 'No calendars detected. Check that Thunderbird/Betterbird has a local calendar.';
  }
}

function normalizeCustomerName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function phoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function clientMatchesTicket(c, t, linkedClientIds) {
  if (!c || !t) return false;
  if (linkedClientIds && linkedClientIds.has(String(c.id))) return true;
  if (t.client_id != null && String(t.client_id) === String(c.id)) return true;
  const cn = normalizeCustomerName(c.name);
  const tn = normalizeCustomerName(t.customer_name);
  if (cn && tn && cn === tn) return true;
  const ce = String(c.email || '').trim().toLowerCase();
  const te = String(t.customer_email || '').trim().toLowerCase();
  if (ce && te && ce === te) return true;
  const cp = phoneDigits(c.phone);
  const tp = phoneDigits(t.customer_phone);
  return !!(cp.length >= 7 && tp.length >= 7 && cp === tp);
}

// Time entries and invoices already link a ticket to a client, so use those
// links to keep the appointment ticket list accurate even when a ticket's
// customer name was typed differently from the client file.
function clientLinksForTickets() {
  const links = new Map();
  const add = (ticketId, clientId) => {
    if (ticketId == null || clientId == null) return;
    const key = String(ticketId);
    if (!links.has(key)) links.set(key, new Set());
    links.get(key).add(String(clientId));
  };
  for (const t of ticketsCache) if (t.client_id != null) add(t.id, t.client_id);
  for (const te of (typeof timeEntries !== 'undefined' ? timeEntries : []) || []) add(te.ticket_id, te.client_id);
  for (const inv of (typeof invoicesCache !== 'undefined' ? invoicesCache : []) || []) add(inv.ticket_id, inv.client_id);
  return links;
}

function appointmentTicketsForClient(clientId) {
  const c = clients.find(x => String(x.id) === String(clientId));
  if (!c) return ticketsCache;
  const links = clientLinksForTickets();
  return ticketsCache.filter(t => clientMatchesTicket(c, t, links.get(String(t.id))));
}

function populateAppointmentTicketOptions(preserve) {
  const ticketSel = $('appt-ticket');
  if (!ticketSel) return;
  const keep = preserve !== undefined ? String(preserve) : ticketSel.value;
  const clientId = $('appt-client') ? $('appt-client').value : '';
  const client = clients.find(c => String(c.id) === String(clientId));
  const list = appointmentTicketsForClient(clientId);
  const emptyLabel = client ? '— no ticket —' : '— all tickets —';
  ticketSel.innerHTML = `<option value="">${emptyLabel}</option>` + list.map(t =>
    `<option value="${t.id}">#${t.id} ${escapeHtml(t.title || '')}</option>`
  ).join('');
  if (keep && list.some(t => String(t.id) === keep)) ticketSel.value = keep;
}

function onApptClientChange() {
  populateAppointmentTicketOptions('');
  const mode = $('appt-location-mode');
  if (!mode || mode.value === 'customer') onApptLocationModeChange();
}

function onApptLocationModeChange() {
  const mode = $('appt-location-mode');
  const input = $('appt-location');
  if (!mode || !input) return;
  if (mode.value === 'remote') {
    input.value = 'Remote';
    input.readOnly = true;
  } else if (mode.value === 'other') {
    input.readOnly = false;
    if (input.dataset.auto === '1') input.value = '';
    input.dataset.auto = '0';
    input.focus();
  } else {
    const clientId = $('appt-client') ? $('appt-client').value : '';
    const client = clients.find(c => String(c.id) === String(clientId));
    input.value = client ? (client.address || '') : '';
    input.readOnly = true;
    input.dataset.auto = '1';
  }
}

function populateAppointmentSelects() {
  const clientSel = $('appt-client');
  if (clientSel) {
    const keep = clientSel.value;
    clientSel.innerHTML = '<option value="">— none —</option>' + clients.map(c =>
      `<option value="${c.id}">${escapeHtml(c.name)}</option>`
    ).join('');
    if (keep) clientSel.value = keep;
  }
  populateAppointmentTicketOptions();
  const techSel = $('appt-tech');
  if (techSel) {
    const keep = techSel.value;
    techSel.innerHTML = '<option value="">— any tech —</option>' + techs.map(t =>
      `<option value="${t.id}">${escapeHtml(t.name)}${t.active ? '' : ' (inactive)'}</option>`
    ).join('');
    if (keep) techSel.value = keep;
  }
  const listTech = $('appt-list-tech');
  if (listTech) {
    const keep = listTech.value;
    listTech.innerHTML = '<option value="">All technicians</option>' + techs.map(t =>
      `<option value="${t.id}">${escapeHtml(t.name)}</option>`
    ).join('');
    if (keep) listTech.value = keep;
  }
  const dateEl = $('appt-date');
  if (dateEl && !dateEl.value) dateEl.value = localDateInputValue(new Date());
  const durationEl = $('appt-duration');
  if (durationEl && business && business.appt_duration) durationEl.value = business.appt_duration;
  if ($('appt-location-mode') && !$('appt-location').value) onApptLocationModeChange();
}

async function loadAppointments() {
  appointmentsCache = await window.syco.listAppointments();
  populateAppointmentSelects();
  renderAppointments();
  if (!calendarInfo.calendars.length) await refreshCalendarOptions();
  else renderApptCalendarInfo();
  await loadAppointmentSuggestions();
}

async function loadAppointmentSuggestions(showStatus) {
  const el = $('appt-suggestions');
  if (!window.syco.suggestAppointments) return;
  if (el) el.innerHTML = '<span class="muted">Ranking open tickets…</span>';
  try {
    const res = await window.syco.suggestAppointments({});
    appointmentSuggestions = (res && res.suggestions) || [];
  } catch (err) {
    appointmentSuggestions = [];
    if (el) el.innerHTML = `<span class="muted">Could not load suggestions: ${escapeHtml(err.message || String(err))}</span>`;
    return;
  }
  renderAppointmentSuggestions();
  if (showStatus) setApptStatus(`Updated ${appointmentSuggestions.length} suggested visit${appointmentSuggestions.length === 1 ? '' : 's'}.`);
}

function renderAppointmentSuggestions() {
  const el = $('appt-suggestions');
  if (!el) return;
  if (!appointmentSuggestions.length) {
    el.innerHTML = '<div class="muted">No open tickets need scheduling.</div>';
    return;
  }
  el.innerHTML = appointmentSuggestions.map((s, i) => {
    const due = s.overdue
      ? '<span class="pill" style="background:#b91c1c;color:#fff">overdue</span>'
      : `<span class="muted">due ${escapeHtml(s.deadline)} (${s.days_left <= 0 ? 'today' : s.days_left + ' day' + (s.days_left === 1 ? '' : 's')})</span>`;
    const when = s.has_slot
      ? `<span class="cal-chip">${escapeHtml(String(s.suggested_start).replace('T', ' '))}</span>`
      : '<span class="muted">no open slot in the current window</span>';
    return `<div class="appt-item" style="border-left-color:${s.overdue ? '#b91c1c' : 'var(--accent)'}">
      <div class="when">#${s.ticket_id} · ${escapeHtml(String(s.priority || '').toUpperCase())} ${due}</div>
      <div style="font-weight:600;margin-top:2px">${escapeHtml(s.title || '')}</div>
      <div class="muted">${s.client_name ? escapeHtml(s.client_name) : 'no customer record'}${s.tech_name ? ' · ' + escapeHtml(s.tech_name) : ' · unassigned'}</div>
      <div class="muted" style="margin-top:3px">Suggested: ${when}</div>
      <div class="row" style="margin-top:6px">
        <button class="btn small" onclick="applySuggestion(${i})" ${s.has_slot ? '' : 'disabled'}>Use suggested time</button>
        <button class="btn small" onclick="viewTicket(${s.ticket_id})">Open ticket</button>
      </div>
    </div>`;
  }).join('');
}

function applySuggestion(index) {
  const s = appointmentSuggestions[index];
  if (!s) return;
  const ticket = ticketsCache.find(t => String(t.id) === String(s.ticket_id));
  const client = clients.find(c => String(c.id) === String(s.client_id)) ||
    clients.find(c => (c.name || '').toLowerCase() === String(s.client_name || '').toLowerCase());
  if ($('appt-title')) $('appt-title').value = s.title || (ticket ? ticket.title : '');
  if ($('appt-client')) $('appt-client').value = client ? client.id : '';
  populateAppointmentTicketOptions(s.ticket_id);
  if ($('appt-ticket')) $('appt-ticket').value = String(s.ticket_id);
  if ($('appt-tech')) $('appt-tech').value = s.tech_id ? String(s.tech_id) : '';
  if (s.suggested_start) {
    if ($('appt-date')) $('appt-date').value = String(s.suggested_start).slice(0, 10);
    if ($('appt-time')) $('appt-time').value = String(s.suggested_start).slice(11, 16);
    if ($('appt-duration') && s.suggested_end) {
      const mins = Math.round((new Date(s.suggested_end).getTime() - new Date(s.suggested_start).getTime()) / 60000);
      if (mins >= 15) $('appt-duration').value = mins;
    }
  }
  if ($('appt-location-mode')) $('appt-location-mode').value = 'customer';
  onApptLocationModeChange();
  setApptStatus(`Loaded ticket #${s.ticket_id}${s.overdue ? ' (overdue)' : ''}. Review and press “Book appointment”.`);
}


function setApptStatus(message) {
  const el = $('appt-status');
  if (el) el.textContent = message || '';
}

async function findSmartSlots() {
  const techId = $('appt-tech') ? $('appt-tech').value : '';
  const duration = $('appt-duration') ? parseInt($('appt-duration').value, 10) || 60 : 60;
  setApptStatus('Checking calendars and existing appointments…');
  const box = $('appt-slots');
  if (box) box.innerHTML = '<span class="muted">Looking for openings…</span>';
  try {
    const res = await window.syco.appointmentSlots({ techId, duration });
    smartSlots = res.slots || [];
    if (!box) return;
    if (!smartSlots.length) {
      box.innerHTML = '<span class="muted">No openings found. Try a shorter duration or a longer horizon in Settings.</span>';
      setApptStatus('No open slots in the configured window.');
      return;
    }
    box.innerHTML = smartSlots.map((s, i) =>
      `<button class="appt-slot" onclick="pickSlot(${i})">${escapeHtml(s.label)}</button>`
    ).join('');
    setApptStatus(`Found ${smartSlots.length} open slot${smartSlots.length === 1 ? '' : 's'}.`);
  } catch (err) {
    if (box) box.innerHTML = '<span class="muted">Could not read calendars.</span>';
    setApptStatus(err.message || 'Could not read calendars.');
  }
}

function pickSlot(index) {
  const slot = smartSlots[index];
  if (!slot) return;
  const dateEl = $('appt-date');
  const timeEl = $('appt-time');
  if (dateEl) dateEl.value = slot.start.slice(0, 10);
  if (timeEl) timeEl.value = slot.start.slice(11, 16);
  document.querySelectorAll('.appt-slot').forEach((b, i) => b.classList.toggle('active', i === index));
  setApptStatus('Slot selected. Press “Book appointment”.');
}

async function bookAppointment() {
  const date = ($('appt-date') && $('appt-date').value) || '';
  const time = ($('appt-time') && $('appt-time').value) || '';
  if (!date || !time) { alert('Choose a date and time first.'); return; }
  const duration = Math.max(15, parseInt(($('appt-duration') || {}).value, 10) || 60);
  const start = `${date}T${time}`;
  const startDate = new Date(start);
  if (!Number.isFinite(startDate.getTime())) { alert('That date/time is not valid.'); return; }
  const clientId = $('appt-client') ? $('appt-client').value : '';
  const ticketId = $('appt-ticket') ? $('appt-ticket').value : '';
  const techId = $('appt-tech') ? $('appt-tech').value : '';
  const client = clients.find(c => String(c.id) === String(clientId));
  const ticket = ticketsCache.find(t => String(t.id) === String(ticketId));
  let title = ($('appt-title') && $('appt-title').value.trim()) || '';
  if (!title) title = ticket ? ticket.title : (client ? `Service call — ${client.name}` : 'Service call');
  const res = await window.syco.addAppointment({
    title,
    client_id: clientId ? Number(clientId) : null,
    ticket_id: ticketId ? Number(ticketId) : null,
    tech_id: techId ? Number(techId) : null,
    start_at: start,
    end_at: localDateTimeValue(new Date(startDate.getTime() + duration * 60000)),
    location: ($('appt-location') && $('appt-location').value.trim()) || (client ? client.address || '' : ''),
    notes: ($('appt-notes') && $('appt-notes').value.trim()) || '',
    status: 'scheduled',
    write_to_calendar: !$('appt-write-cal') || $('appt-write-cal').checked
  });
  if (!res || res.ok === false) { alert((res && res.error) || 'Could not save the appointment.'); return; }
  if ($('appt-title')) $('appt-title').value = '';
  if ($('appt-notes')) $('appt-notes').value = '';
  if (res.calendarWarning) {
    setApptStatus('Booked in FieldKit, but the calendar write failed: ' + res.calendarWarning);
  } else if (res.calendar && res.calendar.ok && !res.calendar.skipped) {
    setApptStatus('Appointment booked and written to the calendar database. Restart Thunderbird / Betterbird to see it.');
  } else {
    setApptStatus('Appointment booked in FieldKit.');
  }
  await refreshAll();
  await loadAppointments();
}

function renderAppointments() {
  const el = $('appt-list');
  if (!el) return;
  const techFilter = $('appt-list-tech') ? $('appt-list-tech').value : '';
  const now = Date.now() - 86400000;
  const upcoming = appointmentsCache
    .filter(a => {
      const at = Date.parse(String(a.end_at || a.start_at || '').replace(' ', 'T'));
      return !Number.isFinite(at) || at >= now;
    })
    .filter(a => !techFilter || String(a.tech_id || '') === String(techFilter))
    .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
  if (!upcoming.length) {
    el.innerHTML = '<div class="muted">No upcoming appointments. Book one above and it will appear here.</div>';
    return;
  }
  let html = '';
  let lastDay = '';
  for (const a of upcoming) {
    const start = new Date(String(a.start_at).replace(' ', 'T'));
    const end = a.end_at ? new Date(String(a.end_at).replace(' ', 'T')) : null;
    const day = start.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    if (day !== lastDay) { html += `<div class="appt-day">${escapeHtml(day)}</div>`; lastDay = day; }
    const time = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) +
      (end ? ' – ' + end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
    const synced = !!a.calendar_event_id;
    html += `<div class="appt-item">
      <div class="when">${escapeHtml(time)}${a.tech_name ? ' · ' + escapeHtml(a.tech_name) : ''}</div>
      <div style="font-weight:600;margin-top:2px">${escapeHtml(a.title || 'Appointment')}</div>
      <div class="muted">${a.client_name ? escapeHtml(a.client_name) : ''}${a.ticket_id ? ' · ticket #' + a.ticket_id : ''}${a.location ? ' · ' + escapeHtml(a.location) : ''}${synced ? ' <span class="cal-chip">in calendar</span>' : ''}</div>
      ${a.notes ? `<div class="muted" style="margin-top:3px">${escapeHtml(a.notes)}</div>` : ''}
      <div class="row" style="margin-top:6px">
        ${a.ticket_id ? `<button class="btn small" onclick="viewTicket(${a.ticket_id})">Open ticket</button>` : ''}
        <button class="btn small" onclick="writeAppointmentToCalendar(${a.id})">${synced ? 'Re-sync calendar' : 'Write to calendar'}</button>
        <button class="btn small" onclick="openAppointmentInCalendar(${a.id})">Export .ics</button>
        <button class="btn small danger" onclick="deleteAppointment(${a.id})">Delete</button>
      </div>
    </div>`;
  }
  el.innerHTML = html;
}

async function writeAppointmentToCalendar(id) {
  const res = await window.syco.writeAppointmentToCalendar(id);
  if (!res || res.ok === false) {
    const message = (res && res.error) || 'Could not write to the calendar database.';
    if (confirm(message + '\n\nExport an .ics file instead?')) return openAppointmentInCalendar(id);
    return;
  }
  showToast(res.message || 'Appointment written to the calendar database.');
  await loadAppointments();
}

async function openAppointmentInCalendar(id) {
  const res = await window.syco.openAppointmentInCalendar(id);
  if (!res || res.ok === false) {
    alert('Could not open the calendar file: ' + ((res && res.error) || 'no calendar handler found'));
    return;
  }
  showToast('Opening the appointment in your calendar app. Confirm the import if prompted.');
}

async function deleteAppointment(id) {
  if (!confirm('Delete this appointment?')) return;
  const res = await window.syco.deleteAppointment(id);
  await refreshAll();
  await loadAppointments();
  if (res && res.calendarWarning) {
    alert('Appointment deleted from FieldKit, but the calendar copy could not be removed: ' + res.calendarWarning);
  }
}

function renderSettings() {
  if (!$('set-biz-name')) return;
  business = business || {};
  $('set-biz-name').value = business.name || '';
  $('set-biz-email').value = business.email || '';
  $('set-biz-phone').value = business.phone || '';
  $('set-biz-address').value = business.address || '';
  $('set-biz-website').value = business.website || '';
  $('set-biz-signature').value = business.email_signature || '';
  if ($('set-deletion-marker')) $('set-deletion-marker').value = business.deletion_response || '';
  if ($('set-stale-days')) $('set-stale-days').value = business.ticket_stale_days != null ? business.ticket_stale_days : 14;
  if ($('set-appt-duration')) $('set-appt-duration').value = business.appt_duration || 60;
  if ($('set-appt-buffer')) $('set-appt-buffer').value = business.appt_buffer != null ? business.appt_buffer : 15;
  if ($('set-appt-horizon')) $('set-appt-horizon').value = business.appt_horizon_days || 14;
  if ($('set-appt-start')) $('set-appt-start').value = business.appt_day_start || '09:00';
  if ($('set-appt-end')) $('set-appt-end').value = business.appt_day_end || '17:00';
  if ($('set-appt-source')) {
    const source = business.appt_calendar_source || '';
    if ([...$('set-appt-source').options].some(o => o.value === source)) $('set-appt-source').value = source;
  }
  if ($('set-appt-calendar')) fillCalendarSelect($('set-appt-calendar'), business.appt_calendar_id || '');
  const logoBox = $('set-logo-preview');
  logoBox.innerHTML = business.logo_base64
    ? `<img src="${business.logo_base64}" style="max-height:60px;max-width:200px">`
    : '<span class="muted">No logo set</span>';
  const qrBox = $('set-qr-preview');
  qrBox.innerHTML = business.venmo_qr_base64
    ? `<img src="${business.venmo_qr_base64}" style="height:80px;width:80px">`
    : '<span class="muted">No QR code set</span>';
}

function readImageFile(cb) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => cb(ev.target.result);
    reader.readAsDataURL(file);
  };
  input.click();
}

function pickLogo() {
  readImageFile(async (dataUrl) => {
    business.logo_base64 = dataUrl;
    await window.syco.saveBusiness(business);
    renderSettings();
    setStatus('Logo saved. Save vault to keep it.');
  });
}

function pickQr() {
  readImageFile(async (dataUrl) => {
    business.venmo_qr_base64 = dataUrl;
    await window.syco.saveBusiness(business);
    renderSettings();
    setStatus('QR code saved. Save vault to keep it.');
  });
}

async function removeLogo() {
  if (business.logo_base64 && !confirm('Remove logo?')) return;
  business.logo_base64 = '';
  await window.syco.saveBusiness(business);
  renderSettings();
}

async function removeQr() {
  if (business.venmo_qr_base64 && !confirm('Remove QR code?')) return;
  business.venmo_qr_base64 = '';
  await window.syco.saveBusiness(business);
  renderSettings();
}

async function saveSettings() {
  business = business || {};
  business.name = $('set-biz-name').value.trim();
  business.email = $('set-biz-email').value.trim();
  business.phone = $('set-biz-phone').value.trim();
  business.address = $('set-biz-address').value.trim();
  business.website = $('set-biz-website').value.trim();
  business.email_signature = $('set-biz-signature').value;
  if ($('set-deletion-marker')) business.deletion_response = $('set-deletion-marker').value.trim();
  if ($('set-stale-days')) business.ticket_stale_days = Math.max(0, parseInt($('set-stale-days').value, 10) || 0);
  if ($('set-appt-source')) business.appt_calendar_source = $('set-appt-source').value;
  if ($('set-appt-calendar')) business.appt_calendar_id = $('set-appt-calendar').value;
  if ($('set-appt-duration')) business.appt_duration = Math.max(15, parseInt($('set-appt-duration').value, 10) || 60);
  if ($('set-appt-buffer')) business.appt_buffer = Math.max(0, parseInt($('set-appt-buffer').value, 10) || 0);
  if ($('set-appt-horizon')) business.appt_horizon_days = Math.max(1, parseInt($('set-appt-horizon').value, 10) || 14);
  if ($('set-appt-start')) business.appt_day_start = $('set-appt-start').value || '09:00';
  if ($('set-appt-end')) business.appt_day_end = $('set-appt-end').value || '17:00';
  await window.syco.saveBusiness(business);
  renderTickets();
  if (currentSection === 'kanban') renderKanban();
  renderBrand();
  setStatus('Settings saved. Save vault to keep them.');
}

function setStatus(msg) {
  const el = $('set-status');
  if (!el) return;
  el.textContent = msg;
  setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 4000);
}

async function createInvoiceFromTime() {
  const ids = selectedTimeIds();
  if (!ids.length) return alert('Select one or more unbilled time entries first.');
  const selected = timeEntries.filter(t => ids.includes(t.id) && !t.invoice_id);
  if (!selected.length) return alert('Selected time is already invoiced.');

  const byClient = {};
  selected.forEach(t => {
    if (!t.client_id) return;
    if (!byClient[t.client_id]) byClient[t.client_id] = [];
    byClient[t.client_id].push(t.id);
  });
  const clientIds = Object.keys(byClient);
  if (!clientIds.length) return alert('Selected time has no client.');

  let lastInvoiceId = null;
  for (const cid of clientIds) {
    const res = await window.syco.addInvoice({ client_id: parseInt(cid) });
    if (!res || !res.id) continue;
    await window.syco.addTimeToInvoice(res.id, byClient[cid]);
    lastInvoiceId = res.id;
  }

  await refreshAll();
  if (lastInvoiceId) {
    show('invoices');
    await viewInvoice(lastInvoiceId);
  }
}

function showNewTech() {
  $('modal-content').innerHTML = `
    <h3>New Technician</h3>
    <div class="field"><label>Name</label><input id="ntch-name"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Email</label><input id="ntch-email"></div>
      <div class="field" style="flex:1"><label>Phone</label><input id="ntch-phone"></div>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createTech()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createTech() {
  await window.syco.addTech({ name: $('ntch-name').value.trim(), email: $('ntch-email').value.trim(), phone: $('ntch-phone').value.trim() });
  hideModal();
  await refreshAll();
}

async function editTech(id) {
  const t = techs.find(x => x.id === id);
  $('modal-content').innerHTML = `
    <h3>Edit Technician</h3>
    <div class="field"><label>Name</label><input id="etch-name" value="${escapeHtml(t.name)}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Email</label><input id="etch-email" value="${escapeHtml(t.email||'')}"></div>
      <div class="field" style="flex:1"><label>Phone</label><input id="etch-phone" value="${escapeHtml(t.phone||'')}"></div>
    </div>
    <label><input type="checkbox" id="etch-active" ${t.active?'checked':''}> Active</label>
    <div class="row" style="margin-top:8px">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveTech(${id})">Save</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveTech(id) {
  const d = {
    name: $('etch-name').value.trim(),
    email: $('etch-email').value.trim(),
    phone: $('etch-phone').value.trim(),
    active: $('etch-active').checked
  };
  await window.syco.updateTech(id, d);
  hideModal();
  await refreshAll();
}

async function delTech(id) {
  if (!confirm('Delete tech?')) return;
  await window.syco.deleteTech(id);
  await refreshAll();
}

function renderShipping() {
  const body = $('shipping-body');
  body.innerHTML = '';
  window.syco.listShips().then(ships => {
    shipmentsCache = ships;
    body.innerHTML = '';
    ships.forEach(s => {
      const tr = document.createElement('tr');
      const statusOpts = SHIP_STATUSES.map(st =>
        `<option value="${st}" ${(s.status || 'pending') === st ? 'selected' : ''}>${shipStatusLabel(st)}</option>`
      ).join('');
      const ticketCell = s.ticket_id
        ? `<span class="pill" style="cursor:pointer" onclick="viewTicket(${s.ticket_id})" title="Open ticket">#${s.ticket_id}</span> <span class="muted">${escapeHtml(s.ticket_title || '')}</span>`
        : '<span class="muted">—</span>';
      tr.innerHTML = `
        <td>${(s.shipped_at||'').slice(0,16)}</td>
        <td>${escapeHtml(s.item_name || (s.item_id ? '#'+s.item_id : '—'))}</td>
        <td>${escapeHtml(s.to_name)}<br><span class="muted">${escapeHtml(s.to_address||'')}</span></td>
        <td>${escapeHtml(s.tracking||'')}</td>
        <td><select class="ship-status" onchange="setShipStatus(${s.id}, this.value)">${statusOpts}</select>${s.status_notes ? `<div class="muted" style="font-size:11px;margin-top:2px">${escapeHtml(s.status_notes)}</div>` : ''}</td>
        <td>${ticketCell}</td>
        <td class="row">
          <button class="btn small" onclick="editShip(${s.id})">Edit</button>
          ${s.ticket_id ? `<button class="btn small" onclick="postShipUpdate(${s.id})">Post to Ticket</button>` : ''}
        </td>`;
      body.appendChild(tr);
    });
  });
}

function shipTicketOptions(selectedId) {
  return `<option value="">— no ticket —</option>` + ticketsCache.map(t =>
    `<option value="${t.id}" ${t.id == selectedId ? 'selected' : ''}>#${t.id} — ${escapeHtml(t.title)}</option>`
  ).join('');
}


function shipItemOptions(selectedId) {
  return `<option value="">— select item —</option>` + items.map(it =>
    `<option value="${it.id}" ${it.id == selectedId ? 'selected' : ''}>${escapeHtml(it.name)}</option>`
  ).join('');
}

function shipStatusOptions(selected) {
  return SHIP_STATUSES.map(st =>
    `<option value="${st}" ${(selected || 'pending') === st ? 'selected' : ''}>${shipStatusLabel(st)}</option>`
  ).join('');
}

function showNewShip() {
  $('modal-content').innerHTML = `
    <h3>Record Shipment</h3>
    <div class="field"><label>Item</label><select id="sh-item">${shipItemOptions()}</select></div>
    <div class="field"><label>Link to Ticket</label><select id="sh-ticket">${shipTicketOptions()}</select></div>
    <div class="field"><label>To Name / Company</label><input id="sh-name"></div>
    <div class="field"><label>Address</label><input id="sh-addr"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Tracking #</label><input id="sh-track"></div>
      <div class="field" style="flex:1"><label>Status</label><select id="sh-status">${shipStatusOptions('pending')}</select></div>
    </div>
    <div class="field"><label>Status Notes</label><textarea id="sh-status-notes" rows="2" placeholder="Notes about this status (included in posted ticket updates)"></textarea></div>
    <div class="field"><label>Notes</label><input id="sh-notes"></div>
    <div class="row" style="align-items:center;margin:8px 0">
      <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="sh-post"> Post this update to the linked ticket</label>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="sh-internal"> internal note</label>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createShip()">Record</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createShip() {
  const data = {
    item_id: $('sh-item').value ? parseInt($('sh-item').value) : null,
    ticket_id: $('sh-ticket').value ? parseInt($('sh-ticket').value) : null,
    to_name: $('sh-name').value.trim(),
    to_address: $('sh-addr').value.trim(),
    tracking: $('sh-track').value.trim(),
    notes: $('sh-notes').value.trim(),
    status_notes: $('sh-status-notes').value.trim(),
    status: $('sh-status').value,
    post_update: $('sh-post').checked === true,
    update_internal: $('sh-internal').checked === true
  };
  if (!data.item_id || !data.to_name) return;
  await window.syco.addShip(data);
  hideModal();
  await refreshAll();
  show('shipping');
}

function editShip(id) {
  const s = shipmentsCache.find(x => x.id === id);
  if (!s) return;
  $('modal-content').innerHTML = `
    <h3>Edit Shipment #${id}</h3>
    <div class="field"><label>Item</label><select id="esh-item">${shipItemOptions(s.item_id)}</select></div>
    <div class="field"><label>Link to Ticket</label><select id="esh-ticket">${shipTicketOptions(s.ticket_id)}</select></div>
    <div class="field"><label>To Name / Company</label><input id="esh-name" value="${escapeHtml(s.to_name||'')}"></div>
    <div class="field"><label>Address</label><input id="esh-addr" value="${escapeHtml(s.to_address||'')}"></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Shipped At</label><input id="esh-when" type="datetime-local" value="${escapeHtml((s.shipped_at||'').slice(0,16))}"></div>
      <div class="field" style="flex:1"><label>Status</label><select id="esh-status">${shipStatusOptions(s.status)}</select></div>
    </div>
    <div class="field"><label>Tracking #</label><input id="esh-track" value="${escapeHtml(s.tracking||'')}"></div>
    <div class="field"><label>Status Notes</label><textarea id="esh-status-notes" rows="2" placeholder="Notes about this status (included in posted ticket updates)">${escapeHtml(s.status_notes||'')}</textarea></div>
    <div class="field"><label>Notes</label><input id="esh-notes" value="${escapeHtml(s.notes||'')}"></div>
    <div class="row" style="align-items:center;margin:8px 0">
      <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="esh-post"> Post this update to the linked ticket</label>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="esh-internal"> internal note</label>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="saveShip(${id})">Save</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveShip(id) {
  const data = {
    item_id: $('esh-item').value ? parseInt($('esh-item').value) : null,
    ticket_id: $('esh-ticket').value ? parseInt($('esh-ticket').value) : null,
    to_name: $('esh-name').value.trim(),
    to_address: $('esh-addr').value.trim(),
    shipped_at: $('esh-when').value || null,
    tracking: $('esh-track').value.trim(),
    notes: $('esh-notes').value.trim(),
    status_notes: $('esh-status-notes').value.trim(),
    status: $('esh-status').value,
    post_update: $('esh-post').checked === true,
    update_internal: $('esh-internal').checked === true
  };
  if (!data.item_id || !data.to_name) return;
  await window.syco.updateShip(id, data);
  hideModal();
  await refreshAll();
  show('shipping');
}

async function setShipStatus(id, status) {
  const s = shipmentsCache.find(x => x.id === id);
  await window.syco.updateShipStatus(id, status);
  await refreshAll();
  show('shipping');
  if (s && s.ticket_id) {
    const post = confirm(`Status updated. Post an update to ticket #${s.ticket_id}?`);
    if (post) postShipUpdate(id);
  }
}

function postShipUpdate(id) {
  const s = shipmentsCache.find(x => x.id === id);
  if (!s) return;
  if (!s.ticket_id) { alert('Link this shipment to a ticket first.'); return; }
  const message = shipUpdateMessage(s);
  $('modal-content').innerHTML = `
    <h3>Post Shipping Update to Ticket #${s.ticket_id}</h3>
    <p class="muted" style="margin-top:0">${escapeHtml(s.ticket_title || '')}</p>
    <div class="field"><label>Update</label><textarea id="post-ship-msg" rows="7">${escapeHtml(message)}</textarea></div>
    <div class="row" style="align-items:center;margin:8px 0">
      <label style="display:flex;align-items:center;gap:6px;font-size:13px"><input type="checkbox" id="post-ship-internal" checked> internal note (don't show the customer)</label>
    </div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="doPostShipUpdate(${id}, false)">Post to Ticket</button>
      <button class="btn" onclick="doPostShipUpdate(${id}, true)">Post &amp; Email Customer</button>
    </div>`;
  $('modal').classList.add('active');
}

async function doPostShipUpdate(id, email) {
  const message = ($('post-ship-msg')?.value || '').trim();
  if (!message) return;
  const internal = email ? false : ($('post-ship-internal')?.checked === true);
  const res = await window.syco.postShipUpdate(id, { message, internal, author: activeTechName() });
  if (!res || res.ok === false) {
    alert('Could not post the update: ' + ((res && res.error) || 'unknown error'));
    return;
  }
  if (email) {
    const tk = await window.syco.getTicket(res.ticket_id);
    if (!tk.customer_email) {
      alert('The update was posted, but this ticket has no customer email.');
    } else {
      await window.syco.mailTicket(tk, message);
    }
  }
  hideModal();
  await refreshAll();
  show('shipping');
}

const COLUMNS = [
  {
    key: 'open', label: 'Open',
    subs: [
      { key: 'backlog', label: 'Backlog' },
      { key: 'todo', label: 'To Do' }
    ]
  },
  {
    key: 'in_progress', label: 'In Progress',
    subs: [
      { key: 'in_progress', label: 'Working' },
      { key: 'review', label: 'Review' }
    ]
  },
  { key: 'resolved', label: 'Resolved', subs: [] },
  {
    key: 'closed', label: 'Closed',
    subs: [
      { key: 'closed', label: 'Archived' },
      { key: 'done', label: 'Done' }
    ]
  }
];

// Every valid status/sub-status key -> its parent column key.
// Includes both plain sub-keys (e.g. 'todo') and prefixed aliases ('sub:todo').
const SUB_TO_PARENT = {};
const SUB_KEYS = new Set();
COLUMNS.forEach(c => {
  SUB_TO_PARENT[c.key] = c.key;
  (c.subs || []).forEach(s => {
    SUB_TO_PARENT[s.key] = c.key;
    SUB_TO_PARENT['sub:' + s.key] = c.key;
    SUB_KEYS.add(s.key);
  });
});

function parentColumn(key) {
  return SUB_TO_PARENT[key] || 'open';
}
function isSubStatus(key) {
  return !!(key && key.startsWith('sub:'));
}
// The bare sub-status key (e.g. 'review'), whether stored plain or 'sub:'-prefixed.
function subKey(key) {
  if (!key) return null;
  const bare = isSubStatus(key) ? key.slice(4) : key;
  return SUB_KEYS.has(bare) ? bare : null;
}
// What the dialog should preselect: the ticket's current sub-status, if any.
function currentSubKey(status) {
  return subKey(status);
}
function statusLabel(key) {
  const sk = subKey(key);
  for (const c of COLUMNS) {
    for (const s of (c.subs || [])) if (s.key === (sk || key)) return `${c.label} · ${s.label}`;
    if (c.key === parentColumn(key)) return c.label;
  }
  return key;
}

// A ticket is a sub-status when it carries a `sub:` prefixed status; cards keep plain column keys.
function cardColumn(card) {
  const key = card.column_key || 'open';
  return parentColumn(key);
}
function ticketColumn(t) {
  return parentColumn(t.status || 'open');
}

// The sub-status a ticket actually sits in: its explicit one, or the column's first.
function effectiveSub(t) {
  const col = COLUMNS.find(c => c.key === ticketColumn(t));
  const subs = (col && col.subs) || [];
  if (!subs.length) return null;
  const sk = subKey(t.status || 'open');
  return subs.some(s => s.key === sk) ? sk : subs[0].key;
}
function subLabelOf(parentKey, key) {
  const col = COLUMNS.find(c => c.key === parentKey);
  const s = (col && col.subs || []).find(x => x.key === key);
  return s ? s.label : (key || '');
}

let boardDragged = false;

function renderKanban() {
  const board = $('kanban-board');
  board.innerHTML = '';
  COLUMNS.forEach(col => {
    const tickets = ticketsCache.filter(t => ticketColumn(t) === col.key);
    const cards = kanbanCache.filter(c => cardColumn(c) === col.key);

    const colEl = document.createElement('div');
    colEl.className = 'kanban-col';
    colEl.innerHTML = `<h4>${col.label} <span class="muted" style="font-weight:400">(${tickets.length + cards.length})</span></h4>`;
    const listEl = document.createElement('div');
    listEl.className = 'kanban-cards';
    colEl.appendChild(listEl);

    // Group tickets under their sub-status; tickets without one land in the column's first group.
    const groups = (col.subs && col.subs.length ? col.subs : [{ key: col.key, label: '' }]);
    groups.forEach((grp, gi) => {
      const groupTickets = tickets.filter(t => {
        const eff = effectiveSub(t);
        return eff ? eff === grp.key : gi === 0;
      });
      if (grp.label && groupTickets.length) {
        const gh = document.createElement('div');
        gh.className = 'kanban-subhead';
        gh.textContent = `${grp.label} (${groupTickets.length})`;
        listEl.appendChild(gh);
      }
      groupTickets.forEach(t => listEl.appendChild(ticketCardEl(t)));
    });

    if (cards.length && col.subs && col.subs.length) {
      const gh = document.createElement('div');
      gh.className = 'kanban-subhead';
      gh.textContent = `Cards (${cards.length})`;
      listEl.appendChild(gh);
    }
    cards.forEach(card => listEl.appendChild(cardEl(card)));

    // drop zone
    colEl.ondragover = (e) => { e.preventDefault(); colEl.style.outline = '1px dashed #64748b'; };
    colEl.ondragleave = () => { colEl.style.outline = ''; };
    colEl.ondrop = async (e) => {
      e.preventDefault();
      colEl.style.outline = '';
      const raw = e.dataTransfer.getData('text/plain') || '';
      const [kind, idStr] = raw.split(':');
      const id = parseInt(idStr);
      if (!id) return;

      if (kind === 'ticket') {
        const tk = ticketsCache.find(x => x.id === id);
        if (!tk || ticketColumn(tk) === col.key) return;
        const target = (col.subs && col.subs.length) ? col.subs[0].key : col.key;
        await viewTicket(id, { moveTo: col.key, sub: target });
      } else if (kind === 'card') {
        const card = kanbanCache.find(c => c.id === id);
        if (!card || cardColumn(card) === col.key) return;
        const pos = kanbanCache.filter(c => cardColumn(c) === col.key && c.id !== id).length;
        await window.syco.moveKanban(id, col.key, pos);
        await refreshAll();
      }
    };
    board.appendChild(colEl);
  });
}

function ticketCardEl(t) {
  const el = document.createElement('div');
  el.className = 'kanban-card card-ticket';
  el.draggable = true;
  const sk = effectiveSub(t);
  const subLabel = sk ? subLabelOf(parentColumn(t.status), sk) : '';
  el.innerHTML = `
    <div style="font-weight:600">#${t.id} ${escapeHtml(t.title)}${staleBadge(t)}</div>
    <div class="muted">${escapeHtml(t.customer_name || 'no customer')}${t.priority ? ' • ' + escapeHtml(t.priority) : ''}</div>
    <div class="muted">${escapeHtml(t.tech_name || 'unassigned')}</div>
    ${subLabel ? `<div class="tag" style="margin-top:4px">${escapeHtml(subLabel)}</div>` : ''}
    <div style="margin-top:4px"><button class="btn small" onclick="event.stopImmediatePropagation();viewTicket(${t.id})">Open</button>
      ${ticketIsStale(t) ? `<button class="btn small danger" onclick="event.stopImmediatePropagation();deleteTicket(${t.id})">Delete stale</button>` : ''}</div>`;
  el.ondragstart = (e) => {
    boardDragged = true;
    el.classList.add('dragging');
    e.dataTransfer.setData('text/plain', 'ticket:' + t.id);
  };
  el.ondragend = () => { el.classList.remove('dragging'); setTimeout(() => { boardDragged = false; }, 0); };
  el.onclick = () => { if (!boardDragged) viewTicket(t.id); };
  return el;
}

function cardEl(card) {
  const el = document.createElement('div');
  el.className = 'kanban-card';
  el.draggable = true;
  el.innerHTML = `
    <div style="font-weight:600">${escapeHtml(card.title)}</div>
    <div class="muted">${escapeHtml(card.tech_name || '')} ${card.due_date ? '• ' + card.due_date : ''}</div>
    ${card.ticket_title ? `<div class="tag">ticket: ${escapeHtml(card.ticket_title)}</div>` : ''}
    <div style="margin-top:4px"><button class="btn small" onclick="event.stopImmediatePropagation();editKanban(${card.id})">Edit</button></div>`;
  el.ondragstart = (e) => {
    boardDragged = true;
    el.classList.add('dragging');
    e.dataTransfer.setData('text/plain', 'card:' + card.id);
  };
  el.ondragend = () => { el.classList.remove('dragging'); setTimeout(() => { boardDragged = false; }, 0); };
  el.onclick = () => { if (!boardDragged) editKanban(card.id); };
  return el;
}

async function editKanban(id) {
  const card = kanbanCache.find(c => c.id === id);
  const techOpts = techs.map(t => `<option value="${t.id}" ${t.id==card.assigned_to?'selected':''}>${escapeHtml(t.name)}</option>`).join('');
  const tkOpts = ticketsCache.map(t => `<option value="${t.id}" ${t.id==card.linked_ticket?'selected':''}>#${t.id} ${escapeHtml(t.title).slice(0,30)}</option>`).join('');
  $('modal-content').innerHTML = `
    <h3>Edit Card</h3>
    <div class="field"><label>Title</label><input id="kc-title" value="${escapeHtml(card.title)}"></div>
    <div class="field"><label>Description</label><textarea id="kc-desc" rows="2">${escapeHtml(card.description||'')}</textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Assignee</label><select id="kc-tech"><option value="">—</option>${techOpts}</select></div>
      <div class="field" style="flex:1"><label>Due</label><input id="kc-due" type="date" value="${card.due_date || ''}"></div>
    </div>
    <div class="field"><label>Link to Ticket</label><select id="kc-ticket"><option value="">none</option>${tkOpts}</select></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Close</button>
      <button class="btn primary" onclick="saveKanban(${id})">Save</button>
      <button class="btn danger" onclick="delKanban(${id})">Delete</button>
    </div>`;
  $('modal').classList.add('active');
}

async function saveKanban(id) {
  const data = {
    title: $('kc-title').value.trim(),
    description: $('kc-desc').value.trim(),
    assigned_to: $('kc-tech').value ? parseInt($('kc-tech').value) : null,
    due_date: $('kc-due').value || '',
    linked_ticket: $('kc-ticket').value ? parseInt($('kc-ticket').value) : null
  };
  await window.syco.updateKanban(id, data);
  hideModal();
  await refreshAll();
}

async function delKanban(id) {
  await window.syco.deleteKanban(id);
  hideModal();
  await refreshAll();
}

function showNewKanban() {
  const techOpts = techs.map(t => `<option value="${t.id}">${escapeHtml(t.name)}</option>`).join('');
  const tkOpts = ticketsCache.map(t => `<option value="${t.id}">#${t.id} ${escapeHtml(t.title).slice(0,30)}</option>`).join('');
  $('modal-content').innerHTML = `
    <h3>New Kanban Card</h3>
    <div class="field"><label>Title</label><input id="nk-title"></div>
    <div class="field"><label>Description</label><textarea id="nk-desc" rows="2"></textarea></div>
    <div class="row">
      <div class="field" style="flex:1"><label>Status</label><select id="nk-col">${COLUMNS.map(c=>`<option value="${c.key}">${c.label}</option>`).join('')}</select></div>
      <div class="field" style="flex:1"><label>Assignee</label><select id="nk-tech"><option value="">—</option>${techOpts}</select></div>
    </div>
    <div class="field"><label>Link to Ticket (optional)</label><select id="nk-ticket"><option value="">none</option>${tkOpts}</select></div>
    <div class="row">
      <button class="btn" onclick="hideModal()">Cancel</button>
      <button class="btn primary" onclick="createKanban()">Add</button>
    </div>`;
  $('modal').classList.add('active');
}

async function createKanban() {
  const data = {
    title: $('nk-title').value.trim(),
    description: $('nk-desc').value.trim(),
    column_key: $('nk-col').value,
    assigned_to: $('nk-tech').value ? parseInt($('nk-tech').value) : null,
    linked_ticket: $('nk-ticket').value ? parseInt($('nk-ticket').value) : null
  };
  if (!data.title) return;
  await window.syco.addKanban(data);
  hideModal();
  await refreshAll();
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str).replace(/[&<>"']/g, s => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[s]));
}

/* ==================== VAULT / ENCRYPTED .syco ==================== */

function showLock() {
  const lock = $('lockscreen');
  const appSide = $('app-sidebar');
  const appMain = $('app-main');
  if (lock) lock.style.display = 'flex';
  if (appSide) appSide.style.display = 'none';
  if (appMain) appMain.style.display = 'none';
}

function enterApp() {
  const lock = $('lockscreen');
  const appSide = $('app-sidebar');
  const appMain = $('app-main');
  if (lock) lock.style.display = 'none';
  if (appSide) appSide.style.display = '';
  if (appMain) appMain.style.display = '';
  if ($('vault-name')) $('vault-name').textContent = vaultName;
  const submitBtn = $('btn-lock-submit');
  if (submitBtn) submitBtn.textContent = 'Unlock';
  navSetup();
  setupTechDropdown();
  refreshAll().then(async () => {
    show('dashboard');
    await pullLatestRepliesOnStartup();
  });
}

function setupTechDropdown() {
  const dd = $('tech-dropdown');
  if (!dd) return;
  dd.onchange = () => {
    const id = parseInt(dd.value);
    if (!id) return;
    activeTechId = id;
    try { localStorage.setItem(ACTIVE_TECH_KEY, String(id)); } catch {}
  };
}

async function createNewVault() {
  // Switch to password form in create mode
  const startPane = $('lock-start');
  const passForm = $('lock-password');
  const nameField = $('create-name-field');
  const confirmField = $('lock-confirm-field');
  const errorP = $('lock-error');
  const vaultNameEl = $('lock-vault-name');

  if (startPane) startPane.classList.add('hidden');
  if (passForm) {
    passForm.classList.remove('hidden');
    passForm.dataset.mode = 'create';
  }
  if (nameField) nameField.style.display = '';
  if (confirmField) confirmField.style.display = '';
  if (errorP) errorP.style.display = 'none';
  if (vaultNameEl) vaultNameEl.textContent = 'Create new vault';
  const submitBtn = $('btn-lock-submit');
  if (submitBtn) submitBtn.textContent = 'Create Vault';

  // clear fields
  const nameI = $('input-vault-name'); if (nameI) nameI.value = 'My Business';
  const p1 = $('input-lock-pass'); if (p1) p1.value = '';
  const p2 = $('input-lock-pass2'); if (p2) p2.value = '';
  
  // Focus password
  setTimeout(() => {
    const passInput = $('input-lock-pass');
    if (passInput) passInput.focus();
  }, 100);
}

function promptUnlock(vaultObj, path) {
  // Store for submit
  pendingVault = { vault: vaultObj, path: path };

  // Switch to password form for unlock (no confirm)
  const startPane = $('lock-start');
  const passForm = $('lock-password');
  const nameField = $('create-name-field');
  const confirmField = $('lock-confirm-field');
  const errorP = $('lock-error');
  const vaultNameEl = $('lock-vault-name');

  if (startPane) startPane.classList.add('hidden');
  if (passForm) {
    passForm.classList.remove('hidden');
    passForm.dataset.mode = 'unlock';
  }
  if (nameField) nameField.style.display = 'none';
  if (confirmField) confirmField.style.display = 'none';
  if (errorP) errorP.style.display = 'none';
  if (vaultNameEl) vaultNameEl.textContent = 'Unlock ' + (vaultObj.header && vaultObj.header.name || path.split('/').pop());
  const submitBtn = $('btn-lock-submit');
  if (submitBtn) submitBtn.textContent = 'Unlock';

  const p1 = $('input-lock-pass'); if (p1) p1.value = '';

  setTimeout(() => {
    const passInput = $('input-lock-pass');
    if (passInput) passInput.focus();
  }, 100);
}

async function openVaultFile() {
  const last = getLastVaultPath();
  const picked = await window.syco.pickOpenVault(last || undefined);
  if (!picked) return;

  let vaultObj;
  try {
    const cryptoMod = (typeof SyCo !== 'undefined' && SyCo.crypto) ? SyCo.crypto : null;
    vaultObj = cryptoMod && cryptoMod.parse ? cryptoMod.parse(picked.content) : JSON.parse(picked.content);
  } catch (e) {
    alert('Invalid .syco file: ' + e.message);
    return;
  }

  promptUnlock(vaultObj, picked.path);
}

async function openLastVault() {
  const path = getLastVaultPath();
  if (!path) return;

  let content;
  try {
    content = await window.syco.readVaultFile(path);
  } catch (e) {
    setLastVaultPath(null);
    updateLastVaultButton();
    alert('Could not open last vault (file may have been moved or deleted).');
    return;
  }

  let vaultObj;
  try {
    const cryptoMod = (typeof SyCo !== 'undefined' && SyCo.crypto) ? SyCo.crypto : null;
    vaultObj = cryptoMod && cryptoMod.parse ? cryptoMod.parse(content) : JSON.parse(content);
  } catch (e) {
    alert('Invalid .syco file: ' + e.message);
    return;
  }

  promptUnlock(vaultObj, path);
}

function updateLastVaultButton() {
  const btn = $('btn-open-last');
  if (!btn) return;
  const path = getLastVaultPath();
  if (!path) {
    btn.style.display = 'none';
    btn.onclick = null;
    return;
  }
  btn.textContent = 'Open last vault: ' + path.split('/').pop();
  btn.style.display = '';
  btn.onclick = openLastVault;
}

async function saveVault(forceNew = false) {
  if (!vaultPassword) { alert('No vault open'); return; }

  const dump = await window.syco.dumpDb();
  dump.meta = dump.meta || {};
  dump.meta.name = vaultName;

  let vaultObj;
  try {
    const cryptoMod = (typeof SyCo !== 'undefined' && SyCo.crypto) ? SyCo.crypto : null;
    if (!cryptoMod) throw new Error('Crypto module not available');
    vaultObj = await cryptoMod.encryptVault(dump, vaultPassword);
  } catch (e) {
    alert('Encryption failed: ' + e.message);
    return;
  }

  const json = SyCo.crypto.serialize ? SyCo.crypto.serialize(vaultObj) : JSON.stringify(vaultObj, null, 2);

  if (!vaultPath || forceNew) {
    const newPath = await window.syco.pickSaveVault((vaultName || 'business') + '.syco');
    if (!newPath) return;
    vaultPath = newPath;
  }

  await window.syco.writeVaultFile(vaultPath, json);
  setLastVaultPath(vaultPath);
  updateLastVaultButton();
  alert('Saved to ' + vaultPath);
}

async function lockVault() {
  if (vaultPassword) {
    await saveVault(); // auto save on lock
  }
  vaultPassword = null;
  vaultPath = null;
  // clear memory-ish
  await window.syco.freshDb();
  location.reload(); // simplest way to reset to locked state
}

let notesServerInfo = null;
async function openFieldNotesSync() {
  const html = `
    <h3>FieldNotes Sync</h3>
    <p class="muted" style="font-size:12px">Plug the phone in with a USB cable and press <b>USB Sync</b> — that's it. (Or use local file / LAN below.)</p>
    <div style="margin:12px 0">
      <button class="btn primary" id="btn-notes-usb" onclick="doFieldNotesUsbSync()">USB Sync (cable)</button>
      <span id="notes-usb-status" class="muted" style="margin-left:8px;font-size:11px"></span>
    </div>
    <div style="margin:12px 0">
      <button class="btn" onclick="doFieldNotesQuickExport()">Quick Export (auto folder)</button>
      <button class="btn" onclick="doFieldNotesExport()">Export to chosen folder…</button>
      <button class="btn" onclick="doFieldNotesImport()">Import from Sync File</button>
    </div>
    <div style="margin:8px 0">
      <button class="btn" id="btn-notes-lan">${notesServerInfo ? 'Stop LAN Server' : 'Start LAN Sync Server'}</button>
      <span id="notes-lan-url" class="muted" style="margin-left:8px;font-size:11px">${notesServerInfo ? notesServerInfo.url : ''}</span>
    </div>
    <div style="margin-top:8px">
      <button class="btn" onclick="hideModal()">Close</button>
      <span class="muted" style="font-size:11px">Recommended: put the export file in a Syncthing/Resilio shared folder.</span>
    </div>
  `;
  showModal(html);
  const lanBtn = document.getElementById('btn-notes-lan');
  if (lanBtn) lanBtn.onclick = async () => {
    if (notesServerInfo) {
      await window.syco.fieldnotesStopServer();
      notesServerInfo = null;
      hideModal(); openFieldNotesSync();
    } else {
      const res = await window.syco.fieldnotesStartServer();
      if (res && res.url) {
        notesServerInfo = res;
        hideModal(); openFieldNotesSync();
      } else alert('Could not start server');
    }
  };
}

async function doFieldNotesUsbSync() {
  const btn = document.getElementById('btn-notes-usb');
  const status = document.getElementById('notes-usb-status');
  if (btn) { btn.disabled = true; btn.textContent = 'Syncing…'; }
  if (status) status.textContent = 'Talking to phone over USB…';
  try {
    const res = await window.syco.fieldnotesUsbSync();
    if (res && res.ok) {
      if (status) status.textContent = (res.messages || []).join(' · ');
      await refreshAll();
      alert('USB Sync complete.\n\n' + (res.messages || []).join('\n'));
    } else {
      if (status) status.textContent = '';
      alert('USB Sync failed:\n\n' + ((res && res.error) || 'Unknown error'));
    }
  } catch (e) {
    if (status) status.textContent = '';
    alert('USB Sync failed:\n\n' + (e.message || e));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'USB Sync (cable)'; }
  }
}

async function doFieldNotesQuickExport() {
  const res = await window.syco.fieldnotesQuickExport();
  if (res && res.ok) {
    alert('Quick-exported to ' + res.path + '\n\n(If this is your Syncthing folder it will sync automatically.)');
  } else {
    alert('Quick export failed - try choosing folder manually');
  }
}

async function doFieldNotesExport() {
  const dir = await window.syco.fieldnotesPickSyncDir();
  if (!dir) return;
  const res = await window.syco.fieldnotesExportToFile(dir);
  if (res && res.ok) {
    alert('Exported to ' + res.path + '\n\nShare this folder with Syncthing (or copy the json) for the phone app.');
  } else {
    alert('Export failed');
  }
}

async function doFieldNotesImport() {
  // Use file input via temp
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = async () => {
    const f = inp.files[0];
    if (!f) return;
    const text = await f.text();
    let data;
    try { data = JSON.parse(text); } catch { alert('Invalid JSON'); return; }
    const ok = await window.syco.fieldnotesImportData(data);
    if (ok && ok.ok) {
      const emailLine = ok.customerUpdates
        ? `\nCustomer emails: ${ok.emailsSent || 0} sent` +
          `${ok.emailsSkipped ? `, ${ok.emailsSkipped} skipped (no customer email)` : ''}` +
          `${ok.emailsFailed ? `, ${ok.emailsFailed} failed` : ''}` +
          ` for ${ok.customerUpdates} synced update${ok.customerUpdates === 1 ? '' : 's'}` +
          (ok.emailErrors && ok.emailErrors.length ? `\n${ok.emailErrors.slice(0, 3).join('\n')}` : '')
        : '';
      alert('Imported notes/time from FieldNotes. Refreshing data...' + emailLine);
      await refreshAll();
      hideModal();
    } else alert('Import did not complete');
  };
  inp.click();
}

/* wire lock screen */
function wireLockScreen() {
  const btnNew = $('btn-new-vault');
  const btnOpen = $('btn-open-vault');
  const form = $('lock-password');
  const back = $('btn-lock-back');

  if (btnNew) btnNew.onclick = createNewVault;
  if (btnOpen) btnOpen.onclick = openVaultFile;
  updateLastVaultButton();

  if (back) back.onclick = () => {
    const passForm = $('lock-password');
    const startPane = $('lock-start');
    const nameField = $('create-name-field');
    const confirmField = $('lock-confirm-field');
    const errorP = $('lock-error');

    if (passForm) passForm.classList.add('hidden');
    if (startPane) startPane.classList.remove('hidden');
    if (nameField) nameField.style.display = 'none';
    if (confirmField) confirmField.style.display = 'none';
    if (errorP) errorP.style.display = 'none';
    if (passForm) passForm.dataset.mode = '';
    pendingVault = null;
  };

  if (form) {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const mode = form.dataset.mode;
      const errorP = $('lock-error');
      if (errorP) errorP.style.display = 'none';

      if (mode === 'create') {
        const nameInput = $('input-vault-name');
        const pass = $('input-lock-pass').value;
        const pass2 = $('input-lock-pass2').value;

        if (!nameInput || !nameInput.value.trim()) {
          if (errorP) { errorP.textContent = 'Vault name is required.'; errorP.style.display = ''; }
          return;
        }
        if (!pass || pass.length < 6) {
          if (errorP) { errorP.textContent = 'Password must be at least 6 characters.'; errorP.style.display = ''; }
          return;
        }
        if (pass !== pass2) {
          if (errorP) { errorP.textContent = 'Passwords do not match.'; errorP.style.display = ''; }
          return;
        }

        vaultName = nameInput.value.trim();
        vaultPassword = pass;
        vaultPath = null;

        try {
          await window.syco.freshDb();
          await window.syco.addTech({ name: 'Admin', email: '', phone: '' });
          await saveVault(true);
          enterApp();
        } catch (err) {
          if (errorP) { errorP.textContent = 'Failed to create vault: ' + err.message; errorP.style.display = ''; }
        }
      } else if (mode === 'unlock') {
        const pass = $('input-lock-pass').value;
        if (!pass) {
          if (errorP) { errorP.textContent = 'Password is required.'; errorP.style.display = ''; }
          return;
        }
        if (!pendingVault) {
          if (errorP) { errorP.textContent = 'No vault selected.'; errorP.style.display = ''; }
          return;
        }

        try {
          const cryptoMod = (typeof SyCo !== 'undefined' && SyCo.crypto) ? SyCo.crypto : null;
          const data = await (cryptoMod ? cryptoMod.decryptVault(pendingVault.vault, pass) : Promise.reject(new Error('Crypto not loaded')));
          vaultPassword = pass;
          vaultPath = pendingVault.path;
          vaultName = (pendingVault.vault.header && pendingVault.vault.header.name) || 'FieldKit';
          setLastVaultPath(pendingVault.path);

          await window.syco.freshDb();
          await window.syco.importDb(data);

          // clear
          pendingVault = null;
          enterApp();
        } catch (err) {
          if (errorP) { 
            errorP.textContent = (err.code === 'BAD_PASSWORD' ? 'Wrong password' : err.message); 
            errorP.style.display = ''; 
          }
        }
      } else {
        alert('Use the main buttons to create or open.');
      }
    };
  }
}

async function init() {
  wireLockScreen();
  showLock();

  // keyboard hint
  document.addEventListener('keydown', e => {
    if (e.key === '/' && document.activeElement.tagName === 'BODY') {
      e.preventDefault();
      const t = $('tickets');
      if (t) show('tickets');
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saveVault();
    }
  });

  window.syco?.onGroveNotesSent?.(async (info) => {
    await refreshAll();
    showToast(`Grove Field notes added to ticket #${info.ticketId}.`);
  });
}

init();