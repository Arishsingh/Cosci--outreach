"""Sent-log and suppression list, so nobody gets the same email twice."""
import csv
from datetime import datetime
from pathlib import Path

SENT_LOG = Path("out/sent_log.csv")
SUPPRESS = Path("suppress.txt")
FIELDS = ["sent_at", "email", "company", "subject", "source", "status", "detail"]


def already_sent() -> set[str]:
    if not SENT_LOG.exists():
        return set()
    with SENT_LOG.open(newline="") as f:
        return {r["email"].strip().lower() for r in csv.DictReader(f)
                if r.get("status") == "sent" and r.get("email")}


def suppressed() -> set[str]:
    if not SUPPRESS.exists():
        return set()
    out = set()
    for line in SUPPRESS.read_text().splitlines():
        line = line.split("#")[0].strip().lower()
        if line:
            out.add(line)
    return out


def record(email, company, subject, source, status, detail=""):
    SENT_LOG.parent.mkdir(parents=True, exist_ok=True)
    new = not SENT_LOG.exists()
    with SENT_LOG.open("a", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        if new:
            w.writeheader()
        w.writerow({
            "sent_at": datetime.now().isoformat(timespec="seconds"),
            "email": email, "company": company, "subject": subject,
            "source": source, "status": status, "detail": detail,
        })
