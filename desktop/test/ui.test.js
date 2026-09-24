"use strict";

/**
 * Boots the real app — main process, preload bridge and renderer — against a
 * throwaway state file, then drives the window the way a person would. Run by
 * `npm test` under Electron, not plain node.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { app, BrowserWindow } = require("electron");

process.env.COSCI_TEST = "1";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cosci-ui-"));
const LEADS = [
  { company: "Models Construction Private Limited", district: "Panaji", locality: "Santa Inez", category: "Real Estate Builders & Construction Company", email: "sales@modelsgoa.com", phone: "+919607196373", score: 68, status: "queued", sentAt: null, error: "", subject: "" },
  { company: "Ashray Real Estate Developers", district: "Pilern", locality: "Moikawaddo", category: "Real Estate Builders & Construction Company", email: "hr@ashraydevelopers.com", phone: "+917774001440", score: 68, status: "queued", sentAt: null, error: "", subject: "" },
  { company: "Rajdeep Builders", district: "Panaji", locality: "Panaji", category: "Real Estate Builders & Construction Company", email: "admin@rajdeepbuilders.com", phone: "+918322957755", score: 60, status: "sent", sentAt: new Date().toISOString(), error: "", subject: "Rajdeep — site visits from Panaji buyers" },
];

const { DEFAULTS } = require("../src/store");
fs.writeFileSync(
  path.join(dir, "cosci-outreach.json"),
  JSON.stringify({
    settings: { ...DEFAULTS.settings, smtpUser: "me@gmail.com", senderName: "Arish Singh", senderCompany: "Cosci" },
    leads: LEADS,
    suppressed: [],
    log: [],
    sourceFile: "/somewhere/goa.pdf",
  })
);

app.setPath("userData", dir);
require("../main.js");

let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? `\n     ${detail}` : ""}`); }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Without this, anything that throws mid-suite leaves a window open and the
// runner waiting forever.
setTimeout(() => {
  console.log("FAIL the suite timed out");
  app.exit(1);
}, 60000).unref();

app.whenReady().then(async () => {
  const win = BrowserWindow.getAllWindows()[0];
  await new Promise((r) => win.webContents.once("did-finish-load", r));
  await sleep(400); // the renderer's bootstrap() round-trip

  const run = (code) => win.webContents.executeJavaScript(code);

  check("the lead table renders every imported builder", (await run(`document.querySelectorAll('#rows tr[data-email]').length`)) === 3);

  check("the source file is named in the title bar", (await run(`document.getElementById('source').textContent`)) === "goa.pdf");

  const counts = await run(`({
    total: document.getElementById('c-total').textContent,
    queued: document.getElementById('c-queued').textContent,
    sent: document.getElementById('c-sent').textContent,
  })`);
  check("the counters split queued from already sent", counts.total === "3" && counts.queued === "2" && counts.sent === "1", JSON.stringify(counts));

  check("an already-sent builder is marked in the table", (await run(`document.querySelector('#rows tr.sent td:last-child, #rows tr.sent .dot.sent') !== null`)) === true);

  await run(`(() => { const f = document.getElementById('filter'); f.value = 'ashray'; f.dispatchEvent(new Event('input')); })()`);
  check("the filter narrows the table", (await run(`document.querySelectorAll('#rows tr[data-email]').length`)) === 1);
  await run(`(() => { const f = document.getElementById('filter'); f.value = ''; f.dispatchEvent(new Event('input')); })()`);

  check("the message loads into the one editor", (await run(`document.getElementById('subject').value.length > 0 && document.getElementById('body').value.length > 0`)) === true);

  // Clicking a row should show that builder's actual message, not a generic one.
  await run(`document.querySelector('#rows tr[data-email="hr@ashraydevelopers.com"]').click()`);
  await sleep(300);
  const preview = await run(`({
    to: document.getElementById('p-to').textContent,
    subject: document.getElementById('p-subject').textContent,
    body: document.getElementById('p-body').innerText,
  })`);
  check("clicking a builder shows their copy of the email", preview.to === "hr@ashraydevelopers.com", JSON.stringify(preview));
  check("the preview is addressed to that builder", /Ashray/.test(preview.body), preview.body.slice(0, 120));
  check("the preview carries the builder's own locality", /Moikawaddo|Pilern/.test(preview.body + preview.subject));
  check("the signature carries the configured sender", /Arish Singh/.test(preview.body), preview.body.slice(-160));
  check("no placeholder survives into the preview", !/\{\{/.test(preview.body + preview.subject), preview.subject);

  // Editing the body must reach the preview through a real settings save.
  await run(`(() => {
    const t = document.getElementById('body');
    t.value = ['{{greeting}}', 'Reply with a good time and I will call — {{locality}}.', '{{signature}}'].join('\\n\\n');
    t.dispatchEvent(new Event('input'));
  })()`);
  await sleep(700);
  const edited = await run(`document.getElementById('p-body').innerText`);
  check("editing the body updates the preview", /Reply with a good time/.test(edited), edited.slice(0, 120));
  check("the edit keeps resolving that builder's placeholders", /Moikawaddo/.test(edited) && !/\{\{/.test(edited), edited);

  const saved = JSON.parse(fs.readFileSync(path.join(dir, "cosci-outreach.json"), "utf8"));
  check("the edit is persisted to disk", /Reply with a good time/.test(saved.settings.body || ""), saved.settings.body);

  // Credentials live behind the Account button, not in the way of the message.
  check("the account dialog starts closed", (await run(`document.getElementById('accountModal').hidden`)) === true);
  await run(`document.getElementById('account').click()`);
  check("the Account button opens it", (await run(`document.getElementById('accountModal').hidden`)) === false);
  await run(`document.getElementById('closeAccount').click()`);
  check("and closes it", (await run(`document.getElementById('accountModal').hidden`)) === true);

  // Adding a builder by hand.
  check("the add dialog starts closed", (await run(`document.getElementById('addModal').hidden`)) === true);
  await run(`document.getElementById('addLead').click()`);
  check("the Add builder button opens it", (await run(`document.getElementById('addModal').hidden`)) === false);

  await run(`(() => {
    document.getElementById('a-email').value = 'sales@newbuilders.in';
    document.getElementById('a-company').value = 'New Builders';
    document.getElementById('a-locality').value = 'Mapusa';
    document.getElementById('a-phone').value = '98765 43210';
    document.getElementById('saveLead').click();
  })()`);
  await sleep(500);

  const added = await run(`(() => {
    const row = document.querySelector('#rows tr[data-email="sales@newbuilders.in"]');
    return row ? { cells: [...row.children].map((c) => c.textContent.trim()), closed: document.getElementById('addModal').hidden } : null;
  })()`);
  check("the new builder lands in the table", added !== null, "row never appeared");
  check("its typed fields are shown", added && added.cells[0] === "New Builders" && added.cells[1] === "Mapusa" && added.cells[3] === "+919876543210", JSON.stringify(added && added.cells));
  check("it is queued to send, not marked sent", added && added.cells[4] === "to send", JSON.stringify(added && added.cells));
  check("the dialog closes on save", added && added.closed === true);

  await run(`document.querySelector('#rows tr[data-email="sales@newbuilders.in"]').click()`);
  await sleep(300);
  const manual = await run(`document.getElementById('p-body').innerText`);
  check("the hand-added builder gets the same personalised email", /Mapusa/.test(manual) && !/\{\{/.test(manual), manual.slice(0, 140));

  // A blank or malformed address must not create a row.
  await run(`document.getElementById('addLead').click()`);
  await run(`(() => {
    document.getElementById('a-email').value = 'not an email';
    document.getElementById('saveLead').click();
  })()`);
  await sleep(400);
  check("junk is refused and the dialog stays open", (await run(`document.getElementById('addModal').hidden`)) === false);
  await run(`document.getElementById('closeAdd').click()`);

  const sendLabel = await run(`document.getElementById('start').textContent`);
  check("the send button counts the hand-added builder too", /3/.test(sendLabel), sendLabel);

  console.log(`\n${passed} passed, ${failed} failed`);
  app.exit(failed ? 1 : 0);
}).catch((err) => {
  console.log(`FAIL the suite crashed\n     ${err.stack || err.message}`);
  app.exit(1);
});
