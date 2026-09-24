"use strict";

const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const fs = require("fs");
const path = require("path");

const { Store } = require("./src/store");
const { extractLeads, leadsFromInput, mailable } = require("./src/leads");
const { Campaign } = require("./src/campaign");
const mailer = require("./src/mailer");
const { renderFor } = require("./src/personalize");

let win = null;
let store = null;
let campaign = null;

function emit(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 980,
    minHeight: 640,
    backgroundColor: "#0e1116",
    title: "Cosci Outreach",
    show: process.env.COSCI_TEST !== "1", // the UI suite drives a hidden window
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  store = new Store(app.getPath("userData"));
  campaign = new Campaign(store, emit);
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (campaign && campaign.running) campaign.stop("App closed — batch stopped.");
  if (process.platform !== "darwin") app.quit();
});

/* ---------------------------------------------------------------- IPC ---- */

ipcMain.handle("app:bootstrap", () => ({
  settings: store.settings,
  leads: store.state.leads,
  suppressed: store.state.suppressed,
  log: store.state.log.slice(-200),
  sourceFile: store.state.sourceFile,
  status: campaign.snapshot(),
}));

ipcMain.handle("settings:save", (_e, patch) => store.updateSettings(patch));

ipcMain.handle("leads:import", async (_e, { replace }) => {
  const res = await dialog.showOpenDialog(win, {
    title: "Choose the builder leads file",
    properties: ["openFile"],
    filters: [
      { name: "Leads", extensions: ["pdf", "csv", "txt"] },
      { name: "All files", extensions: ["*"] },
    ],
  });
  if (res.canceled || !res.filePaths.length) return { canceled: true };

  const file = res.filePaths[0];
  try {
    const parsed = await extractLeads(file);
    const withEmail = mailable(parsed);
    const leads = store.setLeads(withEmail, { replace, sourceFile: file });
    const noEmail = parsed.length - withEmail.length;
    campaign.log(
      "info",
      `Imported ${withEmail.length} mailable builder(s) from ${path.basename(file)}` +
        (noEmail ? ` — ${noEmail} had no email address and were skipped.` : ".")
    );
    campaign.pushState();
    return { leads, sourceFile: file, found: parsed.length, mailable: withEmail.length };
  } catch (err) {
    campaign.log("error", `Could not read ${path.basename(file)}: ${err.message}`);
    return { error: err.message };
  }
});

/** The Add builder form: one filled-in row, or a pasted list of addresses. */
ipcMain.handle("leads:add", (_e, fields) => {
  const parsed = leadsFromInput(fields || {});
  if (!parsed.length) return { error: "That does not look like an email address." };

  const before = new Set(store.state.leads.map((l) => l.email));
  const added = parsed.filter((l) => !before.has(l.email));
  const leads = store.setLeads(parsed, { replace: false });

  campaign.log(
    "info",
    added.length
      ? `Added ${added.map((l) => l.email).join(", ")} by hand.`
      : `${parsed.map((l) => l.email).join(", ")} was already on the list.`
  );
  campaign.pushState();
  return { leads, added: added.length, found: parsed.length };
});

ipcMain.handle("leads:remove", (_e, email) => {
  store.removeLead(email);
  campaign.pushState();
  return store.state.leads;
});

ipcMain.handle("leads:clear", () => {
  store.state.leads = [];
  store.state.sourceFile = "";
  store.save();
  campaign.pushState();
  return store.state.leads;
});

ipcMain.handle("leads:reset", () => {
  store.resetProgress();
  campaign.log("info", "Progress reset — every builder is queued again.");
  campaign.pushState();
  return store.state.leads;
});

ipcMain.handle("leads:export", async () => {
  const res = await dialog.showSaveDialog(win, {
    title: "Export leads",
    defaultPath: "cosci-leads.csv",
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  if (res.canceled || !res.filePath) return { canceled: true };

  const cols = ["company", "district", "locality", "email", "phone", "linkedin", "score", "status", "sentAt", "subject", "error"];
  const cell = (v) => `"${String(v == null ? "" : v).replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...store.state.leads.map((l) => cols.map((c) => cell(l[c])).join(","))].join("\n");
  fs.writeFileSync(res.filePath, csv);
  campaign.log("success", `Exported ${store.state.leads.length} lead(s) to ${path.basename(res.filePath)}.`);
  return { path: res.filePath };
});

ipcMain.handle("suppress:add", (_e, value) => {
  const list = store.suppress(value);
  campaign.log("info", `${value} will never be emailed.`);
  campaign.pushState();
  return list;
});

ipcMain.handle("suppress:remove", (_e, value) => {
  const list = store.unsuppress(value);
  campaign.pushState();
  return list;
});

/** The message exactly as one builder will receive it. */
ipcMain.handle("mail:preview", (_e, email) => {
  const lead =
    store.state.leads.find((l) => l.email === email) ||
    store.state.leads[0] || {
      company: "Example Developers", district: "Panaji", locality: "Miramar",
      category: "Real estate developer", email: "sales@example.com", phone: "", score: 0,
    };
  const mail = renderFor(lead, store.settings);
  return { ...mail, company: lead.company, from: mailer.fromHeader(store.settings) };
});

ipcMain.handle("mail:test", async (_e, to) => {
  const target = to || store.settings.smtpUser;
  if (!target) return { ok: false, error: "No address to send the test to." };
  const lead = store.state.leads[0] || {
    company: "Example Developers", district: "Panaji", locality: "Miramar",
    category: "Real estate developer", email: target, phone: "", score: 0,
  };
  const transport = mailer.createTransport(store.settings);
  try {
    await mailer.send(transport, mailer.buildMessage(lead, store.settings, { overrideTo: target }));
    campaign.log("success", `Test email sent to ${target}. Nobody else was contacted.`);
    return { ok: true };
  } catch (err) {
    const detail = mailer.explainError(err);
    campaign.log("error", `Test email failed: ${detail}`);
    return { ok: false, error: detail };
  } finally {
    transport.close();
  }
});

ipcMain.handle("mail:verify", async () => {
  try {
    await mailer.verify(store.settings);
    campaign.log("success", "SMTP connection OK.");
    return { ok: true };
  } catch (err) {
    const detail = mailer.explainError(err);
    campaign.log("error", `SMTP check failed: ${detail}`);
    return { ok: false, error: detail };
  }
});

ipcMain.handle("campaign:start", () => campaign.start());
ipcMain.handle("campaign:stop", () => {
  campaign.stop();
  return { ok: true };
});
ipcMain.handle("campaign:status", () => campaign.snapshot());

ipcMain.handle("shell:open", (_e, target) => shell.openExternal(target));
