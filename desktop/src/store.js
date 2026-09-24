"use strict";

const fs = require("fs");
const path = require("path");

/**
 * One JSON file in Electron's userData dir holds everything that has to survive
 * a restart: SMTP settings, the pitch, the imported leads and — the part that
 * matters most — who has already been emailed.
 */

const DEFAULTS = {
  settings: {
    // Sending
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    smtpSecure: true,
    smtpUser: "",
    smtpPass: "",
    replyTo: "",
    gapSeconds: 45, // pause between sends, jittered ±40%
    dailyLimit: 60, // stop a run before the provider does

    // Who is writing
    senderName: "",
    senderTitle: "Founder",
    senderCompany: "Cosci",
    senderPhone: "",
    website: "",
    calendar: "",

    // The message. One subject, one body — everything specific to a builder
    // comes from the {{placeholders}}.
    subject: "Buyer enquiries for your {{locality}} project",
    body: `{{greeting}}

I came across {{company}} while looking at developers active around {{locality}}, {{district}}.

{{sendercompany}} runs buyer-acquisition campaigns for residential developers — Meta and Google ads built around the actual project, with every enquiry qualified on a call before it reaches your sales team. You get booked site visits, not a spreadsheet of cold numbers.

Everything is tracked per project, so you can see exactly what each enquiry and each site visit cost you.

Would a short call this week make sense? Happy to walk you through what we would do for a {{locality}} project specifically.

Best regards,
{{signature}}`,
    footer:
      'You are receiving this because {{company}} is listed publicly as a developer in {{district}}. Reply with "no thanks" and I will not follow up.',
  },
  leads: [], // { …parsed fields, status, sentAt, error, subject }
  suppressed: [], // addresses and domains that must never be mailed
  log: [],
  sourceFile: "",
};

/**
 * An earlier version kept a pool of alternatives for each paragraph. If those
 * are what is on disk, flatten the first of each into the single body so the
 * user's own wording is not thrown away.
 */
function migrate(settings) {
  const pools = ["openers", "pitches", "proofs", "ctas"];
  if (!Array.isArray(settings.subjects) && !Array.isArray(settings.openers)) return;

  if (Array.isArray(settings.subjects) && settings.subjects[0]) settings.subject = settings.subjects[0];
  const paragraphs = pools.map((k) => (Array.isArray(settings[k]) ? settings[k][0] : "")).filter(Boolean);
  if (paragraphs.length) {
    const signoff = (Array.isArray(settings.signoffs) && settings.signoffs[0]) || "Best regards";
    settings.body = ["{{greeting}}", ...paragraphs, `${signoff.replace(/,$/, "")},`, "{{signature}}"].join("\n\n");
  }
  for (const key of [...pools, "subjects", "signoffs"]) delete settings[key];
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

class Store {
  constructor(dir) {
    this.file = path.join(dir, "cosci-outreach.json");
    this.state = clone(DEFAULTS);
    this.load();
  }

  load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
      const base = clone(DEFAULTS);
      this.state = { ...base, ...raw, settings: { ...base.settings, ...(raw.settings || {}) } };
      migrate(this.state.settings);
    } catch {
      // First launch, or the file is unreadable — defaults stand.
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.state, null, 2));
  }

  get settings() {
    return this.state.settings;
  }

  updateSettings(patch) {
    Object.assign(this.state.settings, patch);
    this.save();
    return this.state.settings;
  }

  /** Merge an import in, keeping the send history of leads already on the list. */
  setLeads(list, { replace = false, sourceFile = "" } = {}) {
    const existing = new Map(this.state.leads.map((l) => [l.email, l]));
    const merged = [];
    for (const item of list) {
      const prev = existing.get(item.email);
      merged.push(
        prev
          ? { ...item, status: prev.status, sentAt: prev.sentAt, error: prev.error, subject: prev.subject }
          : { ...item, status: "queued", sentAt: null, error: "", subject: "" }
      );
    }
    if (!replace) {
      const seen = new Set(merged.map((l) => l.email));
      for (const l of this.state.leads) if (!seen.has(l.email)) merged.push(l);
    }
    merged.sort((a, b) => (b.score || 0) - (a.score || 0));
    this.state.leads = merged;
    if (sourceFile) this.state.sourceFile = sourceFile;
    this.save();
    return this.state.leads;
  }

  updateLead(email, patch) {
    const lead = this.state.leads.find((l) => l.email === email);
    if (!lead) return null;
    Object.assign(lead, patch);
    this.save();
    return lead;
  }

  removeLead(email) {
    this.state.leads = this.state.leads.filter((l) => l.email !== email);
    this.save();
  }

  /** Clears the "already sent" marks so the same list can be mailed again. */
  resetProgress() {
    for (const lead of this.state.leads) {
      Object.assign(lead, { status: "queued", sentAt: null, error: "", subject: "" });
    }
    this.save();
  }

  isSuppressed(email) {
    const addr = String(email).toLowerCase();
    const domain = addr.split("@")[1] || "";
    return this.state.suppressed.some((s) => s === addr || s === domain);
  }

  suppress(value) {
    const v = String(value).trim().toLowerCase().replace(/^@/, "");
    if (!v || this.state.suppressed.includes(v)) return this.state.suppressed;
    this.state.suppressed.push(v);
    const lead = this.state.leads.find((l) => l.email === v);
    if (lead) Object.assign(lead, { status: "suppressed" });
    this.save();
    return this.state.suppressed;
  }

  unsuppress(value) {
    this.state.suppressed = this.state.suppressed.filter((s) => s !== String(value).toLowerCase());
    for (const lead of this.state.leads) {
      if (lead.status === "suppressed" && !this.isSuppressed(lead.email)) lead.status = "queued";
    }
    this.save();
    return this.state.suppressed;
  }

  addLog(level, message) {
    const entry = { at: new Date().toISOString(), level, message };
    this.state.log.push(entry);
    if (this.state.log.length > 500) this.state.log = this.state.log.slice(-500);
    this.save();
    return entry;
  }
}

module.exports = { Store, DEFAULTS };
