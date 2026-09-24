"""Extract builder leads out of a Builder Leads PDF."""
import re
from dataclasses import dataclass, asdict, field

import pypdf

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?:\+91[\s\-]?)?\d[\d\s\-]{7,14}\d")
LINKEDIN_RE = re.compile(r"company/[A-Za-z0-9\-]+")
ROW_START_RE = re.compile(r"^(\d{1,3})\s+(\S.*)$")
# a tail line looks like:  Panaji 96071 96373 sales@modelsgoa.com verified company/...
TAIL_RE = re.compile(r"^([A-Z][A-Za-z]+(?:\s[A-Z][A-Za-z]+)?)\s+(\d|—|\+91)")
# the real data row always carries an email or an em-dash placeholder; a wrapped
# address line such as "Goa 403001" carries neither.
TAIL_MARK_RE = re.compile(r"[@—]")
NOISE_PREFIX = ("near ", "opp", "behind ", "next to ", "above ", "off ", "beside ", "in front")
DROP_LINES = ("Builder Leads", "# BUILDER", "Contacts are gathered", "otherwise found on")


@dataclass
class Lead:
    rank: int = 0
    company: str = ""
    category: str = ""
    address: str = ""
    district: str = ""
    locality: str = ""
    phone: str = ""
    email: str = ""
    email_confidence: str = ""
    linkedin: str = ""
    rera: str = ""
    score: int = 0

    def as_dict(self):
        return asdict(self)


def _clean_email(raw: str) -> str:
    """Strip the URL-escapes and stray punctuation that creep in from scraped sites."""
    e = raw.strip().strip(".,;:()<>[]")
    e = re.sub(r"^(?:%20|%09|mailto:)+", "", e, flags=re.I)
    e = e.replace("%20", "")
    return e.lower()


def _clean_phone(raw: str) -> str:
    digits = re.sub(r"\D", "", raw)
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return f"+{digits}"
    if len(digits) == 11 and digits.startswith("0"):
        return f"+91{digits[1:]}"
    return f"+91{digits}" if digits else ""


def _locality(address: str, district: str) -> str:
    """Pick the neighbourhood that precedes the district in the address line."""
    parts = [p.strip() for p in address.split(",") if p.strip()]
    for i, part in enumerate(parts):
        if part.lower() == district.lower() and i > 0:
            cand = parts[i - 1]
            low = cand.lower()
            if low.startswith(NOISE_PREFIX) or len(cand.split()) > 2 or not re.match(r"^[A-Za-z][A-Za-z\s.]+$", cand):
                break
            return cand
    return district


def _raw_lines(pdf_path: str) -> list[str]:
    reader = pypdf.PdfReader(pdf_path)
    lines: list[str] = []
    for page in reader.pages:
        for line in (page.extract_text() or "").split("\n"):
            line = line.replace("ﬁ", "fi").replace("ﬂ", "fl").strip()
            if not line or line.startswith(DROP_LINES):
                continue
            lines.append(line)
    return lines


def _split_records(lines: list[str]) -> list[list[str]]:
    """Everything from the header row onward, chunked on the leading row number."""
    try:
        start = next(i for i, l in enumerate(lines) if l.startswith("# BUILDER")) + 1
    except StopIteration:
        start = next((i for i, l in enumerate(lines) if ROW_START_RE.match(l) and "·" not in l), 0)
    records, current = [], []
    for line in lines[start:]:
        m = ROW_START_RE.match(line)
        # a new record starts with "<n> <Company name>", never with a bare stat number
        if m and not m.group(2)[0].isdigit() and len(m.group(2)) > 3:
            if current:
                records.append(current)
            current = [line]
        elif current:
            current.append(line)
    if current:
        records.append(current)
    return records


def _parse_record(block: list[str]) -> Lead:
    lead = Lead()
    m = ROW_START_RE.match(block[0])
    lead.rank = int(m.group(1))
    name_parts = [m.group(2)]

    body_start = len(block)
    for i, line in enumerate(block[1:], start=1):
        if "·" in line:
            body_start = i
            break
        name_parts.append(line)          # company name wrapped onto a second line
    lead.company = " ".join(p.strip() for p in name_parts).strip()

    # category · address ... spanning however many lines until the tail line
    addr_lines, tail_lines = [], []
    for line in block[body_start:]:
        if not tail_lines and TAIL_RE.match(line) and TAIL_MARK_RE.search(line) and "·" not in line:
            tail_lines.append(line)
        elif tail_lines:
            tail_lines.append(line)
        else:
            addr_lines.append(line)

    blob = " ".join(addr_lines)
    if "·" in blob:
        lead.category, _, addr = blob.partition("·")
        lead.category = lead.category.strip()
        lead.address = re.sub(r"\s+", " ", addr).strip()

    tail = " ".join(tail_lines)
    dm = TAIL_RE.match(tail_lines[0]) if tail_lines else None
    if dm:
        lead.district = dm.group(1).strip()
    lead.locality = _locality(lead.address, lead.district)

    em = EMAIL_RE.search(tail.replace("%20", " "))
    if em:
        lead.email = _clean_email(em.group(0))
    rest = tail[dm.end(1):] if dm else tail
    pm = PHONE_RE.search(rest.split("@")[0] if "@" in rest else rest)
    if pm:
        lead.phone = _clean_phone(pm.group(0))
    for word in ("verified", "generic", "unconfirmed"):
        if word in tail.lower():
            lead.email_confidence = word
            break
    # linkedin slugs get hyphen-wrapped across lines: "company/ashray-real-" + "estate-..."
    joined = re.sub(r"-\s+", "-", tail)
    lm = LINKEDIN_RE.search(joined)
    if lm:
        lead.linkedin = "https://linkedin.com/" + lm.group(0)
    sm = re.search(r"(\d{1,3})\s*$", tail)
    if sm:
        lead.score = int(sm.group(1))
    return lead


def parse_pdf(pdf_path: str) -> list[Lead]:
    leads = [_parse_record(b) for b in _split_records(_raw_lines(pdf_path))]
    return [l for l in leads if l.company]


def mailable(leads: list[Lead]) -> list[Lead]:
    seen, out = set(), []
    for l in sorted(leads, key=lambda x: -x.score):
        if not l.email or "@" not in l.email or l.email in seen:
            continue
        seen.add(l.email)
        out.append(l)
    return out
