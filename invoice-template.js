function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function money(n) {
  const v = Number(n) || 0;
  const s = '$' + Math.abs(v).toFixed(2);
  return v < 0 ? '-' + s : s;
}

function fmtDate(iso) {
  if (!iso) return '';
  const p = String(iso).split('-');
  if (p.length !== 3) return iso;
  return `${p[1]}/${p[2]}/${p[0]}`;
}

function fmtDateTime(s) {
  if (!s) return '';
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}:\d{2})/);
  if (m) return `${m[2]}/${m[3]}/${m[1]} ${m[4]}`;
  return String(s);
}

function threadListHtml(threads, opts) {
  opts = opts || {};
  const list = (threads || []).filter(th => (opts.includeInternal || !th.is_internal) && (th.message || '').trim());
  if (!list.length) return '<div class="empty">No notes on this ticket</div>';
  return `<div class="thread-list">${list.map(th => `
    <div class="thread">
      <div class="thread-meta"><b>${esc(th.author || 'Tech')}</b> · ${esc(fmtDateTime(th.created_at))}${th.is_internal ? ' · <span class="thread-internal">internal</span>' : ''}</div>
      <div class="thread-msg">${esc(th.message)}</div>
    </div>`).join('')}</div>`;
}

function ticketHeadHtml(ticket, biz, kicker) {
  return `<div class="t-head">
    <div>
      <div class="t-kicker">${esc(kicker)}</div>
      <h2 class="t-title">Ticket #${esc(ticket.id)} — ${esc(ticket.title || '')}</h2>
    </div>
    <div class="t-right">${biz && biz.name ? `<div class="biz-name">${esc(biz.name)}</div>` : ''}</div>
  </div>
  <div class="t-meta">
    ${ticket.customer_name ? `<div><span class="lbl">Customer</span>${esc(ticket.customer_name)}</div>` : ''}
    ${ticket.status ? `<div><span class="lbl">Status</span>${esc(ticket.status)}</div>` : ''}
    ${ticket.priority ? `<div><span class="lbl">Priority</span>${esc(ticket.priority)}</div>` : ''}
    ${ticket.created_at ? `<div><span class="lbl">Created</span>${esc(fmtDateTime(ticket.created_at))}</div>` : ''}
  </div>
  ${ticket.description ? `<div class="t-desc">${esc(ticket.description)}</div>` : ''}`;
}

function buildTicketNotesHtml(ticket, biz) {
  biz = biz || {};
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc('Ticket #' + ticket.id + ' notes')}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 10.5pt;
    color: #111;
    line-height: 1.45;
  }
  .t-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  .t-kicker { font-size: 9pt; font-weight: 600; letter-spacing: 0.8px; text-transform: uppercase; color: #555; }
  .t-title { font-size: 17pt; font-weight: 700; margin: 2px 0 0; letter-spacing: -0.3px; }
  .t-right { text-align: right; }
  .biz-name { font-size: 13pt; font-weight: 700; }
  .t-meta { display: flex; flex-wrap: wrap; gap: 18px; margin: 18px 0 14px; border-top: 1px solid #222; border-bottom: 1px solid #222; padding: 9px 0; }
  .t-meta .lbl { color: #333; margin-right: 6px; }
  .t-desc { white-space: pre-wrap; margin-bottom: 16px; color: #222; }
  .t-notes-title { font-size: 11pt; font-weight: 700; margin: 0 0 8px; }
  .thread { margin-bottom: 10px; padding-bottom: 9px; border-bottom: 1px dashed #ccc; }
  .thread:last-child { border-bottom: 0; }
  .thread-meta { font-size: 9pt; color: #444; margin-bottom: 3px; }
  .thread-internal { background: #eee; padding: 0 4px; border-radius: 3px; }
  .thread-msg { white-space: pre-wrap; color: #111; }
  .empty { color: #999; }
</style>
</head>
<body>
  ${ticketHeadHtml(ticket, biz, 'Ticket notes')}
  <div class="t-notes-title">Notes</div>
  ${threadListHtml(ticket.threads, { includeInternal: true })}
</body>
</html>`;
}

function buildInvoiceHtml(inv, biz, opts) {
  biz = biz || {};
  opts = opts || {};
  const lines = inv.lines || [];

  let subtotal = 0;
  let discountTotal = 0;
  const rows = lines.map((l, i) => {
    const qty = Number(l.quantity) || 0;
    const price = Number(l.unit_price) || 0;
    const gross = qty * price;
    let disc = 0;
    let discText = '';
    if (l.discount_type === 'fixed') {
      disc = Math.min(gross, Math.max(0, Number(l.discount_value) || 0));
      discText = disc ? money(disc) : '';
    } else {
      const pct = Math.min(100, Math.max(0, Number(l.discount) || 0));
      disc = gross * pct / 100;
      discText = pct ? pct + '%' : '';
    }
    if (disc && l.discount_name) discText = `${esc(l.discount_name)}<br>${discText}`;
    const net = gross - disc;
    subtotal += gross;
    discountTotal += disc;
    return `<tr>
      <td class="n">${i + 1}</td>
      <td class="desc">${esc(l.description)}</td>
      <td class="n">${qty}</td>
      <td class="n">${money(price)}</td>
      <td class="n">${discText}</td>
      <td class="n">${money(net)}</td>
    </tr>`;
  }).join('');

  const total = subtotal - discountTotal;
  const subtotalRow = `<tr><td>Subtotal</td><td class="n">${money(subtotal)}</td></tr>`;
  const discountRow = discountTotal > 0
    ? `<tr><td>Discount</td><td class="n">-${money(discountTotal)}</td></tr>`
    : '';
  const totalRow = `<tr class="grand"><td>Total</td><td class="n">${money(total)}</td></tr>`;

  const logoHtml = biz.logo_base64
    ? `<img class="logo" src="${biz.logo_base64}" alt="logo">`
    : '';
  const qrHtml = biz.venmo_qr_base64
    ? `<div class="qr"><img src="${biz.venmo_qr_base64}" alt="payment QR"><div class="qr-cap">Scan to pay</div></div>`
    : '';

  const bizLines = [
    biz.name ? `<div class="biz-name">${esc(biz.name)}</div>` : '',
    biz.address ? `<div>${esc(biz.address).replace(/\n/g, '<br>')}</div>` : '',
    biz.email ? `<div>${esc(biz.email)}</div>` : '',
    biz.phone ? `<div>${esc(biz.phone)}</div>` : '',
    biz.website ? `<div>${esc(biz.website)}</div>` : ''
  ].join('');

  const clientLines = [
    inv.client_name ? `<div class="client-name">${esc(inv.client_name)}</div>` : '',
    inv.client_email ? `<div>${esc(inv.client_email)}</div>` : '',
    inv.client_address ? `<div>${esc(inv.client_address)}</div>` : ''
  ].join('');

  const notesHtml = inv.notes
    ? `<div class="notes">${esc(inv.notes)}</div>`
    : '';

  const ticketPageHtml = opts.ticket
    ? `<div class="page2">
        ${ticketHeadHtml(opts.ticket, biz, `Invoice ${inv.number || ''} · ticket notes`)}
        <div class="t-notes-title">Notes</div>
        ${threadListHtml(opts.ticket.threads, { includeInternal: false })}
      </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(inv.number || 'Invoice')}</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, sans-serif;
    font-size: 10.5pt;
    color: #111;
    line-height: 1.45;
  }
  .head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  .inv-no { font-size: 20pt; font-weight: 700; margin: 0 0 26px; letter-spacing: -0.3px; }
  .left { flex: 1; }
  .right { text-align: right; max-width: 55%; }
  .logo { max-height: 64px; max-width: 240px; margin-bottom: 8px; }
  .biz-name { font-size: 13pt; font-weight: 700; margin-bottom: 2px; }
  .client-name { font-size: 11.5pt; font-weight: 600; margin-bottom: 2px; }
  .dates { margin: 26px 0 22px; }
  .dates .d { display: flex; gap: 18px; margin-bottom: 4px; }
  .dates .d .lbl { width: 84px; color: #333; }
  table.items { width: 100%; border-collapse: collapse; }
  table.items th {
    text-align: left;
    font-size: 9pt;
    font-weight: 600;
    color: #333;
    padding: 7px 6px;
    border-top: 1px solid #222;
    border-bottom: 1px solid #222;
  }
  table.items td {
    padding: 8px 6px;
    border-bottom: 1px solid #ddd;
    vertical-align: top;
    font-size: 10pt;
  }
  th.n, td.n { text-align: right; width: 62px; white-space: nowrap; }
  td.n { font-variant-numeric: tabular-nums; }
  th.n:first-child, td.n:first-child { text-align: center; width: 26px; }
  .bottom { display: flex; justify-content: space-between; gap: 24px; margin-top: 22px; }
  .notes { flex: 1; max-width: 58%; white-space: pre-wrap; color: #222; }
  .totals-wrap { width: 280px; text-align: right; }
  table.totals { width: 100%; border-collapse: collapse; }
  table.totals td { padding: 5px 0; font-size: 10.5pt; }
  table.totals td:first-child { text-align: left; color: #333; }
  table.totals tr.grand td {
    font-weight: 700;
    font-size: 12pt;
    border-top: 1px solid #222;
    padding-top: 8px;
  }
  .qr { margin-top: 16px; display: inline-block; text-align: center; }
  .qr img { width: 84px; height: 84px; display: block; }
  .qr-cap { font-size: 8pt; color: #555; margin-top: 3px; }
  .empty { color: #999; padding: 16px 6px; }
  .page2 { page-break-before: always; break-before: page; padding-top: 6px; }
  .t-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  .t-kicker { font-size: 9pt; font-weight: 600; letter-spacing: 0.8px; text-transform: uppercase; color: #555; }
  .t-title { font-size: 17pt; font-weight: 700; margin: 2px 0 0; letter-spacing: -0.3px; }
  .t-right { text-align: right; }
  .t-meta { display: flex; flex-wrap: wrap; gap: 18px; margin: 18px 0 14px; border-top: 1px solid #222; border-bottom: 1px solid #222; padding: 9px 0; }
  .t-meta .lbl { color: #333; margin-right: 6px; }
  .t-desc { white-space: pre-wrap; margin-bottom: 16px; color: #222; }
  .t-notes-title { font-size: 11pt; font-weight: 700; margin: 0 0 8px; }
  .thread { margin-bottom: 10px; padding-bottom: 9px; border-bottom: 1px dashed #ccc; }
  .thread:last-child { border-bottom: 0; }
  .thread-meta { font-size: 9pt; color: #444; margin-bottom: 3px; }
  .thread-internal { background: #eee; padding: 0 4px; border-radius: 3px; }
  .thread-msg { white-space: pre-wrap; color: #111; }
</style>
</head>
<body>
  <div class="head">
    <div class="left">
      <h1 class="inv-no">Invoice ${esc(inv.number || '')}</h1>
      <div>${clientLines || '<span class="empty">No client</span>'}</div>
    </div>
    <div class="right">
      ${logoHtml}
      <div>${bizLines || '<span class="empty">No business details set</span>'}</div>
    </div>
  </div>

  <div class="dates">
    <div class="d"><span class="lbl">Date</span><span>${fmtDate(inv.issue_date)}</span></div>
    <div class="d"><span class="lbl">Due date</span><span>${fmtDate(inv.due_date)}</span></div>
  </div>

  <table class="items">
    <thead>
      <tr>
        <th class="n">#</th>
        <th>Description</th>
        <th class="n">Qty.</th>
        <th class="n">Price</th>
        <th class="n">Disc %</th>
        <th class="n">Total</th>
      </tr>
    </thead>
    <tbody>
      ${rows || '<tr><td colspan="6" class="empty">No line items</td></tr>'}
    </tbody>
  </table>

  <div class="bottom">
    <div class="notes">${notesHtml}</div>
    <div class="totals-wrap">
      <table class="totals">
        ${subtotalRow}
        ${discountRow}
        ${totalRow}
      </table>
      ${qrHtml}
    </div>
  </div>
${ticketPageHtml}
</body>
</html>`;
}

module.exports = { buildInvoiceHtml, buildTicketNotesHtml, esc, money, fmtDate };
