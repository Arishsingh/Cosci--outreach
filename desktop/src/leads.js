"use strict";

/**
 * Reads a Builder Leads PDF (or a CSV/text list) into structured leads.
 *
 * The PDF is a table, but every text extractor flattens it differently: some
 * keep the column gaps, some glue them shut ("Pilern77740 01440", "1Ashray
 * Real Estate Developers"). Rather than trust the spacing, we cut the text into
 * one block per numbered row and pull each field out of the block by shape.
 */

const fs = require("fs");
const path = require("path");

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const LINKEDIN_RE = /company\/[A-Za-z0-9-]+/;
const ROW_START_RE = /^(\d{1,3})\s+([A-Za-z][^\d].*)$/;
// "Panaji 73501 10284" / "Sancoale —" — the district cell and whatever follows it.
const DISTRICT_RE = /^([A-Z][a-zA-Z]+(?: [A-Z][a-zA-Z]+)?)\s+(—|\+?\d[\d\s-]*)/;
const DROP_LINE_RE = /^(Builder Leads|#\s?BUILDER|Contacts are gathered|otherwise found on)/i;
const PLACE_NOISE_RE = /^(near|opp|behind|next to|above|off|beside|in front)\b/i;

/** Ligatures and the glued column boundaries, normalised away up front. */
function normalizeLine(raw) {
  return String(raw)
    .replace(/ﬁ/g, "fi")
    .replace(/ﬂ/g, "fl")
    .replace(/ /g, " ")
    .replace(/^(\d{1,3})(?=[A-Z])/, "$1 ") //  "1Ashray"        -> "1 Ashray"
    .replace(/^([A-Z][a-z]+)(?=\d)/, "$1 ") // "Pilern77740"     -> "Pilern 77740"
    .replace(/([a-z])(?=—)/g, "$1 ") //        "...co.in—"       -> "...co.in —"
    .replace(/(verified|generic|unconfirmed)(?=[a-z])/i, "$1 ") // "verifiedcompany/..."
    .replace(/\s+/g, " ")
    .trim();
}

function cleanEmail(raw) {
  return String(raw)
    .trim()
    .replace(/^(?:%20|%09|mailto:)+/i, "")
    .replace(/%20/g, "")
    .replace(/^[.,;:<>[\]()]+|[.,;:<>[\]()]+$/g, "")
    .toLowerCase();
}

/** Indian numbers arrive as "77740 01440", "832 246 3533", "+91 …". */
function cleanPhone(raw) {
  const digits = String(raw).replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (digits.length === 11 && digits.startsWith("0")) return `+91${digits.slice(1)}`;
  return digits.length >= 10 ? `+91${digits.slice(-10)}` : "";
}

/** The neighbourhood sitting just before the district in the address. */
function localityFrom(address, district) {
  const parts = String(address)
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const i = parts.findIndex((p) => p.toLowerCase() === String(district).toLowerCase());
  if (i > 0) {
    const cand = parts[i - 1];
    const usable =
      !PLACE_NOISE_RE.test(cand) && cand.split(" ").length <= 2 && /^[A-Za-z][A-Za-z\s.]+$/.test(cand);
    if (usable) return cand;
  }
  return district || "";
}

/**
 * Tells the district cell apart from a wrapped address line. The cell is either
 * a place followed by a phone number, or a place followed by the em-dash that
 * stands in for a missing one. "Goa 403001" is neither — a six-digit run is a
 * PIN code, and it is too short to be a phone number.
 */
function districtMatch(line) {
  const m = DISTRICT_RE.exec(line);
  if (!m) return null;
  if (m[2].replace(/\D/g, "").length >= 10) return m;
  if (m[2].includes("—")) return m;
  return null;
}

function splitRecords(lines) {
  const headerAt = lines.findIndex((l) => /^#\s?BUILDER/i.test(l));
  const start = headerAt >= 0 ? headerAt + 1 : 0;
  const records = [];
  let current = null;
  for (const line of lines.slice(start)) {
    const m = ROW_START_RE.exec(line);
    if (m && !line.includes("·") && m[2].length > 3) {
      if (current) records.push(current);
      current = [line];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) records.push(current);
  return records;
}

function parseRecord(block) {
  const lead = {
    rank: 0, company: "", category: "", address: "", district: "", locality: "",
    phone: "", email: "", emailConfidence: "", linkedin: "", rera: "", score: 0,
  };
  const head = ROW_START_RE.exec(block[0]);
  lead.rank = Number(head[1]);

  const nameParts = [head[2]];
  let bodyStart = block.length;
  for (let i = 1; i < block.length; i++) {
    if (block[i].includes("·")) { bodyStart = i; break; }
    nameParts.push(block[i]); // a long company name wrapped onto a second line
  }
  lead.company = nameParts.join(" ").replace(/\s+/g, " ").trim();

  const addrLines = [];
  const tailLines = [];
  for (const line of block.slice(bodyStart)) {
    if (!tailLines.length && !line.includes("·") && districtMatch(line)) tailLines.push(line);
    else if (tailLines.length) tailLines.push(line);
    else addrLines.push(line);
  }

  const blob = addrLines.join(" ");
  const dot = blob.indexOf("·");
  if (dot >= 0) {
    lead.category = blob.slice(0, dot).trim();
    lead.address = blob.slice(dot + 1).replace(/\s+/g, " ").trim();
  }

  const tail = tailLines.join(" ");
  const dm = tailLines.length ? districtMatch(tailLines[0]) : null;
  if (dm) lead.district = dm[1].trim();
  lead.locality = localityFrom(lead.address, lead.district);

  const em = EMAIL_RE.exec(tail.replace(/%20/g, " "));
  if (em) lead.email = cleanEmail(em[0]);

  // Take the phone from the district cell only, so a number inside the score or
  // a street address cannot be mistaken for one.
  if (dm) {
    const after = tailLines[0].slice(dm.index + dm[1].length);
    const pm = /\+?\d[\d\s-]{8,}\d/.exec(after.split("@")[0]);
    if (pm) lead.phone = cleanPhone(pm[0]);
  }

  const conf = /\b(verified|generic|unconfirmed)\b/i.exec(tail);
  if (conf) lead.emailConfidence = conf[1].toLowerCase();

  // LinkedIn slugs get hyphen-wrapped across lines: "company/ashray-real-" + "estate-…".
  const lm = LINKEDIN_RE.exec(tail.replace(/-\s+/g, "-"));
  if (lm) lead.linkedin = `https://linkedin.com/${lm[0]}`;

  const sm = /(\d{1,3})\s*$/.exec(tail);
  if (sm) lead.score = Number(sm[1]);

  return lead;
}

function extractFromText(text) {
  const lines = String(text)
    .split("\n")
    .map(normalizeLine)
    .filter((l) => l && !DROP_LINE_RE.test(l));
  return splitRecords(lines).map(parseRecord).filter((l) => l.company);
}

/** A CSV export (including the one this app writes) or a pasted list. */
function extractFromCsv(text) {
  const rows = String(text).trim().split(/\r?\n/).filter(Boolean);
  if (!rows.length) return [];
  const split = (line) => {
    const out = [];
    let cur = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === "," && !quoted) { out.push(cur); cur = ""; }
      else cur += ch;
    }
    out.push(cur);
    return out.map((c) => c.trim());
  };
  const head = split(rows[0]).map((h) => h.toLowerCase().replace(/[^a-z]/g, ""));
  if (!head.includes("email")) return []; // not a table we understand
  const idx = (name) => head.indexOf(name);
  const leads = [];
  for (const row of rows.slice(1)) {
    const cells = split(row);
    const at = (name, fallback = "") => (idx(name) >= 0 ? cells[idx(name)] || fallback : fallback);
    const email = cleanEmail(at("email"));
    if (!email.includes("@")) continue;
    leads.push({
      rank: leads.length + 1,
      company: at("company") || at("builder") || at("name"),
      category: at("category"),
      address: at("address"),
      district: at("district"),
      locality: at("locality") || at("district"),
      phone: cleanPhone(at("phone")),
      email,
      emailConfidence: at("emailconfidence"),
      linkedin: at("linkedin"),
      rera: at("rera"),
      score: Number(at("score", "0")) || 0,
    });
  }
  return leads;
}

async function extractLeads(file) {
  const ext = path.extname(file).toLowerCase();
  if (ext === ".pdf") {
    const pdf = require("pdf-parse");
    const data = await pdf(fs.readFileSync(file));
    return extractFromText(data.text);
  }
  const text = fs.readFileSync(file, "utf8");
  const csv = ext === ".csv" ? extractFromCsv(text) : [];
  return csv.length ? csv : extractFromText(text);
}

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.in", "yahoo.co.in", "outlook.com",
  "hotmail.com", "live.com", "icloud.com", "rediffmail.com", "protonmail.com", "proton.me",
]);

/**
 * A company name to fall back on when someone adds an address by hand and does
 * not type one. The domain is the best guess; for a free mailbox it says
 * nothing, so the part before the @ is used instead.
 */
function nameFromEmail(email) {
  const [local, domain = ""] = String(email).toLowerCase().split("@");
  const source = FREE_MAIL.has(domain) ? local : domain.replace(/^www\./, "").split(".")[0];
  const words = source.split(/[._\-+]/).filter(Boolean);
  return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}

/** One lead from whatever the Add builder form was given. Email is the only must. */
function leadFromFields(fields = {}) {
  const email = cleanEmail(fields.email || "");
  if (!email.includes("@") || !EMAIL_RE.test(email)) return null;
  const district = String(fields.district || "").trim();
  const locality = String(fields.locality || "").trim();
  return {
    rank: 0,
    company: String(fields.company || "").trim() || nameFromEmail(email),
    category: String(fields.category || "").trim(),
    address: String(fields.address || "").trim(),
    district: district || locality,
    locality: locality || district,
    phone: cleanPhone(fields.phone || ""),
    email,
    emailConfidence: "manual",
    linkedin: "",
    rera: "",
    score: Number(fields.score) || 0,
  };
}

/**
 * Several addresses typed or pasted into the email box at once — one per line,
 * comma separated, or buried in a signature block.
 */
function leadsFromInput(fields = {}) {
  const raw = String(fields.email || "");
  const found = raw.match(new RegExp(EMAIL_RE.source, "g")) || [];
  if (found.length > 1) {
    // Only the email varies across a pasted list; the rest of the form would be
    // wrong for all but one of them, so it is applied to none.
    const seen = new Set();
    return found
      .map((e) => leadFromFields({ email: e }))
      .filter((l) => l && !seen.has(l.email) && seen.add(l.email));
  }
  const one = leadFromFields({ ...fields, email: found[0] || raw });
  return one ? [one] : [];
}

/** Emailable, de-duplicated, best leads first. */
function mailable(leads) {
  const seen = new Set();
  return [...leads]
    .sort((a, b) => b.score - a.score)
    .filter((l) => {
      if (!l.email || !l.email.includes("@") || seen.has(l.email)) return false;
      seen.add(l.email);
      return true;
    });
}

module.exports = {
  extractLeads, extractFromText, extractFromCsv, mailable,
  leadFromFields, leadsFromInput, nameFromEmail,
  normalizeLine, cleanEmail, cleanPhone, localityFrom,
};
