"use strict";

const { test, assert, equal, done } = require("./harness");
const { Store, DEFAULTS } = require("../src/store");
const { renderFor, shortName, greetingFor, fill } = require("../src/personalize");
const fs = require("fs");
const os = require("os");
const path = require("path");

const settings = {
  ...DEFAULTS.settings,
  senderName: "Arish Singh",
  senderTitle: "Founder",
  senderCompany: "Cosci",
  website: "cosci.in",
};

const lead = (over = {}) => ({
  company: "Models Construction Private Limited",
  district: "Panaji",
  locality: "Santa Inez",
  category: "Real Estate Builders & Construction Company",
  email: "sales@modelsgoa.com",
  phone: "+919607196373",
  score: 68,
  ...over,
});

test("the legal name is trimmed to what people call them", () => {
  equal(shortName("Models Construction Private Limited"), "Models");
  equal(shortName("Ashray Real Estate Developers"), "Ashray");
  equal(shortName("Linc Property Developers Ltd. Goa", "Panaji"), "Linc");
  equal(shortName("Rajdeep Builders"), "Rajdeep");
});

test("a role address is greeted as the company, a person by name", () => {
  equal(greetingFor(lead()), "Hi Models team,");
  equal(greetingFor(lead({ email: "hr@ashraydevelopers.com", company: "Ashray Real Estate Developers" })), "Hi Ashray team,");
  equal(greetingFor(lead({ email: "priya.nair@modelsgoa.com" })), "Hi Priya,");
});

test("one template, filled in with that builder's own details", () => {
  const mail = renderFor(lead(), settings);
  assert(mail.text.startsWith("Hi Models team,"), mail.text.slice(0, 40));
  assert(mail.text.includes("Santa Inez"), "locality missing");
  assert(mail.subject.includes("Santa Inez"), `subject: ${mail.subject}`);
  assert(!/\{\{/.test(mail.text + mail.subject), "a placeholder went out unresolved");
});

test("an unknown placeholder is left alone rather than blanked", () => {
  equal(fill("Hi {{nope}}", { company: "X" }), "Hi {{nope}}");
});

test("the signature and the opt-out line are attached", () => {
  const mail = renderFor(lead(), settings);
  assert(mail.text.includes("Arish Singh"), "name missing");
  assert(mail.text.includes("Founder, Cosci"), "title missing");
  assert(mail.text.includes("cosci.in"), "website missing");
  assert(mail.text.includes("no thanks"), "opt-out line missing");
});

test("two builders get the same wording but their own details", () => {
  const a = renderFor(lead(), settings);
  const b = renderFor(lead({ email: "hr@ashraydevelopers.com", company: "Ashray Real Estate Developers", locality: "Moikawaddo", district: "Pilern" }), settings);
  assert(a.text !== b.text, "both builders got a byte-identical email");
  assert(a.text.includes("Santa Inez") && b.text.includes("Moikawaddo"), "localities crossed over");
  assert(b.text.startsWith("Hi Ashray team,"), b.text.slice(0, 40));
});

test("editing the body is what changes the email", () => {
  const mail = renderFor(lead(), { ...settings, body: "{{greeting}}\n\nOne line about {{short}}.\n\n{{signature}}" });
  equal(mail.text.split("\n\n")[1], "One line about Models.");
});

test("no blank paragraph is left where a placeholder resolved to nothing", () => {
  const mail = renderFor(lead(), { ...settings, body: "{{greeting}}\n\n{{phone}}\n\nEnd." });
  assert(!/\n{3,}/.test(mail.text), "blank paragraph left behind");
});

test("the HTML part escapes the company name", () => {
  const mail = renderFor(lead({ company: "A & B <Builders>" }), settings);
  assert(mail.html.includes("&amp;") && !mail.html.includes("<Builders>"), "HTML not escaped");
});

// Anyone who used the earlier build has pools on disk, not a body.
test("a message saved by the older pool-based version is carried over", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cosci-mig-"));
  fs.writeFileSync(
    path.join(dir, "cosci-outreach.json"),
    JSON.stringify({
      settings: {
        subjects: ["My own subject for {{short}}"],
        openers: ["My own opener about {{company}}."],
        pitches: ["My own pitch."],
        proofs: [],
        ctas: ["My own ask."],
        signoffs: ["Cheers"],
      },
    })
  );
  const store = new Store(dir);
  equal(store.settings.subject, "My own subject for {{short}}");
  assert(store.settings.body.includes("My own opener about {{company}}."), store.settings.body);
  assert(store.settings.body.includes("My own ask."), "the call to action was lost");
  assert(store.settings.body.includes("Cheers,"), "the sign-off was lost");
  assert(!store.settings.subjects, "the old pools were left behind");
});

done();
