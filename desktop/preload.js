"use strict";

const { contextBridge, ipcRenderer } = require("electron");

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld("api", {
  bootstrap: () => invoke("app:bootstrap"),
  saveSettings: (patch) => invoke("settings:save", patch),

  importLeads: (replace) => invoke("leads:import", { replace }),
  addLead: (fields) => invoke("leads:add", fields),
  removeLead: (email) => invoke("leads:remove", email),
  clearLeads: () => invoke("leads:clear"),
  resetProgress: () => invoke("leads:reset"),
  exportLeads: () => invoke("leads:export"),

  suppress: (value) => invoke("suppress:add", value),
  unsuppress: (value) => invoke("suppress:remove", value),

  preview: (email) => invoke("mail:preview", email),
  sendTest: (to) => invoke("mail:test", to),
  verify: () => invoke("mail:verify"),

  start: () => invoke("campaign:start"),
  stop: () => invoke("campaign:stop"),
  status: () => invoke("campaign:status"),

  openExternal: (url) => invoke("shell:open", url),

  on: (channel, handler) => {
    const allowed = ["log", "state", "leads"];
    if (!allowed.includes(channel)) return;
    ipcRenderer.on(channel, (_e, payload) => handler(payload));
  },
});
