const { contextBridge, ipcRenderer } = require('electron');

function linkedTicket() {
  try {
    const raw = new URLSearchParams(window.location.search).get('ticket');
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

const ticket = linkedTicket();

contextBridge.exposeInMainWorld('groveHost', {
  context: ticket ? { ticket } : undefined,
  submitNotes: (payload) => ipcRenderer.invoke('grove:submitNotes', payload),
  close: () => ipcRenderer.invoke('grove:close')
});
