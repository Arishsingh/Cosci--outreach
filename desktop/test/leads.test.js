"use strict";

const path = require("path");
const { test, testAsync, assert, equal, done } = require("./harness");
const {
  extractLeads, extractFromCsv, mailable, leadsFromInput, nameFromEmail,
  cleanEmail, cleanPhone, localityFrom,
} = require("../src/leads");

const PDF = path.join(__dirname, "fixtures", "goa.pdf");

(async () => {
  const leads = await extractLeads(PDF);

  await testAsync("every row of the table becomes a lead", () => {
    equal(leads.length, 8, "row count");
  });

  await testAsync("the columns land in the right fields", () => {
    const ashray = leads.find((l) => l.company.startsWith("Ashray"));
    equal(ashray.district, "Pilern", "district");
    equal(ashray.locality, "Moikawaddo", "locality");
    equal(ashray.email, "hr@ashraydevelopers.com", "email");
    equal(ashray.phone, "+917774001440", "phone");
    equal(ashray.score, 68, "score");
    equal(ashray.emailConfidence, "verified", "confidence");
  });

  await testAsync("a LinkedIn slug split across two lines is rejoined", () => {
    const ashray = leads.find((l) => l.company.startsWith("Ashray"));
    equal(ashray.linkedin, "https://linkedin.com/company/ashray-real-estate-developers-goa");
  });

  // "Goa 403001" is a wrapped address line, not the district cell — the PIN code
  // is six digits, too short to be a phone number.
  await testAsync("a wrapped address line is not mistaken for the district", () => {
    for (const lead of leads) assert(lead.district !== "Goa", `${lead.company} got district "Goa"`);
    equal(leads.find((l) => l.company.startsWith("Linc")).district, "Panaji");
    equal(leads.find((l) => l.company.startsWith("Models")).locality, "Santa Inez");
  });

  await testAsync("a company name wrapped onto a second line is rejoined", () => {
    assert(
      leads.some((l) => l.company === "Chowgule Real Estate and Construction Company"),
      "Chowgule's name was truncated"
    );
  });

  await testAsync("builders with no email survive the parse but not the send list", () => {
    equal(leads.filter((l) => !l.email).length, 2, "two rows have no email");
    equal(mailable(leads).length, 6, "mailable count");
  });

  await testAsync("the send list is ordered by score", () => {
    const scores = mailable(leads).map((l) => l.score);
    assert(
      scores.every((s, i) => i === 0 || scores[i - 1] >= s),
      `not descending: ${scores.join(",")}`
    );
  });

  test("scraped URL escapes are stripped off addresses", () => {
    equal(cleanEmail("%20inquiry@Manasdevelopers.com"), "inquiry@manasdevelopers.com");
    equal(cleanEmail("mailto:sales@crec.co.in,"), "sales@crec.co.in");
  });

  test("Indian numbers normalise to +91", () => {
    equal(cleanPhone("77740 01440"), "+917774001440");
    equal(cleanPhone("832 246 3533"), "+918322463533");
    equal(cleanPhone("+91 96071 96373"), "+919607196373");
    equal(cleanPhone("403001"), "", "a PIN code is not a phone number");
  });

  test("a landmark is never used as the locality", () => {
    equal(localityFrom("708, next to Central Library, Panaji, Goa", "Panaji"), "Panaji");
    equal(localityFrom("A2/2, Marg, Miramar, Panaji, Goa 403001", "Panaji"), "Miramar");
  });

  test("a CSV export can be imported back", () => {
    const csv = 'company,district,locality,email,phone,score\n"Manas Developers",Panaji,Miramar,inquiry@manasdevelopers.com,+918322463533,68';
    const [lead] = extractFromCsv(csv);
    equal(lead.company, "Manas Developers");
    equal(lead.email, "inquiry@manasdevelopers.com");
    equal(lead.score, 68);
  });

  test("a hand-typed full row keeps every field", () => {
    const [lead] = leadsFromInput({
      email: "  Sales@NewBuilders.IN ",
      company: "New Builders",
      locality: "Mapusa",
      district: "Bardez",
      phone: "98765 43210",
    });
    equal(lead.email, "sales@newbuilders.in", "email not normalised");
    equal(lead.company, "New Builders");
    equal(lead.locality, "Mapusa");
    equal(lead.district, "Bardez");
    equal(lead.phone, "+919876543210");
  });

  test("an address on its own still gets a usable name", () => {
    equal(leadsFromInput({ email: "hr@ashraydevelopers.com" })[0].company, "Ashraydevelopers");
    equal(nameFromEmail("arish.singh@gmail.com"), "Arish Singh", "a free mailbox has no company in it");
  });

  test("one field filled in stands in for the other", () => {
    equal(leadsFromInput({ email: "a@b.com", locality: "Miramar" })[0].district, "Miramar");
    equal(leadsFromInput({ email: "a@b.com", district: "Panaji" })[0].locality, "Panaji");
  });

  test("a pasted list becomes one row each, de-duplicated", () => {
    const leads = leadsFromInput({ email: "a@x.com, b@y.com\nc@z.com; a@x.com" });
    equal(leads.length, 3, "duplicates or separators mishandled");
    equal(leads.map((l) => l.email).join(","), "a@x.com,b@y.com,c@z.com");
  });

  test("an address buried in pasted text is still found", () => {
    const leads = leadsFromInput({ email: "Regards,\nPriya Nair\nSales — priya@builder.in\n+91 98765 43210" });
    equal(leads.length, 1);
    equal(leads[0].email, "priya@builder.in");
  });

  test("junk is rejected rather than added as a broken row", () => {
    equal(leadsFromInput({ email: "not an email" }).length, 0);
    equal(leadsFromInput({ email: "" }).length, 0);
    equal(leadsFromInput({ email: "a@b", company: "Half" }).length, 0, "no TLD");
  });

  done();
})();
