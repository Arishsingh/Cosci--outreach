"""Turn a Lead into a personalised email. Deterministic: same lead, same email."""
import hashlib
import json
import re
from pathlib import Path

ROLE_WORDS = {
    "info", "sales", "admin", "contact", "enquiry", "enquiries", "inquiry", "inquiries",
    "hr", "office", "support", "marketing", "mail", "hello", "care", "crm", "booking",
}
SUFFIXES = (
    "private limited", "pvt ltd", "pvt. ltd.", "ltd.", "ltd", "llp", "inc",
    "real estate developers", "real estate and construction company", "property developers",
    "construction private limited", "developers", "builders", "construction", "real estate",
    "housing", "projects", "group", "and company", "& company",
)


def load_pitch(path="templates/pitch.json") -> dict:
    return json.loads(Path(path).read_text())


PLACE_WORDS = {"goa", "india", "maharashtra", "karnataka", "delhi", "ncr", "mumbai", "pune", "bengaluru"}


def short_name(company: str, district: str = "") -> str:
    """'Models Construction Private Limited' -> 'Models'; 'Linc Property Developers Ltd. Goa' -> 'Linc'."""
    name = re.sub(r"\s+", " ", company).strip()
    # trailing place tags ("... Ltd. Goa") are listing artefacts, not part of the name
    tail_places = PLACE_WORDS | {district.lower()} if district else PLACE_WORDS
    while True:
        tokens = name.split()
        if len(tokens) > 1 and tokens[-1].lower().strip(".,") in tail_places:
            name = " ".join(tokens[:-1]).strip(" ,.-")
        else:
            break
    changed = True
    while changed:
        changed = False
        low = name.lower()
        for suf in SUFFIXES:
            if low.endswith(" " + suf) and len(low) > len(suf) + 1:
                name = name[: -(len(suf) + 1)].strip(" ,.-")
                changed = True
                low = name.lower()
    return name or company


def greeting(lead, pitch) -> str:
    local = lead.email.split("@")[0].lower()
    token = re.split(r"[._\-]", local)[-1] if re.split(r"[._\-]", local) else local
    parts = [p for p in re.split(r"[._\-]", local) if p]
    is_role = any(p in ROLE_WORDS for p in parts) or not parts
    if is_role or any(ch.isdigit() for ch in local):
        return f"Hi {short_name(lead.company, lead.district)} team,"
    name = (parts[0] if len(parts[0]) > 2 else token).capitalize()
    return f"Hi {name},"


def _pick(options: list, lead, salt: str):
    h = hashlib.sha256(f"{lead.email}|{salt}".encode()).hexdigest()
    return options[int(h, 16) % len(options)]


def _vars(lead, pitch) -> dict:
    cat = (lead.category or "real estate developer").lower()
    return {
        "company": lead.company,
        "short": short_name(lead.company, lead.district),
        "district": lead.district or "Goa",
        "locality": lead.locality or lead.district or "Goa",
        "category_phrase": "builders and construction companies" if "builder" in cat else "real estate developers",
        "sender_name": pitch["sender"]["name"],
        "sender_company": pitch["sender"]["company"],
        "sender_title": pitch["sender"]["title"],
    }


def _signature(pitch, v) -> str:
    s = pitch["sender"]
    lines = [f"{s['name']}", f"{s['title']}, {s['company']}".strip(", ")]
    lines += [x for x in (s.get("phone"), s.get("website")) if x]
    return "\n".join(lines)


def compose(lead, pitch) -> dict:
    v = _vars(lead, pitch)
    subject = _pick(pitch["subjects"], lead, "subj").format(**v)
    body = "\n\n".join([
        greeting(lead, pitch),
        _pick(pitch["openers"], lead, "open").format(**v),
        _pick(pitch["pitch"], lead, "pitch").format(**v),
        _pick(pitch["proof"], lead, "proof").format(**v),
        _pick(pitch["cta"], lead, "cta").format(**v),
        f"{_pick(pitch['signoff'], lead, 'sign').format(**v)},",
        _signature(pitch, v),
    ])
    footer = pitch["footer"].format(**v)
    text = f"{body}\n\n--\n{footer}\n"
    paras = "".join(
        f"<p style='margin:0 0 14px'>{p.replace(chr(10), '<br>')}</p>" for p in text.split("\n\n")
    )
    html = (
        "<div style=\"font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;"
        "font-size:15px;line-height:1.55;color:#1a1a1a\">" + paras + "</div>"
    )
    return {"to": lead.email, "subject": subject, "text": text, "html": html}
