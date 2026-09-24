"""Gmail SMTP sender."""
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from pathlib import Path

HOST, PORT = "smtp.gmail.com", 587


def load_env(path=".env"):
    p = Path(path)
    if not p.exists():
        return
    for line in p.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        os.environ.setdefault(k.strip(), v.strip().strip("'\""))


def credentials():
    load_env()
    user = os.environ.get("GMAIL_USER", "").strip()
    pw = os.environ.get("GMAIL_APP_PASSWORD", "").replace(" ", "").strip()
    if not user or not pw:
        raise SystemExit(
            "Missing credentials. Copy .env.example to .env and fill in GMAIL_USER "
            "and GMAIL_APP_PASSWORD (a 16-character Google App Password, not your\n"
            "normal password — create one at https://myaccount.google.com/apppasswords)."
        )
    return user, pw


def build(msg_spec, from_name, from_addr, reply_to="") -> EmailMessage:
    m = EmailMessage()
    m["From"] = formataddr((from_name, from_addr))
    m["To"] = msg_spec["to"]
    m["Subject"] = msg_spec["subject"]
    m["Message-ID"] = make_msgid()
    if reply_to:
        m["Reply-To"] = reply_to
    m.set_content(msg_spec["text"])
    m.add_alternative(msg_spec["html"], subtype="html")
    return m


class Mailer:
    """One authenticated SMTP connection reused for the whole batch."""

    def __init__(self, user, password):
        self.user, self.password, self.smtp = user, password, None

    def __enter__(self):
        self.smtp = smtplib.SMTP(HOST, PORT, timeout=30)
        self.smtp.ehlo()
        self.smtp.starttls(context=ssl.create_default_context())
        self.smtp.ehlo()
        self.smtp.login(self.user, self.password)
        return self

    def send(self, message: EmailMessage):
        self.smtp.send_message(message)

    def __exit__(self, *exc):
        try:
            if self.smtp:
                self.smtp.quit()
        except Exception:
            pass
        return False
