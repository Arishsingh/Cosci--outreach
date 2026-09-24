"use strict";

const nodemailer = require("nodemailer");
const { renderFor } = require("./personalize");

function createTransport(settings) {
  const port = Number(settings.smtpPort) || 465;
  return nodemailer.createTransport({
    host: settings.smtpHost || "smtp.gmail.com",
    port,
    secure: settings.smtpSecure !== false && port === 465,
    auth: {
      user: settings.smtpUser,
      // Google prints app passwords in groups of four; people paste the spaces too.
      pass: String(settings.smtpPass || "").replace(/\s+/g, ""),
    },
  });
}

function fromHeader(settings) {
  const name = [settings.senderName, settings.senderCompany].filter(Boolean).join(" · ");
  return name ? `"${name.replace(/"/g, "")}" <${settings.smtpUser}>` : settings.smtpUser;
}

function buildMessage(lead, settings, { overrideTo = "" } = {}) {
  const mail = renderFor(lead, settings);
  return {
    from: fromHeader(settings),
    to: overrideTo || mail.to,
    replyTo: settings.replyTo || settings.smtpUser,
    subject: overrideTo ? `[TEST] ${mail.subject}` : mail.subject,
    text: mail.text,
    html: mail.html,
    preview: mail,
  };
}

async function send(transport, message) {
  const { preview, ...payload } = message;
  return transport.sendMail(payload);
}

async function verify(settings) {
  const transport = createTransport(settings);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

/** Turns the provider's wording into something the user can act on. */
function explainError(err) {
  const raw = String((err && err.message) || err);
  if (/Invalid login|Username and Password not accepted|535/i.test(raw)) {
    return "Gmail rejected the login. Use a 16-character App Password (Google Account → Security → 2-Step Verification → App passwords), not your normal password.";
  }
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(raw)) return "Could not reach the mail server — check the host, the port and your internet connection.";
  if (/ETIMEDOUT|Greeting never received/i.test(raw)) return "The mail server did not answer in time. Port 465 with SSL is the reliable one for Gmail.";
  if (/Daily user sending (quota|limit)|550-5\.4\.5/i.test(raw)) return "Gmail's daily sending limit has been hit. Wait 24 hours, or send from a dedicated domain.";
  if (/Mailbox|550|recipient/i.test(raw)) return `The recipient was rejected: ${raw}`;
  return raw;
}

module.exports = { createTransport, buildMessage, send, verify, explainError, fromHeader };
