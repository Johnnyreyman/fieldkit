const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('syco', {
  // tech
  listTech: () => ipcRenderer.invoke('tech:list'),
  addTech: (d) => ipcRenderer.invoke('tech:add', d),
  updateTech: (id, d) => ipcRenderer.invoke('tech:update', id, d),
  deleteTech: (id) => ipcRenderer.invoke('tech:delete', id),

  // items
  listItems: () => ipcRenderer.invoke('item:list'),
  addItem: (d) => ipcRenderer.invoke('item:add', d),
  updateItem: (id, d) => ipcRenderer.invoke('item:update', id, d),
  deleteItem: (id) => ipcRenderer.invoke('item:delete', id),

  // shipments
  listShips: () => ipcRenderer.invoke('ship:list'),
  addShip: (d) => ipcRenderer.invoke('ship:add', d),
  updateShip: (id, d) => ipcRenderer.invoke('ship:update', id, d),
  updateShipStatus: (id, s, opts) => ipcRenderer.invoke('ship:updateStatus', id, s, opts),
  postShipUpdate: (id, opts) => ipcRenderer.invoke('ship:postUpdate', id, opts),

  // tickets
  listTickets: () => ipcRenderer.invoke('ticket:list'),
  getTicket: (id) => ipcRenderer.invoke('ticket:get', id),
  addTicket: (d) => ipcRenderer.invoke('ticket:add', d),
  updateTicket: (id, d) => ipcRenderer.invoke('ticket:update', id, d),
  addTicketThread: (tid, author, msg, internal) => ipcRenderer.invoke('ticket:addThread', tid, author, msg, internal),
  deleteTicket: (id) => ipcRenderer.invoke('ticket:delete', id),
  printTicketNotes: (id) => ipcRenderer.invoke('ticket:printNotes', id),

  // kanban
  listKanban: () => ipcRenderer.invoke('kanban:list'),
  addKanban: (d) => ipcRenderer.invoke('kanban:add', d),
  moveKanban: (id, col, pos) => ipcRenderer.invoke('kanban:move', id, col, pos),
  updateKanban: (id, d) => ipcRenderer.invoke('kanban:update', id, d),
  deleteKanban: (id) => ipcRenderer.invoke('kanban:delete', id),

  // clients / invoices
  listClients: () => ipcRenderer.invoke('client:list'),
  addClient: (d) => ipcRenderer.invoke('client:add', d),
  updateClient: (id, d) => ipcRenderer.invoke('client:update', id, d),
  deleteClient: (id) => ipcRenderer.invoke('client:delete', id),
  listInvoices: () => ipcRenderer.invoke('invoice:list'),
  getInvoice: (id) => ipcRenderer.invoke('invoice:get', id),
  addInvoice: (d) => ipcRenderer.invoke('invoice:add', d),
  updateInvoiceStatus: (id, s) => ipcRenderer.invoke('invoice:updateStatus', id, s),
  updateInvoiceDetails: (id, d) => ipcRenderer.invoke('invoice:updateDetails', id, d),
  addInvoiceLine: (invId, line) => ipcRenderer.invoke('invoice:addLine', invId, line),
  deleteInvoiceLine: (lid) => ipcRenderer.invoke('invoice:deleteLine', lid),
  deleteInvoice: (id) => ipcRenderer.invoke('invoice:delete', id),
  linkInvoiceTicket: (id, ticketId) => ipcRenderer.invoke('invoice:linkTicket', id, ticketId),
  addTimeToInvoice: (invId, timeIds) => ipcRenderer.invoke('invoice:addTime', invId, timeIds),
  emailInvoice: (id) => ipcRenderer.invoke('invoice:email', id),

  // products/services
  listProducts: () => ipcRenderer.invoke('product:list'),
  searchProducts: (q) => ipcRenderer.invoke('product:search', q),
  addProduct: (d) => ipcRenderer.invoke('product:add', d),
  updateProduct: (id, d) => ipcRenderer.invoke('product:update', id, d),
  deleteProduct: (id) => ipcRenderer.invoke('product:delete', id),

  // discounts
  listDiscounts: () => ipcRenderer.invoke('discount:list'),
  addDiscount: (d) => ipcRenderer.invoke('discount:add', d),
  updateDiscount: (id, d) => ipcRenderer.invoke('discount:update', id, d),
  deleteDiscount: (id) => ipcRenderer.invoke('discount:delete', id),

  // business
  getBusiness: () => ipcRenderer.invoke('business:get'),
  saveBusiness: (d) => ipcRenderer.invoke('business:save', d),

  // time tracking
  listTime: () => ipcRenderer.invoke('time:list'),
  addTime: (d) => ipcRenderer.invoke('time:add', d),
  setTimeRate: (ids, rate) => ipcRenderer.invoke('time:setRate', ids, rate),
  deleteTime: (id) => ipcRenderer.invoke('time:delete', id),

  // calendars / appointments
  listCalendars: () => ipcRenderer.invoke('calendar:list'),
  listCalendarEvents: (opts) => ipcRenderer.invoke('calendar:events', opts),
  listAppointments: () => ipcRenderer.invoke('appointments:list'),
  addAppointment: (d) => ipcRenderer.invoke('appointments:add', d),
  updateAppointment: (id, d) => ipcRenderer.invoke('appointments:update', id, d),
  deleteAppointment: (id) => ipcRenderer.invoke('appointments:delete', id),
  appointmentSlots: (opts) => ipcRenderer.invoke('appointments:slots', opts),
  suggestAppointments: (opts) => ipcRenderer.invoke('appointments:suggest', opts),
  writeAppointmentToCalendar: (id) => ipcRenderer.invoke('appointments:writeToCalendar', id),
  openAppointmentInCalendar: (id) => ipcRenderer.invoke('appointments:openInCalendar', id),

  // utils
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  mailTicket: (ticket, msg) => ipcRenderer.invoke('mail:openForTicket', ticket, msg),
  importLatestMail: (ticketId) => ipcRenderer.invoke('mail:importLatestForTicket', ticketId),
  importAllLatestMail: () => ipcRenderer.invoke('mail:importLatestForAllTickets'),
  importOnlineInquiries: () => ipcRenderer.invoke('mail:importOnlineInquiries'),
  textTicket: (phone, msg) => ipcRenderer.invoke('text:openForTicket', phone, msg),
  mailClient: (client, msg) => ipcRenderer.invoke('mail:openForClient', client, msg),
  callClient: (phone) => ipcRenderer.invoke('call:openForClient', phone),

  // vault
  pickOpenVault: (defaultPath) => ipcRenderer.invoke('vault:pickOpen', defaultPath),
  printInvoice: (id, opts) => ipcRenderer.invoke('invoice:print', id, opts),
  pickSaveVault: (name) => ipcRenderer.invoke('vault:pickSave', name),
  writeVaultFile: (path, text) => ipcRenderer.invoke('vault:writeFile', path, text),
  readVaultFile: (path) => ipcRenderer.invoke('vault:readFile', path),
  dumpDb: () => ipcRenderer.invoke('db:dump'),
  importDb: (data) => ipcRenderer.invoke('db:import', data),
  freshDb: () => ipcRenderer.invoke('db:fresh'),

  // FieldNotes sync
  fieldnotesGetData: () => ipcRenderer.invoke('fieldnotes:getData'),
  fieldnotesPickSyncDir: () => ipcRenderer.invoke('fieldnotes:pickSyncDir'),
  fieldnotesExportToFile: (dir) => ipcRenderer.invoke('fieldnotes:exportToFile', dir),
  fieldnotesQuickExport: () => ipcRenderer.invoke('fieldnotes:quickExport'),
  fieldnotesImportData: (d) => ipcRenderer.invoke('fieldnotes:importData', d),
  fieldnotesStartServer: () => ipcRenderer.invoke('fieldnotes:startServer'),
  fieldnotesStopServer: () => ipcRenderer.invoke('fieldnotes:stopServer'),
  fieldnotesUsbSync: () => ipcRenderer.invoke('fieldnotes:usbSync'),

  // Grove Field walks
  openGroveField: (ticketId) => ipcRenderer.invoke('grove:openTicket', ticketId),
  onGroveNotesSent: (cb) => ipcRenderer.on('grove:notesSent', (_event, info) => cb(info)),
});