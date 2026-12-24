/**
 * News alerts are written from the article, not the headline.
 *
 * Until 2026-12-24 the classifier ran a minute before the article was read, so
 * a Meridian, Idaho, truck driver's story was published as an ordinance adopted
 * by Meridian, Indiana, and Keene's age limit on 7-OH as a rule on natural leaf
 * that "does not address" 7-OH. The article text below is shortened from those.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ALERT_SYSTEM, alertPrompt, articleText, readState, groundSummary, groundPlace, groundedSummary, groundedAdvice, unsupportedFacts, alertBody, headlineOnlyBody, placeText, ARTICLE_CHARS,
} from "../scripts/lib/alert-writer.mjs";
import { datelineState } from "../scripts/lib/news-state.mjs";

const read = (f: string) => readFileSync(path.join(process.cwd(), f), "utf8").replace(/\r\n/g, "\n");
const MADISON = [
  "MADISON COUNTY, Miss. (WLBT) - Madison County supervisors voted unanimously Monday to approve an ordinance banning kratom within the county.",
  "The ordinance prohibits the use, purchase, possession, sale and distribution of kratom. That includes pills, powder, liquids and similar products.",
  "It does not apply to those medically directed by a licensed doctor.",
];
const long = (s: string) => s + " " + "The council will meet again. ".repeat(12);

describe("when an alert may be written", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const fresh = "2026-12-24T11:50:00Z";
  it("waits for a story that has not been read yet", () => {
    expect(readState({ scraped_at: fresh, body_extract_attempts: 0 }, now)).toBe("wait");
    expect(readState({ scraped_at: fresh, body_extract_attempts: 1 }, now)).toBe("wait");
  });
  it("writes from the article once it is there", () => {
    expect(readState({ scraped_at: fresh, body_paragraphs: MADISON, body_extracted_at: fresh }, now)).toBe("read");
  });
  it("stops waiting when the article can't be read, so the story is never lost", () => {
    expect(readState({ scraped_at: fresh, body_extract_attempts: 2 }, now)).toBe("headline");
    expect(readState({ scraped_at: "2026-12-24T06:00:00Z", body_extract_attempts: 0 }, now)).toBe("headline");
    expect(readState({ scraped_at: fresh, body_extracted_at: fresh, body_paragraphs: ["Subscribe to read."] }, now)).toBe("headline");
    expect(readState({ scraped_at: null }, now)).toBe("headline");
  });
});

describe("what the writer is given", () => {
  it("gets the article, in whole paragraphs, under the cap", () => {
    const t = articleText(Array.from({ length: 40 }, (_, i) => `Paragraph ${i} kratom ${"word ".repeat(60)}`));
    expect(t.length).toBeLessThanOrEqual(ARTICLE_CHARS);
    expect(t).toMatch(/^Paragraph 0 /);
    expect(alertPrompt({ title: "T" }, t)).toContain("Article text:\nParagraph 0");
    expect(alertPrompt({ title: "T" }, "")).toContain("only the headline");
  });
  it("is told to say only what the article says", () => {
    expect(ALERT_SYSTEM).toContain("WRITE ONLY WHAT THE ARTICLE SAYS");
    // This line made the AI add "natural leaf" and "does not address 7-OH" to every alert.
    expect(ALERT_SYSTEM).not.toMatch(/ALWAYS distinguish natural leaf/);
  });
});

describe("a page that is not the article", () => {
  const at = "2026-12-24T11:50:00Z";
  const pages = [
    ["Your request was blocked by our bot defense. This page appears when automated or suspicious traffic is detected. ".repeat(3)],
    ["We and our vendors use cookies and similar technologies to collect and share information from website visitors. ".repeat(3)],
    ["Santa returned to the lobby of the hospital on Tuesday, bringing gifts to patients. ".repeat(8)],
  ];
  it("counts as unread, so the headline decides and no text is guessed", () => {
    for (const p of pages) {
      expect(articleText(p)).toBe("");
      expect(readState({ scraped_at: at, body_paragraphs: p, body_extracted_at: at }, Date.parse("2026-12-24T12:00:00Z"))).toBe("headline");
    }
  });
  it("still reads a short article, whatever it calls kratom", () => {
    expect(articleText([long("A mother is urging Congress to act on synthetic kratom after her son died."), "She said products with 7\u2011OH were involved."])).toContain("urging Congress");
  });
});

describe("the Federal Register note", () => {
  const facts = { ok: true, checkedAt: "2026-12-24T00:00:00Z", substances: [
    { key: "leaf", label: "Natural kratom leaf", status: "none", citations: [] },
    { key: "mitragynine", label: "Mitragynine", status: "none", citations: [] },
  ] };
  const s = "Peoria banned synthetic kratom. The article describes a federal ban; per the Federal Register, 7-OH is scheduled only above a threshold.";
  it("is dropped when the article got the federal status right", () => {
    const article = long("Peoria's council banned synthetic kratom. Concentrated 7-OH was restricted by the DEA. Natural kratom stays legal.");
    expect(groundSummary({ summary: s, title: "Peoria bans synthetic kratom", article, facts })).toBe("Peoria banned synthetic kratom.");
  });
  it("stays when the article got it wrong, and a story about an order in the Federal Register is not touched", () => {
    const wrong = long("The village banned kratom. The DEA placed kratom leaf in Schedule I under federal law.");
    const note = "The village banned kratom. The article describes kratom leaf as federally scheduled; per the Federal Register it is not.";
    expect(groundSummary({ summary: note, title: "Village bans kratom", article: wrong, facts })).toBe(note);
    const order = "The order on 7-OH was published in the Federal Register.";
    expect(groundSummary({ summary: order, title: "DEA order on 7-OH", article: long("The 7-OH order was published in the Federal Register."), facts })).toBe(order);
  });
});

describe("what the alert may say", () => {
  const article = long(MADISON.slice(0, 2).join("\n"));
  it("drops a claim about what the rule leaves out when the article makes none", () => {
    const out = groundSummary({
      title: "Madison County bans kratom", article,
      summary: "Madison County supervisors voted to ban natural leaf kratom. The measure does not address synthetic kratom derivatives such as 7‑OH‑enriched products.",
    });
    expect(out).toBe("Madison County supervisors voted to ban kratom.");
  });
  it("keeps an exemption the article reports", () => {
    const out = groundSummary({
      title: "Madison County bans kratom", article: long(MADISON.join("\n")),
      summary: "Supervisors banned kratom. The ban does not apply to people directed by a licensed doctor.",
    });
    expect(out).toContain("does not apply to people directed by a licensed doctor");
  });
  it("keeps leaf and 7-OH where the article has them", () => {
    const keene = long("The ordinance bars the sale of 7-hydroxymitragynine (7-OH) in natural and synthetic forms to anyone under 21.");
    const s = "Keene bars selling 7-OH, natural or synthetic, to anyone under 21.";
    expect(groundSummary({ title: "Keene bans kratom sales to people under 21", article: keene, summary: s })).toBe(s);
  });
  it("drops 7-OH when neither the headline nor the article mentions it", () => {
    expect(groundSummary({ title: "County bans kratom", article, summary: "The county banned kratom. It targets 7-OH shots." })).toBe("The county banned kratom.");
  });
  it("names a place only when the story does", () => {
    expect(groundPlace({ place: "Madison County, MS", title: "", article })).toBe("Madison County, MS");
    expect(groundPlace({ place: "Meridian, IN", title: "Kratom rules change", article })).toBeNull();
    expect(groundPlace({ place: "null", title: "", article })).toBeNull();
  });
  it("says so plainly when the article could not be read", () => {
    expect(alertBody({ summary: "", advocateAction: "Act now", place: null, source: "WLBT" })).toBeNull();
    expect(headlineOnlyBody("WLBT")).toMatch(/only have its headline[\s\S]*\*\*Source:\*\* WLBT/);
  });
});

describe("names and numbers come from the source", () => {
  const title = "A year after Rhode Island legalized kratom, the House speaker wants to ban it again";
  const article = long("The Rhode Island Ethics Commission investigates state Rep. Brian Patrick Kennedy over trips to Indonesia. The law took effect in April. Doctors have recorded 18 overdose deaths since 2017.");
  const item = { title, published_at: "2026-12-22T10:00:00Z", state: "RI" };
  const wrong = "Rhode Island House Speaker David Cicilline has proposed reversing the state's 2024 legalization.";
  const right = "Rhode Island's House speaker wants to ban kratom again. The Ethics Commission is investigating Representative Brian Patrick Kennedy over trips to Indonesia.";
  it("finds an invented name and year", () => {
    expect(unsupportedFacts({ summary: wrong, article, title, publishedAt: item.published_at, state: "RI" }).sort()).toEqual(["2024", "Cicilline", "David"]);
  });
  it("accepts what the source says in a shorter form", () => {
    expect(unsupportedFacts({ summary: right, article, title, state: "RI" })).toEqual([]);
    expect(unsupportedFacts({
      summary: "On December 21, 2026, Governor Kelly Ayotte of New Hampshire followed the Drug Enforcement Administration on 7-hydroxymitragynine (7-OH) and MGM-15.",
      article: "N.H. Gov. Kelly Ayotte signed the order Dec. 21, after the DEA listed MGM 15.", publishedAt: "2026-12-22T00:00:00Z",
    })).toEqual([]);
  });
  it("asks once more, and uses the corrected answer", async () => {
    let asked = "";
    const out = await groundedSummary({ result: { summary: wrong }, item, article, ask: async (p: string) => { asked = p; return { summary: right }; } });
    expect(asked).toMatch(/NOT in the article: .*Cicilline/);
    expect(out).toBe(right);
  });
  it("publishes nothing when the main sentence is still invented, or the second call fails", async () => {
    expect(await groundedSummary({ result: { summary: `${wrong} Doctors have recorded 18 deaths.` }, item, article, ask: async () => ({ summary: wrong }) })).toBe("");
    expect(await groundedSummary({ result: { summary: wrong }, item, article, ask: async () => { throw new Error("429"); } })).toBe("");
  });
  it("drops only the invented sentence when the main one holds", async () => {
    const s = "Rhode Island's House speaker wants to ban kratom again.";
    expect(await groundedSummary({ result: { summary: `${s} The vote is on March 3.` }, item, article, ask: async () => ({ summary: null }) })).toBe(s);
  });
  it("drops advice that names something the article doesn't", () => {
    expect(groundedAdvice({ advice: "Write to Speaker Cicilline.", item, article })).toBeNull();
    expect(groundedAdvice({ advice: "Contact your state representative.", item, article })).toBe("Contact your state representative.");
  });
});

describe("where the story is", () => {
  it("reads the state from the article's dateline", () => {
    expect(datelineState(MADISON)).toBe("MS");
    expect(datelineState(["CLE ELUM, Wash. — The Cle Elum City Council has asked Kittitas County"])).toBe("WA");
    expect(datelineState(["By Staff", "COLUMBUS, Ohio (AP) — Lawmakers"])).toBe("OH");
  });
  it("does not take a state named in passing for a dateline", () => {
    expect(datelineState(["The council in Keene voted. Nashville, Tenn. already has a ban."])).toBeNull();
    expect(datelineState(null)).toBeNull();
  });
  it("looks for the place in the first paragraphs only", () => {
    expect(placeText([...MADISON, "Alabama banned kratom in 2016."])).not.toContain("Alabama");
  });
});

describe("the order of the hourly job", () => {
  const yml = read(".github/workflows/cron-hourly.yml");
  const intake = yml.slice(yml.indexOf("\n  news-intake:"), yml.indexOf("\n  news-enrich:"));
  it("reads new stories before the alert writer runs", () => {
    const at = (s: string) => intake.indexOf(`scripts/${s}.mjs`);
    expect(at("sync-news-rss")).toBeGreaterThan(-1);
    expect(at("resolve-news-urls")).toBeGreaterThan(at("sync-news-rss"));
    expect(at("extract-news-content")).toBeGreaterThan(at("resolve-news-urls"));
    expect(at("classify-news-policy")).toBeGreaterThan(at("extract-news-content"));
  });
  it("the writer uses the article and leaves an unread story for the next run", () => {
    const src = read("scripts/classify-news-policy.mjs");
    expect(src).toMatch(/if \(state === "wait"\) \{[\s\S]{0,160}continue;/);
    expect(src).toContain("alertPrompt(item, article)");
    expect(src).toMatch(/\.select\("[^"]*body_paragraphs[^"]*body_extract_attempts"\)/);
    expect(src).toContain("await groundedSummary({ result, item, article, facts: federalFacts");
    expect(src).not.toMatch(/\$\{result\.summary/);
  });
});

describe("the daily bill lookup", () => {
  it("does not treat our own sync stamp as the bill moving", () => {
    const src = read("scripts/enrich-bill-journey.mjs");
    expect(src).toContain("changedAt: (b) => b.last_action_at");
    expect(src).not.toMatch(/changedAt: \(b\) => b\.last_synced_at/);
  });
});
