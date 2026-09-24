# Cosci Outreach

Drop in a Builder Leads PDF, get personalised cold emails sent to every builder in it.

Two front ends over the same idea:

- **`desktop/`** — an Electron app: import the PDF, read every email before it
  goes, edit the pitch in place, send and watch the log. See `desktop/README.md`.
- **the CLI below** — the same job from a terminal, scriptable.

## One-time setup

1. Turn on 2-Step Verification on your Google account, then create an **App Password**
   at https://myaccount.google.com/apppasswords (pick "Mail"). You get 16 characters.
2. `cp .env.example .env` and paste the app password into `GMAIL_APP_PASSWORD`.
3. Open `templates/pitch.json` and set your `sender` details (phone, website) and
   edit the copy until it sounds like you. This file *is* the pitch — nothing is hardcoded.

## Running it

```bash
python3 outreach.py goa.pdf                    # preview only — nothing is sent
open out/preview.html                          # read every email exactly as it will arrive
python3 outreach.py goa.pdf --test-to you@gmail.com --send   # mail the whole batch to yourself
python3 outreach.py goa.pdf --send             # for real
```

Preview is the default. Nothing leaves your machine without `--send`.

### Useful flags

| flag | what it does |
|---|---|
| `--limit 3` | only mail the first 3 (highest-scoring first) |
| `--only manas,crec` | only leads matching these emails/company names |
| `--delay 60-120` | seconds between sends (default `25-60`) |
| `--test-to ADDR` | send the batch to yourself; nothing is logged, no builder is contacted |
| `--resend` | ignore the sent log and mail everyone again |

## What it produces

- `out/leads.csv` — every lead parsed from the PDF, emailable or not
- `out/preview.html` — the rendered emails
- `out/queue.json` — what would be sent
- `out/sent_log.csv` — an append-only record of every send

## How the personalisation works

Each email is assembled from `templates/pitch.json` using that builder's real company
name, locality, district and business type. The subject line, opener, pitch paragraph,
proof line, CTA and sign-off are each picked from a list by hashing the recipient's
address — so no two builders get the same combination, and re-running produces the
identical email for the same person. Add more variants to any list to widen the pool.

Role addresses (`sales@`, `hr@`, `info@`) get "Hi <Company> team,"; an address that
looks like a person's name gets "Hi <Firstname>,".

## Not emailing someone twice

`out/sent_log.csv` is checked on every run — anyone already mailed is skipped. Put
addresses or whole domains in `suppress.txt` (one per line) to block them permanently;
add anyone who replies "no thanks" there.

## Gmail limits

A normal Gmail account allows roughly 500 recipients a day; Workspace allows ~2000.
The default 25–60s gap between sends keeps a batch looking human. For volumes beyond a
few hundred a day, move to a dedicated sending domain rather than your personal Gmail.
