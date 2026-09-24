# Cosci Outreach — desktop

An Electron app that reads a Builder Leads PDF and sends a personalised cold
email to every builder in it.

```bash
cd desktop
npm install
npm start
```

## Flow

1. **Add PDF** — the table is read column by column: company, category, address,
   district, locality, phone, email, LinkedIn and score. Builders with no email
   stay on the list (they still have phone numbers) but are never queued. A CSV
   with an `email` column works too.
2. **+ Add builder** — for anyone not in the PDF. Only the email is required;
   fill in the name, locality, district and phone to get the full row, or leave
   them blank and the name is guessed from the domain. Paste several addresses
   at once and each becomes its own row.
3. **Write the email** — one subject, one body, in the right-hand panel. That is
   the only place the wording lives. Underneath it, a live preview shows the
   message as one builder will actually receive it; click any row to switch
   builders.
4. **Send to all** — every builder who has not been emailed yet, one at a time,
   with a jittered gap. The button says how many will go.
5. **Watch the log** — every send, failure and skip is timestamped at the bottom
   of the panel, and the table's status column keeps up in real time. **Stop**
   halts after the email in flight.

Gmail credentials, your signature and the sending pace sit behind the
**Account** button, out of the way of the message. The dialog opens by itself on
first launch, because nothing can send without it.

## Gmail credentials

Google Account → Security → 2-Step Verification → **App passwords**. A normal
account password will not work. Credentials, settings and send history live in
`cosci-outreach.json` inside Electron's userData folder — nothing leaves your
machine except the emails.

**Test connection** checks SMTP. **Send this to myself** puts the real email in
your own inbox before any builder is contacted.

## Personalisation

One template, filled in per builder from what the PDF said about them:

| Placeholder | Becomes |
| --- | --- |
| `{{greeting}}` | "Hi Models team," for `sales@`/`hr@`/`info@`; "Hi Priya," for a personal address |
| `{{company}}` | Full company name |
| `{{short}}` | Trimmed name — "Models Construction Private Limited" → "Models" |
| `{{locality}}` | Neighbourhood from the address (Miramar, Santa Inez…) |
| `{{district}}` | District column |
| `{{categoryphrase}}` | "builders and construction companies" / "real estate developers" |
| `{{signature}}` | Your name, title, company, phone and site from Account |
| `{{sender}}` `{{role}}` `{{sendercompany}}` `{{website}}` `{{myphone}}` | The same details one at a time |

An unknown placeholder is left visible in the preview rather than silently
blanked, so a typo is obvious before you send.

## Not emailing anyone twice

Every send is written to the lead's row. Re-running skips anyone already marked
sent, and re-importing the same PDF keeps that history. **Reset** clears the
marks deliberately. Anyone who replies "no thanks" goes in **Never email** under
Account — an address or a whole domain.

## One batch, not a sequence

This sends a single round. It deliberately does not chase people on a schedule:
without reading your inbox it cannot tell who already replied, and mailing a
builder who has answered is the fastest way to get a domain marked as spam.

## Tests

```bash
npm test
```

Four suites, 49 checks: PDF parsing against the real Goa file, message
rendering, batch sending against a stubbed SMTP server, and a UI suite that
boots the actual app in a hidden window and drives it.
