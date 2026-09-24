#!/usr/bin/env python3
"""Cosci outreach agent — PDF of builder leads in, personalised emails out.

  python3 outreach.py goa.pdf              # preview only (safe, default)
  python3 outreach.py goa.pdf --send       # actually send
"""
import argparse
import csv
import html as htmllib
import json
import random
import sys
import time
from pathlib import Path

from cosci.compose import compose, load_pitch
from cosci.parse import mailable, parse_pdf
from cosci.send import Mailer, build, credentials
from cosci.store import already_sent, record, suppressed

OUT = Path("out")


def write_leads_csv(leads, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(leads[0].as_dict().keys()))
        w.writeheader()
        for l in leads:
            w.writerow(l.as_dict())


def write_preview(pairs, path):
    cards = []
    for lead, m in pairs:
        cards.append(
            f"<article><header><b>{htmllib.escape(lead.company)}</b>"
            f"<span>{htmllib.escape(m['to'])}</span></header>"
            f"<h3>{htmllib.escape(m['subject'])}</h3>{m['html']}</article>"
        )
    path.write_text(
        "<!doctype html><meta charset=utf-8><title>Outreach preview</title>"
        "<style>body{background:#f6f6f4;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;"
        "margin:0;padding:32px 16px}article{background:#fff;max-width:660px;margin:0 auto 24px;"
        "padding:24px;border-radius:12px;box-shadow:0 1px 3px #0002}header{display:flex;"
        "justify-content:space-between;gap:12px;font-size:13px;color:#666;border-bottom:1px solid #eee;"
        "padding-bottom:10px;margin-bottom:14px}h3{font-size:17px;margin:0 0 16px}</style>"
        f"<h1 style='max-width:660px;margin:0 auto 20px;font-size:20px'>{len(pairs)} emails queued</h1>"
        + "".join(cards)
    )


def main():
    ap = argparse.ArgumentParser(description="Send personalised outreach to builders from a leads PDF.")
    ap.add_argument("pdf", help="the Builder Leads PDF")
    ap.add_argument("--send", action="store_true", help="actually send (default is preview only)")
    ap.add_argument("--limit", type=int, default=0, help="cap how many go out this run")
    ap.add_argument("--only", default="", help="comma-separated emails or company substrings to include")
    ap.add_argument("--delay", default="25-60", help="seconds between sends, e.g. 25-60")
    ap.add_argument("--resend", action="store_true", help="ignore the sent log and mail everyone again")
    ap.add_argument("--test-to", default="", help="send the whole batch to this address instead, to eyeball it")
    ap.add_argument("--pitch", default="templates/pitch.json")
    args = ap.parse_args()

    if not Path(args.pdf).exists():
        sys.exit(f"No such file: {args.pdf}")

    pitch = load_pitch(args.pitch)
    all_leads = parse_pdf(args.pdf)
    leads = mailable(all_leads)
    source = Path(args.pdf).name

    skipped = {}
    if not args.resend:
        done = already_sent()
        leads, before = [l for l in leads if l.email not in done], leads
        skipped["already emailed"] = len(before) - len(leads)
    block = suppressed()
    if block:
        before = leads
        leads = [l for l in leads if l.email not in block and l.email.split("@")[1] not in block]
        skipped["suppressed"] = len(before) - len(leads)
    if args.only:
        needles = [s.strip().lower() for s in args.only.split(",") if s.strip()]
        leads = [l for l in leads if any(n in l.email.lower() or n in l.company.lower() for n in needles)]
    if args.limit:
        leads = leads[: args.limit]

    write_leads_csv(all_leads, OUT / "leads.csv")
    pairs = [(l, compose(l, pitch)) for l in leads]
    write_preview(pairs, OUT / "preview.html")
    (OUT / "queue.json").write_text(json.dumps([m for _, m in pairs], indent=2))

    print(f"{len(all_leads)} leads in {source} · {len(mailable(all_leads))} with an email")
    for reason, n in skipped.items():
        if n:
            print(f"  – {n} skipped ({reason})")
    print(f"{len(pairs)} queued\n")
    for lead, m in pairs:
        print(f"  {lead.company[:38]:<38} {m['to']:<32} {m['subject']}")
    print(f"\nPreview: {(OUT / 'preview.html').resolve()}")

    if not pairs:
        return
    if not args.send:
        print("\nPreview only. Open the preview, then re-run with --send to mail them.")
        return

    if args.test_to:
        print(f"\nTEST RUN — everything goes to {args.test_to}, no builder is contacted.")
        for _, m in pairs:
            m["subject"] = f"[TEST] {m['subject']}"
            m["to"] = args.test_to

    user, pw = credentials()
    lo, _, hi = args.delay.partition("-")
    lo, hi = float(lo), float(hi or lo)
    from_name = f"{pitch['sender']['name']} · {pitch['sender']['company']}".strip(" ·")
    ok = fail = 0
    print(f"\nSending as {user} …")
    with Mailer(user, pw) as mailer:
        for i, (lead, m) in enumerate(pairs, 1):
            try:
                mailer.send(build(m, from_name, user, reply_to=user))
                if not args.test_to:
                    record(m["to"], lead.company, m["subject"], source, "sent")
                ok += 1
                print(f"  [{i}/{len(pairs)}] sent → {m['to']}")
            except Exception as e:
                if not args.test_to:
                    record(m["to"], lead.company, m["subject"], source, "failed", str(e)[:200])
                fail += 1
                print(f"  [{i}/{len(pairs)}] FAILED → {m['to']}: {e}")
            if i < len(pairs):
                wait = random.uniform(lo, hi)
                print(f"        waiting {wait:.0f}s")
                time.sleep(wait)
    print(f"\nDone. {ok} sent, {fail} failed. Log: {(OUT / 'sent_log.csv').resolve()}")


if __name__ == "__main__":
    main()
