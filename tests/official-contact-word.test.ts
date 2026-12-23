import { describe, it, expect } from "vitest";
import { isAbout, officialWord, ownPages, readPage } from "../scripts/lib/official-contact-word.mjs";
import { diffContacts, officeSaid, saysNoMore, waitsForYes, withKeptNote } from "../scripts/lib/legislator-contacts.mjs";
import { extractEmails } from "../scripts/lib/roster-emails.mjs";
import { decodeCfEmails } from "../scripts/lib/page-text.mjs";
import { emailFor, pastSession } from "../scripts/lib/official-roster.mjs";

const today = "2026-12-22";

describe("what always waits for the owner's yes", () => {
  const asks = (row: Record<string, string | null>) => diffContacts({ verified_sources_md: null, ...row }, { email: "jwarren@pahouse.net", phone: "717-787-1349", office_address: "Room 223, Irvis Office Building, Harrisburg, PA 17120" }, today);
  it("is a new email for a member who has none, and nothing else", () => {
    expect(asks({ email: null, phone: null, office_address: null }).filter(waitsForYes).map((c) => c.field)).toEqual(["email"]);
  });
  it("counts a contact-page link in the email column as none", () => {
    expect(asks({ email: "https://www.pahouse.com/contact", phone: null, office_address: null }).filter(waitsForYes)).toHaveLength(1);
  });
  it("lets the fix of a misspelled email through", () => {
    const fix = asks({ email: "jwarrren@pahouse.net", phone: null, office_address: null });
    expect(fix.map((c) => c.field)).toContain("email");
    expect(fix.filter(waitsForYes)).toEqual([]);
  });
});

describe("an address with an apostrophe", () => {
  // Markup from malegislature.gov/Legislators/Members/House, 2026-12-22.
  const ma = `<li>James O&#x27;Day <a href="mailto:James.O&#x27;Day@mahouse.gov">James.O&#x27;Day@mahouse.gov</a></li>`;
  it("is read whole, however the page writes the apostrophe", () => {
    expect([...extractEmails(decodeCfEmails(ma)).keys()]).toEqual(["james.o'day@mahouse.gov"]);
    for (const mark of ["'", "&#39;", "&apos;", "&#8217;", "%27", "\u2019"]) {
      expect([...extractEmails(decodeCfEmails(`<a href="mailto:t${mark}wina.nobles@leg.wa.gov">Email</a>`)).keys()]).toEqual(["t'wina.nobles@leg.wa.gov"]);
    }
  });
  it("is given to its owner", () => {
    expect(emailFor("Jim O'Day", decodeCfEmails(ma), "https://malegislature.gov/Legislators/Members/House")).toBe("james.o'day@mahouse.gov");
  });
  it("does not pick up the quotes around an address", () => {
    expect([...extractEmails("var m = 'jane.roe@senate.gov';").keys()]).toEqual(["jane.roe@senate.gov"]);
    expect([...extractEmails(decodeCfEmails("<a href='mailto:jane.roe@senate.gov'>x</a>")).keys()]).toEqual(["jane.roe@senate.gov"]);
  });
});

describe("the office's own page decides a replacement", () => {
  // flsenate.gov/Senators/S23, 2026-12-22: openstates drops the ".web".
  const florida = readPage(decodeCfEmails(`<h2>Senator Danny Burgess</h2><noscript><a href="mailto:burgess.danny.web@flsenate.gov">burgess.danny.web@flsenate.gov</a></noscript> Tallahassee Office 412 Senate Building`));
  const drop = { field: "email", from: "burgess.danny.web@flsenate.gov", to: "burgess.danny@flsenate.gov" };
  it("keeps the address a Florida senator's page prints", () => {
    expect(isAbout(florida, "Danny Burgess")).toBe(true);
    expect(officialWord(drop, florida)).toBe("ours");
  });
  it("lets openstates fix an address the page does not print (the doubled letter)", () => {
    const page = readPage("<h1>Jay DeBoyer</h1> jaydeboyer@house.mi.gov");
    expect(officialWord({ field: "email", from: "jaydeboyerr@house.mi.gov", to: "jaydeboyer@house.mi.gov" }, page)).toBe("theirs");
    expect(officialWord({ field: "email", from: "jaydeboyerr@house.mi.gov", to: "jaydeboyer@house.mi.gov" }, readPage("<h1>Jay DeBoyer</h1>"))).toBe("neither");
  });
  it("reads rooms and phones the way chambers print them", () => {
    const room = (from: string, to: string) => ({ field: "office_address", from: `Room ${from}, x`, to: `Room ${to}, x` });
    expect(officialWord(room("187", "352"), readPage("Joe Picozzi 352 Main Capitol Senate Box 203005"))).toBe("theirs");
    expect(officialWord(room("308", "412"), florida)).toBe("theirs");
    expect(officialWord(room("2229", "2209"), readPage("Minnesota Senate Bldg., Room 2209"))).toBe("theirs");
    expect(officialWord(room("101-G", "116-4"), readPage("Rm. 101G"))).toBe("ours");
    // A bill number is not a room.
    expect(officialWord(room("104", "121"), readPage("Senate Joint Resolution 104. Madison Office: Room 121 South"))).toBe("theirs");
    expect(officialWord({ field: "phone", from: "603-271-3207", to: "603-271-2104" }, readPage("Phone: (603) 271-3207"))).toBe("ours");
  });
  it("keeps ours when the page prints both", () => {
    expect(officialWord(drop, readPage("burgess.danny.web@flsenate.gov burgess.danny@flsenate.gov"))).toBe("ours");
  });
});

describe("which pages are asked", () => {
  it("skips the chamber they left, old sessions, Nevada, Ballotpedia and non-office sites", () => {
    expect(ownPages([
      "https://www.flhouse.gov/Sections/Representatives/details.aspx?MemberId=4874", "https://www.flsenate.gov/Senators/S15",
      "https://www.leg.state.nv.us/App/Legislator/1", "https://ballotpedia.org/X", "https://en.wikipedia.org/wiki/X", null,
    ], "state_senate", 2026)).toEqual(["https://www.flsenate.gov/Senators/S15"]);
    expect(ownPages([
      "https://docs.legis.wisconsin.gov/2021/legislators/senate/2096", "https://docs.legis.wisconsin.gov/2025/legislators/senate/2838", "https://legis.wisconsin.gov/senate/20/feyen",
    ], "state_senate", 2026)).toEqual(["https://legis.wisconsin.gov/senate/20/feyen", "https://docs.legis.wisconsin.gov/2025/legislators/senate/2838"]);
  });
  it("does not read an id as a year", () => {
    expect(pastSession("https://docs.legis.wisconsin.gov/2021/legislators/senate/2096", 2026)).toBe(true);
    expect(pastSession("https://docs.legis.wisconsin.gov/2025/legislators/senate/2838", 2026)).toBe(false);
  });
});

describe("what the office said is remembered on the row", () => {
  const roster = "- Email sen.felzkowski@x.gov → rep.felzkowski@x.gov: printed on https://x.gov/list (check-official-rosters 2026-12-22).";
  it("never undoes an address one of our readers took off an official page", () => {
    const up = { email: "sen.felzkowski@x.gov" };
    expect(diffContacts({ email: "rep.felzkowski@x.gov", verified_sources_md: roster }, up, today)).toEqual([]);
    expect(diffContacts({ email: "crequa@house.idaho.gov", verified_sources_md: "- Email printed on https://l.gov/a/ 2026-12-07: crequa@house.idaho.gov (fill-newcomer-emails)" }, { email: "other@house.idaho.gov" }, today)).toEqual([]);
    // The note is about that address only: a value that changed since is open again.
    expect(diffContacts({ email: "typo@x.gov", verified_sources_md: roster }, up, today)).toHaveLength(1);
  });
  it("goes by the last address read, not one it corrected", () => {
    const day = "- Email james.o'day@mahouse.gov → Day@mahouse.gov: printed on https://m.gov/l (check-official-rosters 2026-12-22).\n- Email Day@mahouse.gov → james.o'day@mahouse.gov: printed on https://m.gov/l (check-official-rosters 2026-12-22).";
    expect(officeSaid(day, "email", "james.o'day@mahouse.gov", today)).toBe(true);
    expect(officeSaid(day, "email", "Day@mahouse.gov", today)).toBe(false);
  });
  it("still fills an empty address", () => {
    expect(diffContacts({ email: null, verified_sources_md: roster }, { email: "sen.felzkowski@x.gov" }, today)).toHaveLength(1);
  });
  it("keeps a confirmed value for 90 days, in one line that is replaced", () => {
    const md = withKeptNote(roster, [{ field: "phone", from: "603-271-3207", url: "https://gc.nh.gov/a" }], today);
    expect(officeSaid(md, "phone", "(603) 271-3207", "2027-01-15")).toBe(true);
    expect(officeSaid(md, "phone", "603-271-3207", "2027-04-01")).toBe(false);
    expect(officeSaid(md, "phone", "603-271-9999", today)).toBe(false);
    const again = withKeptNote(md, [{ field: "email", from: "a@x.gov", url: "https://x.gov" }], "2027-04-01");
    expect(again.match(/^- Kept /gm)).toHaveLength(1);
    expect(again).toContain(roster);
  });
});

describe("an office address that says no more than ours", () => {
  it("does not replace it", () => {
    const ours = "Room 1003, The Capitol 402 S. Monroe St., Tallahassee, FL 32399";
    expect(saysNoMore(ours, "402 S. Monroe St., Tallahassee, FL 32399")).toBe(true);
    expect(saysNoMore("Room 332, House Republican Office", "Room 332, House Minority Office")).toBe(true);
    expect(saysNoMore(ours, "Room 1101, The Capitol")).toBe(false);
    expect(saysNoMore("201 W. Capitol Ave.", "Room 302, 201 W. Capitol Ave.")).toBe(false);
  });
});
