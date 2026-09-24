"use strict";

/**
 * Fills one message template in with a builder's own details.
 *
 * There is a single subject and a single body — the personalisation is entirely
 * in the placeholders, which resolve to what the PDF actually said about that
 * builder: their company, the neighbourhood they work in, their district.
 */

const ROLE_WORDS = new Set([
  "info", "sales", "admin", "contact", "enquiry", "enquiries", "inquiry", "inquiries",
  "hr", "office", "support", "marketing", "mail", "hello", "care", "crm", "booking", "reception",
]);

// Trailing words that belong to the legal name, not to what anyone calls them.
const SUFFIXES = [
  "private limited", "pvt ltd", "pvt. ltd.", "ltd.", "ltd", "llp", "inc",
  "real estate developers", "real estate and construction company", "property developers",
  "construction private limited", "developers", "developer", "builders", "construction",
  "real estate", "housing", "projects", "group", "and company", "& company",
];
const PLACE_WORDS = new Set([
  "goa", "india", "maharashtra", "karnataka", "delhi", "ncr", "mumbai", "pune", "bengaluru",
]);

/** "Models Construction Private Limited" -> "Models". */
function shortName(company, district = "") {
  let name = String(company || "").replace(/\s+/g, " ").trim();
  const places = new Set(PLACE_WORDS);
  if (district) places.add(district.toLowerCase());

  for (;;) {
    const tokens = name.split(" ");
    const last = tokens[tokens.length - 1].toLowerCase().replace(/[.,]/g, "");
    if (tokens.length > 1 && places.has(last)) {
      name = tokens.slice(0, -1).join(" ").replace(/[\s,.-]+$/, "");
      continue;
    }
    break;
  }
  for (;;) {
    const low = name.toLowerCase();
    const hit = SUFFIXES.find((s) => low.endsWith(" " + s) && low.length > s.length + 1);
    if (!hit) break;
    name = name.slice(0, -(hit.length + 1)).replace(/[\s,.-]+$/, "");
  }
  return name || String(company || "").trim();
}

/** A role address gets the company; something that looks like a person gets their name. */
function greetingFor(lead) {
  const local = String(lead.email || "").split("@")[0].toLowerCase();
  const parts = local.split(/[._-]/).filter(Boolean);
  const isRole = !parts.length || parts.some((p) => ROLE_WORDS.has(p)) || /\d/.test(local);
  if (isRole) return `Hi ${shortName(lead.company, lead.district)} team,`;
  const first = parts[0].length > 2 ? parts[0] : parts[parts.length - 1];
  return `Hi ${first.charAt(0).toUpperCase() + first.slice(1)},`;
}

function signature(settings) {
  const lines = [settings.senderName];
  const role = [settings.senderTitle, settings.senderCompany].filter(Boolean).join(", ");
  if (role) lines.push(role);
  if (settings.senderPhone) lines.push(settings.senderPhone);
  if (settings.website) lines.push(settings.website);
  return lines.filter(Boolean).join("\n");
}

function variablesFor(lead, settings) {
  const cat = String(lead.category || "").toLowerCase();
  return {
    greeting: greetingFor(lead),
    company: lead.company || "",
    short: shortName(lead.company, lead.district),
    district: lead.district || "",
    locality: lead.locality || lead.district || "",
    category: lead.category || "real estate developer",
    categoryphrase: cat.includes("builder") ? "builders and construction companies" : "real estate developers",
    phone: lead.phone || "",
    signature: signature(settings),
    sender: settings.senderName || "",
    role: settings.senderTitle || "",
    sendercompany: settings.senderCompany || "",
    website: settings.website || "",
    myphone: settings.senderPhone || "",
  };
}

/** An unknown placeholder is left visible rather than silently blanked. */
function fill(template, vars) {
  return String(template || "").replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key) => {
    const v = vars[key.toLowerCase()];
    return v === undefined ? whole : v;
  });
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain text in, the HTML part out — links and line breaks preserved. */
function textToHtml(text) {
  const paragraphs = String(text)
    .split(/\n{2,}/)
    .map((block) => {
      const safe = escapeHtml(block)
        .replace(/\b(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#2f81f7">$1</a>')
        .replace(/\n/g, "<br>");
      return `<p style="margin:0 0 14px">${safe}</p>`;
    });
  return (
    '<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;' +
    'font-size:15px;line-height:1.55;color:#1a1a1a">' + paragraphs.join("") + "</div>"
  );
}

/** The finished message for one lead. */
function renderFor(lead, settings) {
  const vars = variablesFor(lead, settings);
  const body = fill(settings.body, vars).replace(/\n{3,}/g, "\n\n").trim();
  const footer = fill(settings.footer, vars).trim();
  const text = footer ? `${body}\n\n--\n${footer}` : body;

  return {
    to: lead.email,
    subject: fill(settings.subject, vars).trim(),
    text,
    html: textToHtml(text),
  };
}

module.exports = { renderFor, shortName, greetingFor, fill, variablesFor, textToHtml, signature };
