"use strict";

const { buildMessage, createTransport, send, explainError } = require("./mailer");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Sends one batch: every queued lead, one at a time, with a jittered pause in
 * between so the run does not look like a machine to the receiving end.
 *
 * Deliberately one pass, not a repeating sequence. Without reply detection a
 * scheduler would keep mailing builders who have already answered, which is the
 * fastest way to get a domain marked as spam.
 */
class Campaign {
  constructor(store, emit) {
    this.store = store;
    this.emit = emit;
    this.running = false;
    this.stopping = false;
    this.current = "";
    this.sent = 0;
    this.failed = 0;
    this.total = 0;
    this.nextSendAt = null;
  }

  log(level, message) {
    this.emit("log", this.store.addLog(level, message));
  }

  snapshot() {
    return {
      running: this.running,
      stopping: this.stopping,
      current: this.current,
      sent: this.sent,
      failed: this.failed,
      total: this.total,
      nextSendAt: this.nextSendAt,
    };
  }

  pushState() {
    this.emit("state", this.snapshot());
    this.emit("leads", this.store.state.leads);
  }

  /** Everything that would go out right now, best leads first. */
  pending() {
    return this.store.state.leads.filter(
      (l) => l.email && l.status !== "sent" && !this.store.isSuppressed(l.email)
    );
  }

  validate() {
    const s = this.store.settings;
    const problems = [];
    if (!s.smtpUser) problems.push("the Gmail address to send from");
    if (!s.smtpPass) problems.push("your Gmail App Password");
    if (!s.senderName) problems.push("your name, which signs every email");
    if (!String(s.subject || "").trim()) problems.push("a subject line");
    if (!String(s.body || "").trim()) problems.push("a message body");
    return problems;
  }

  /** Reads as one sentence however many pieces are missing. */
  static describeProblems(problems) {
    const list =
      problems.length === 1
        ? problems[0]
        : `${problems.slice(0, -1).join(", ")} and ${problems[problems.length - 1]}`;
    return `Still need ${list}.`;
  }

  async start() {
    if (this.running) return { ok: false, error: "A batch is already running." };

    const problems = this.validate();
    if (problems.length) {
      // The first three all live in the Account dialog; tell the UI to open it.
      const account = ["the Gmail address to send from", "your Gmail App Password", "your name, which signs every email"];
      return {
        ok: false,
        error: Campaign.describeProblems(problems),
        openAccount: problems.some((p) => account.includes(p)),
      };
    }

    const limit = Number(this.store.settings.dailyLimit) || 60;
    const queue = this.pending().slice(0, limit);
    if (!queue.length) return { ok: false, error: "Nothing queued — import a PDF, or reset progress to send again." };

    this.running = true;
    this.stopping = false;
    this.sent = 0;
    this.failed = 0;
    this.total = queue.length;
    this.log("info", `Starting batch — ${queue.length} builder(s).`);
    this.pushState();

    const transport = createTransport(this.store.settings);
    const gap = Math.max(0, Number(this.store.settings.gapSeconds) || 0) * 1000;

    try {
      for (let i = 0; i < queue.length; i++) {
        if (this.stopping) {
          this.log("warn", `Stopped after ${this.sent} email(s).`);
          break;
        }
        const lead = queue[i];
        this.current = lead.email;
        this.pushState();

        const message = buildMessage(lead, this.store.settings);
        try {
          await send(transport, message);
          this.sent++;
          this.store.updateLead(lead.email, {
            status: "sent",
            sentAt: new Date().toISOString(),
            error: "",
            subject: message.subject,
          });
          this.log("success", `Sent to ${lead.email} — "${message.subject}"`);
        } catch (err) {
          this.failed++;
          const detail = explainError(err);
          this.store.updateLead(lead.email, { status: "error", error: detail });
          this.log("error", `Failed for ${lead.email}: ${detail}`);
        }
        this.current = "";
        this.pushState();

        if (i < queue.length - 1 && !this.stopping && gap) {
          // ±40% of the configured gap, so the rhythm is never identical.
          const wait = Math.round(gap * (0.6 + Math.random() * 0.8));
          this.nextSendAt = Date.now() + wait;
          this.pushState();
          const step = 250;
          for (let waited = 0; waited < wait && !this.stopping; waited += step) await sleep(step);
          this.nextSendAt = null;
        }
      }
    } finally {
      transport.close();
      this.running = false;
      this.stopping = false;
      this.current = "";
      this.nextSendAt = null;
      this.log(this.failed ? "warn" : "success", `Batch finished — ${this.sent} sent, ${this.failed} failed.`);
      this.pushState();
    }
    return { ok: true, sent: this.sent, failed: this.failed };
  }

  stop(reason = "Stopping after the current email…") {
    if (!this.running) return;
    this.stopping = true;
    this.log("warn", reason);
    this.pushState();
  }
}

module.exports = { Campaign };
