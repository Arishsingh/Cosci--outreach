"use strict";

const $ = (id) => document.getElementById(id);
const MESSAGE_FIELDS = ["subject", "body", "footer"];
const ACCOUNT_FIELDS = [
  "smtpUser", "smtpPass", "smtpHost", "smtpPort", "senderName", "senderTitle",
  "senderCompany", "senderPhone", "website", "replyTo", "gapSeconds", "dailyLimit",
];

let state = { settings: {}, leads: [], suppressed: [], status: {} };
let selected = "";
let filter = "";

/* ------------------------------------------------------------- helpers -- */

function toast(message, kind = "") {
  const el = $("toast");
  el.textContent = message;
  el.className = `toast ${kind}`;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 4200);
}

function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour12: false });
const isBlocked = (email) =>
  state.suppressed.some((s) => s === email || s === String(email).split("@")[1]);

/* --------------------------------------------------------------- leads -- */

function visibleLeads() {
  if (!filter) return state.leads;
  const q = filter.toLowerCase();
  return state.leads.filter((l) =>
    [l.company, l.email, l.district, l.locality].some((v) => String(v || "").toLowerCase().includes(q))
  );
}

function statusLabel(lead) {
  if (state.status.current === lead.email) return ["sending", "sending…"];
  if (lead.status === "sent") return ["sent", "sent"];
  if (lead.status === "error") return ["error", "failed"];
  if (isBlocked(lead.email)) return ["suppressed", "blocked"];
  return ["", "to send"];
}

function renderLeads() {
  const rows = visibleLeads();
  const body = $("rows");

  if (!rows.length) {
    body.innerHTML = `<tr class="empty"><td colspan="6">${
      state.leads.length
        ? "No builder matches that filter."
        : "No builders yet.<br>Click <b>Add PDF</b> — the table is read straight out of it."
    }</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((l) => {
      const [cls, label] = statusLabel(l);
      const title = l.error ? ` title="${escapeHtml(l.error)}"` : "";
      return `<tr data-email="${escapeHtml(l.email)}" class="${l.status === "sent" ? "sent" : ""} ${
        selected === l.email ? "selected" : ""
      }">
        <td class="company">${escapeHtml(l.company)}</td>
        <td class="sub">${escapeHtml(l.locality || l.district || "")}</td>
        <td class="sub">${escapeHtml(l.email)}</td>
        <td class="sub">${escapeHtml(l.phone || "—")}</td>
        <td><span class="dot ${cls}"${title}>${label}</span></td>
        <td><div class="rowacts">
          <button class="mini ghost" data-act="block">block</button>
          <button class="mini ghost" data-act="remove">×</button>
        </div></td>
      </tr>`;
    })
    .join("");
}

function renderCounts() {
  const sent = state.leads.filter((l) => l.status === "sent").length;
  const failed = state.leads.filter((l) => l.status === "error").length;
  const queued = state.leads.filter((l) => l.status !== "sent" && !isBlocked(l.email)).length;
  $("c-total").textContent = state.leads.length;
  $("c-queued").textContent = queued;
  $("c-sent").textContent = sent;
  $("c-failed").textContent = failed;
  return queued;
}

function renderStatus() {
  const s = state.status || {};
  const live = $("c-live");
  $("start").hidden = !!s.running;
  $("stop").hidden = !s.running;
  $("import").disabled = !!s.running;
  $("start").textContent = `Send to all${Number($("c-queued").textContent) ? ` (${$("c-queued").textContent})` : ""}`;

  if (s.running) {
    live.hidden = false;
    live.textContent = `${s.sent + s.failed}/${s.total}`;
    $("statusmsg").textContent = s.current
      ? `Sending to ${s.current}…`
      : s.nextSendAt
      ? `Next email in ${Math.max(0, Math.round((s.nextSendAt - Date.now()) / 1000))}s`
      : "Working…";
  } else {
    live.hidden = true;
    if (state.leads.length) {
      const queued = Number($("c-queued").textContent);
      $("statusmsg").textContent = queued
        ? `${queued} builder${queued === 1 ? "" : "s"} ready.`
        : "Everyone on this list has been emailed.";
    }
  }
}

function renderSuppressed() {
  $("suppressList").innerHTML = state.suppressed.length
    ? state.suppressed
        .map((s) => `<span class="pill">${escapeHtml(s)}<button class="pillx" data-unsuppress="${escapeHtml(s)}">×</button></span>`)
        .join("")
    : '<span class="hint">Nobody blocked yet.</span>';
}

function renderPicker() {
  const sel = $("previewpick");
  const current = selected || sel.value;
  sel.innerHTML = state.leads.length
    ? state.leads.map((l) => `<option value="${escapeHtml(l.email)}">${escapeHtml(l.company)}</option>`).join("")
    : '<option value="">(example builder)</option>';
  if (current && state.leads.some((l) => l.email === current)) sel.value = current;
}

function renderSettings() {
  for (const key of [...MESSAGE_FIELDS, ...ACCOUNT_FIELDS]) {
    if ($(key)) $(key).value = state.settings[key] ?? "";
  }
}

function renderAll() {
  renderLeads();
  renderCounts();
  renderStatus();
  renderPicker();
  renderSuppressed();
  $("source").textContent = state.sourceFile ? state.sourceFile.split("/").pop() : "no leads loaded";
}

/* ------------------------------------------------------------- preview -- */

async function refreshPreview() {
  const mail = await window.api.preview($("previewpick").value || selected);
  $("p-to").textContent = mail.to;
  $("p-subject").textContent = mail.subject || "(no subject)";
  $("p-body").innerHTML = mail.html;
}

/* -------------------------------------------------------------- wiring -- */

let saveTimer = null;
function queueSave(patch) {
  Object.assign(state.settings, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    state.settings = await window.api.saveSettings(patch);
    refreshPreview();
  }, 300);
}

function bindFields() {
  for (const key of [...MESSAGE_FIELDS, ...ACCOUNT_FIELDS]) {
    const el = $(key);
    if (el) el.addEventListener("input", () => queueSave({ [key]: el.value }));
  }
}

function bindTable() {
  $("rows").addEventListener("click", async (e) => {
    const row = e.target.closest("tr[data-email]");
    if (!row) return;
    const email = row.dataset.email;
    const act = e.target.dataset.act;

    if (act === "remove") {
      state.leads = await window.api.removeLead(email);
      renderAll();
    } else if (act === "block") {
      state.suppressed = await window.api.suppress(email);
      renderAll();
      toast(`${email} will never be emailed.`);
    } else {
      // Clicking a builder shows their copy of the email in the preview.
      selected = email;
      renderLeads();
      renderPicker();
      $("previewpick").value = email;
      refreshPreview();
    }
  });

  $("filter").addEventListener("input", (e) => {
    filter = e.target.value.trim();
    renderLeads();
  });
}

function bindActions() {
  $("import").addEventListener("click", async () => {
    const res = await window.api.importLeads(false);
    if (res.canceled) return;
    if (res.error) return toast(res.error, "err");
    state.leads = res.leads;
    state.sourceFile = res.sourceFile;
    selected = "";
    renderAll();
    refreshPreview();
    toast(`${res.mailable} of ${res.found} builders have an email address.`, "ok");
  });

  $("export").addEventListener("click", async () => {
    const res = await window.api.exportLeads();
    if (res && res.path) toast("Exported.", "ok");
  });

  $("reset").addEventListener("click", async () => {
    state.leads = await window.api.resetProgress();
    renderAll();
    toast("Reset — everyone is queued again.");
  });

  $("start").addEventListener("click", async () => {
    const queued = renderCounts();
    if (!queued) return toast("Nobody left to email. Add a PDF, or press Reset.", "err");
    const res = await window.api.start();
    if (!res.ok) {
      if (res.openAccount) openAccount();
      toast(res.error, "err");
    }
    else toast(`Done — ${res.sent} sent, ${res.failed} failed.`, res.failed ? "err" : "ok");
  });

  $("stop").addEventListener("click", () => window.api.stop());

  $("verify").addEventListener("click", async () => {
    toast("Checking…");
    const res = await window.api.verify();
    toast(res.ok ? "SMTP connection works." : res.error, res.ok ? "ok" : "err");
  });

  $("sendtest").addEventListener("click", async () => {
    if (!state.settings.smtpUser) {
      openAccount();
      return toast("Add your Gmail address first.", "err");
    }
    toast("Sending test…");
    const res = await window.api.sendTest(state.settings.smtpUser);
    toast(res.ok ? `Test sent to ${state.settings.smtpUser}.` : res.error, res.ok ? "ok" : "err");
  });

  $("previewpick").addEventListener("change", () => {
    selected = $("previewpick").value;
    renderLeads();
    refreshPreview();
  });

  $("clearlog").addEventListener("click", () => {
    $("log").innerHTML = '<div class="empty">Log cleared. New sends will appear here.</div>';
  });

  $("suppressAdd").addEventListener("click", async () => {
    const value = $("suppressInput").value.trim();
    if (!value) return;
    state.suppressed = await window.api.suppress(value);
    $("suppressInput").value = "";
    renderAll();
  });

  $("suppressList").addEventListener("click", async (e) => {
    const value = e.target.dataset.unsuppress;
    if (!value) return;
    state.suppressed = await window.api.unsuppress(value);
    renderAll();
  });

  // Placeholder chips type into the body, or the subject if that is where the
  // cursor was.
  for (const chip of document.querySelectorAll(".chipbtn")) {
    chip.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret
    chip.addEventListener("click", () => {
      const el = document.activeElement === $("subject") ? $("subject") : $("body");
      const token = `{{${chip.dataset.var}}}`;
      const at = el.selectionStart ?? el.value.length;
      el.value = el.value.slice(0, at) + token + el.value.slice(el.selectionEnd ?? at);
      el.focus();
      el.selectionStart = el.selectionEnd = at + token.length;
      queueSave({ [el.id]: el.value });
    });
  }
}

function openAccount() { $("accountModal").hidden = false; }

function openAdd() {
  for (const id of ["a-email", "a-company", "a-phone", "a-locality", "a-district"]) $(id).value = "";
  $("addModal").hidden = false;
  $("a-email").focus();
}

function bindAdd() {
  $("addLead").addEventListener("click", openAdd);
  $("closeAdd").addEventListener("click", () => { $("addModal").hidden = true; });
  $("addModal").addEventListener("click", (e) => {
    if (e.target.id === "addModal") $("addModal").hidden = true;
  });

  const save = async () => {
    const res = await window.api.addLead({
      email: $("a-email").value,
      company: $("a-company").value,
      phone: $("a-phone").value,
      locality: $("a-locality").value,
      district: $("a-district").value,
    });
    if (res.error) return toast(res.error, "err");

    state.leads = res.leads;
    $("addModal").hidden = true;
    renderAll();
    refreshPreview();
    toast(
      res.added
        ? `Added ${res.added} builder${res.added === 1 ? "" : "s"}.`
        : "Already on the list.",
      res.added ? "ok" : "err"
    );
  };

  $("saveLead").addEventListener("click", save);
  // Enter submits from any single-line field; the email box keeps its newlines.
  for (const id of ["a-company", "a-phone", "a-locality", "a-district"]) {
    $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
  }
}

function bindAccount() {
  $("account").addEventListener("click", openAccount);
  $("closeAccount").addEventListener("click", () => { $("accountModal").hidden = true; });
  $("accountModal").addEventListener("click", (e) => {
    if (e.target.id === "accountModal") $("accountModal").hidden = true;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    $("accountModal").hidden = true;
    $("addModal").hidden = true;
  });
}

function appendLog(entry) {
  const el = $("log");
  const placeholder = el.querySelector(".empty");
  if (placeholder) placeholder.remove();
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  const div = document.createElement("div");
  div.className = `logline ${entry.level}`;
  div.innerHTML = `<span class="ts">${time(entry.at)}</span><span class="msg">${escapeHtml(entry.message)}</span>`;
  el.appendChild(div);
  if (atBottom) el.scrollTop = el.scrollHeight;
}

async function boot() {
  const data = await window.api.bootstrap();
  state = { ...data, status: data.status || {} };
  renderSettings();
  renderAll();
  for (const entry of data.log || []) appendLog(entry);
  if (!(data.log || []).length) {
    $("log").innerHTML = '<div class="empty">Every send, failure and skip is recorded here.</div>';
  }
  refreshPreview();

  window.api.on("log", appendLog);
  window.api.on("leads", (leads) => {
    state.leads = leads;
    renderLeads();
    renderCounts();
  });
  window.api.on("state", (status) => {
    state.status = status;
    renderStatus();
    renderLeads();
  });

  // Keeps the "next email in Ns" countdown moving between events.
  setInterval(() => { if (state.status && state.status.running) renderStatus(); }, 1000);

  bindFields();
  bindTable();
  bindActions();
  bindAccount();
  bindAdd();

  if (!state.settings.smtpUser) openAccount();
}

boot();
