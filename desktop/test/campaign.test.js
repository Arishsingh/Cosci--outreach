"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { testAsync, test, assert, equal, done } = require("./harness");

// Stand in for the SMTP connection before anything loads the mailer, so a test
// run can never put mail on the wire.
const nodemailer = require("nodemailer");
const outbox = [];
let failFor = "";
nodemailer.createTransport = () => ({
  sendMail: async (message) => {
    if (message.to === failFor) throw new Error("Invalid login: 535 rejected");
    outbox.push(message);
    return { messageId: `<${outbox.length}@test>` };
  },
  close() {},
  verify: async () => true,
});

const { Store } = require("../src/store");
const { Campaign } = require("../src/campaign");
const { extractLeads, mailable } = require("../src/leads");

function freshStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cosci-"));
  const store = new Store(dir);
  store.updateSettings({
    smtpUser: "me@gmail.com",
    smtpPass: "abcd efgh ijkl mnop",
    senderName: "Arish Singh",
    gapSeconds: 0,
  });
  return store;
}

(async () => {
  const leads = mailable(await extractLeads(path.join(__dirname, "fixtures", "goa.pdf")));

  await testAsync("a batch sends one email per builder", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.setLeads(leads);
    const res = await new Campaign(store, () => {}).start();
    equal(res.sent, 6, "sent count");
    equal(outbox.length, 6, "messages on the wire");
    equal(new Set(outbox.map((m) => m.to)).size, 6, "duplicate recipients");
    assert(outbox.every((m) => m.subject && m.text && m.html), "a message went out incomplete");
  });

  await testAsync("re-running does not email anyone twice", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.setLeads(leads);
    const campaign = new Campaign(store, () => {});
    await campaign.start();
    const second = await campaign.start();
    equal(outbox.length, 6, "second run sent more mail");
    assert(!second.ok && /Nothing queued/.test(second.error), `unexpected: ${second.error}`);
  });

  await testAsync("reset progress puts everyone back in the queue", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.setLeads(leads);
    const campaign = new Campaign(store, () => {});
    await campaign.start();
    store.resetProgress();
    await campaign.start();
    equal(outbox.length, 12, "reset did not re-queue");
  });

  await testAsync("a blocked address is skipped, by name or by domain", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.setLeads(leads);
    store.suppress("hr@ashraydevelopers.com");
    store.suppress("crec.co.in");
    await new Campaign(store, () => {}).start();
    equal(outbox.length, 4, "blocked leads still went out");
    assert(!outbox.some((m) => /ashraydevelopers|crec\.co\.in/.test(m.to)), "a blocked address was mailed");
  });

  await testAsync("a rejected send is recorded and the batch carries on", async () => {
    outbox.length = 0;
    failFor = "sales@crec.co.in";
    const store = freshStore();
    store.setLeads(leads);
    const res = await new Campaign(store, () => {}).start();
    failFor = "";
    equal(res.sent, 5, "sent");
    equal(res.failed, 1, "failed");
    const bad = store.state.leads.find((l) => l.email === "sales@crec.co.in");
    equal(bad.status, "error", "status");
    assert(/App Password/.test(bad.error), `unhelpful error: ${bad.error}`);
  });

  await testAsync("the batch refuses to start without credentials", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.updateSettings({ smtpPass: "" });
    store.setLeads(leads);
    const res = await new Campaign(store, () => {}).start();
    assert(!res.ok && /App Password/.test(res.error), `unexpected: ${res.error}`);
    equal(outbox.length, 0, "it sent anyway");
    equal(res.openAccount, true, "the UI was not told to open the Account dialog");
  });

  await testAsync("the refusal names every missing field in one sentence", async () => {
    const store = freshStore();
    store.updateSettings({ smtpUser: "", smtpPass: "", senderName: "" });
    store.setLeads(leads);
    const res = await new Campaign(store, () => {}).start();
    equal(
      res.error,
      "Still need the Gmail address to send from, your Gmail App Password and your name, which signs every email.",
      "wording"
    );
  });

  await testAsync("an empty message is refused without opening the Account dialog", async () => {
    const store = freshStore();
    store.updateSettings({ body: "  " });
    store.setLeads(leads);
    const res = await new Campaign(store, () => {}).start();
    assert(!res.ok && /message body/.test(res.error), `unexpected: ${res.error}`);
    assert(!res.openAccount, "the message is not an Account problem");
  });

  await testAsync("the per-batch cap is honoured", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.updateSettings({ dailyLimit: 2 });
    store.setLeads(leads);
    await new Campaign(store, () => {}).start();
    equal(outbox.length, 2);
  });

  await testAsync("re-importing keeps who has already been emailed", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.setLeads(leads);
    await new Campaign(store, () => {}).start();
    store.setLeads(leads); // same PDF imported again
    equal(store.state.leads.filter((l) => l.status === "sent").length, 6, "history lost on re-import");
  });

  test("the message and the credentials survive a restart", () => {
    const store = freshStore();
    store.updateSettings({ subject: "A line for {{short}}", body: "{{greeting}}\n\nMy own words." });
    const reopened = new Store(path.dirname(store.file));
    equal(reopened.settings.subject, "A line for {{short}}", "subject lost");
    equal(reopened.settings.body, "{{greeting}}\n\nMy own words.", "body lost");
    equal(reopened.settings.smtpUser, "me@gmail.com", "credentials lost");
  });

  await testAsync("what is in the editor is what goes on the wire", async () => {
    outbox.length = 0;
    const store = freshStore();
    store.updateSettings({ subject: "Hello {{short}}", body: "{{greeting}}\n\nAbout {{locality}}." });
    store.setLeads(leads.slice(0, 2));
    await new Campaign(store, () => {}).start();
    assert(outbox.every((m) => m.subject.startsWith("Hello ")), outbox.map((m) => m.subject).join(" | "));
    assert(outbox.every((m) => /^Hi .+,/.test(m.text)), "greeting missing");
    assert(!outbox.some((m) => /\{\{/.test(m.subject + m.text)), "a placeholder went out unresolved");
  });

  done();
})();
