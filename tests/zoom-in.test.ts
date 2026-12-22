import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { atlas, miles, ring } from "../scripts/lib/hot-places.mjs";
import { VERIFIED_VIA } from "../scripts/lib/meeting-autoapprove.mjs";
import { decideFiling } from "../scripts/lib/meeting-file.mjs";
import { agendaDoubt, bodyOf, linkDate, linkScore, linksOf, namesPlace, pageKey, printsDay, robotsRules, walkSite, wikidataSite } from "../scripts/lib/town-site.mjs";

const map = atlas(JSON.parse(readFileSync("scripts/lib/geo/us-governments.json", "utf8")));
const DAY = 86_400_000;

describe("which towns to read (hot-places)", () => {
  it("knows the governments, by the names our tables use", () => {
    expect(map.list.length).toBeGreaterThan(24_000);
    for (const p of ["Everson, WA", "Town of Tisbury, MA", "Dawson County, GA", "St. Charles, IL", "Saint Charles, IL"]) expect(map.find(p)?.state).toBe(p.slice(-2));
    expect(map.find("Hannibal, HI")).toBeNull();
    expect(map.find("Everson")).toBeNull();
    expect(miles(map.find("Lynden, WA"), map.find("Everson, WA"))).toBeLessThan(8);
  });
  const now = Date.parse("2026-12-08");
  it("puts Everson next to read twelve days after Lynden", () => {
    const r = ring(map, [{ place: "Lynden, WA", at: "2026-11-26" }], { now });
    expect(r[0]).toMatchObject({ locality: "Everson, WA", near: "Lynden, WA" });
    expect(r.map((x: { locality: string }) => x.locality)).not.toContain("Lynden, WA");
    expect(Math.max(...r.map((x: { miles: number }) => x.miles))).toBeLessThanOrEqual(25);
  });
  it("lets an old story go cold and prefers the newer, nearer one", () => {
    expect(ring(map, [{ place: "Lynden, WA", at: now - 200 * DAY }], { now })).toEqual([]);
    const r = ring(map, [{ place: "Lynden, WA", at: now - 100 * DAY }, { place: "Bellingham, WA", at: now - DAY }], { now });
    expect(r.find((x) => x.locality === "Ferndale, WA")?.near).toBe("Bellingham, WA");
  });
});

describe("robots.txt is the first word", () => {
  it("stays out of a site closed to every script (CivicWeb)", () => {
    const r = robotsRules("# Blocked Bots\nUser-agent: *\nDisallow: /\n\nUser-agent: 008\nDisallow: /");
    expect(r.allow("/Portal/MeetingTypeList.aspx")).toBe(false);
  });
  it("reads groups, longest match, wildcards and the crawl delay", () => {
    const r = robotsRules("User-agent: Googlebot\nDisallow:\n\nUser-agent: *\nCrawl-delay: 10\nDisallow: /files/\nAllow: /files/agendas/\nDisallow: /*.aspx$\nDisallow: /search?");
    expect(r.delay).toBe(10_000);
    expect([r.allow("/files/budget.pdf"), r.allow("/files/agendas/jan.pdf"), r.allow("/Home.aspx"), r.allow("/Home.aspx?id=1"), r.allow("/search?q=x"), r.allow("/council")]).toEqual([false, true, false, true, false, true]);
  });
  it("follows the group that names us over the one for everybody", () => {
    const r = robotsRules("User-agent: *\nDisallow:\n\nUser-agent: iKratom\nDisallow: /");
    expect(r.allow("/")).toBe(false);
    expect(robotsRules("").allow("/anything")).toBe(true);
  });
});

describe("reading a town's links", () => {
  it("finds the meeting day in words, numbers and file names, and never guesses between two", () => {
    expect(linkDate("City Council Agenda - January 5, 2027")).toBe("2027-01-05");
    expect(linkDate("Agenda", "https://x.gov/files/01-05-2027%20Agenda.pdf")).toBe("2027-01-05");
    expect(linkDate("", "https://x.gov/DocumentCenter/View/12/CC-Agenda-01052027")).toBe("2027-01-05");
    expect(linkDate("Agenda 12.14.26")).toBe("2026-12-14");
    expect(linkDate("Minutes of 12/14/2026 for approval 1/5/2027")).toBeNull();
    expect(linkDate("Agenda packet")).toBeNull();
    expect(linkDate("Ordinance 13/45/2027")).toBeNull();
  });
  it("reads the day from the row when the link only says Agenda", () => {
    const [a, b] = linksOf(`<table><tr><td>December 14, 2026</td><td><a href="/f/1.pdf">Agenda</a></td></tr><tr><td>January 5, 2027</td><td><a href="/f/2.pdf">Agenda</a></td></tr></table>`, "https://x.gov/m");
    expect([linkDate(a.near), linkDate(b.near)]).toEqual(["2026-12-14", "2027-01-05"]);
  });
  it("leaves recordings and pictures alone", () => {
    const at = (href: string) => linksOf(`<a href="${href}">Dec 2 agenda</a>`, "https://x.gov/").length;
    expect([at("/files/Dec%202%20Charter%20Review.MP3"), at("/files/a.mp4?t=1"), at("/files/a.jpg")]).toEqual([0, 0, 0]);
    expect([at("/files/a.pdf"), at("/files/agenda")]).toEqual([1, 1]);
  });
  it("obeys the page's own <base>", () => {
    expect(linksOf(`<base href="https://x.gov/"><a href="gov/a.pdf">Agenda</a>`, "https://x.gov/gov/board.php")[0].url).toBe("https://x.gov/gov/a.pdf");
    expect(linksOf(`<a href="a.pdf">Agenda</a>`, "https://x.gov/gov/board.php")[0].url).toBe("https://x.gov/gov/a.pdf");
  });
  it("follows agendas before parks and pay-my-bill, and one address once", () => {
    expect(linkScore("Agendas & Minutes", "/agendas")).toBeGreaterThan(linkScore("City Council", "/council"));
    expect(linkScore("Utility Billing", "/utility")).toBeLessThanOrEqual(0);
    expect(pageKey("https://www.x.gov/Agendas/?month=1&view=list")).toBe(pageKey("https://x.gov/agendas"));
    expect(pageKey("https://x.gov/a?id=1")).not.toBe(pageKey("https://x.gov/a?id=2"));
  });
});

const AGENDA = "CITY OF EVERSON CITY COUNCIL REGULAR MEETING AGENDA Tuesday, January 12, 2027 7:00 PM Call to Order. New Business: A. Ordinance 900-27, prohibiting the sale of kratom.";
describe("precise enough to publish without a person", () => {
  const ask = { place: "Everson, WA", date: "2027-01-12", body: "City Council" };
  it("passes an agenda that names the place, the day and the body", () => expect(agendaDoubt(AGENDA, ask)).toBeNull());
  it.each([
    ["another town's agenda", AGENDA.replace("EVERSON", "SUMAS"), ask, /name the place/],
    ["another day", AGENDA, { ...ask, date: "2027-01-19" }, /meeting day/],
    ["the same day a year before", AGENDA.replace("2027", "2026"), ask, /meeting day/],
    ["old minutes", `Minutes of the City Council of Everson, January 12, 2027. ${"The council met. ".repeat(40)}`, ask, /minutes/],
    ["a staff memo", "Memo to the City of Everson about kratom, January 12, 2027", ask, /agenda/],
    ["no body", AGENDA, { ...ask, body: null }, /which body/],
  ])("holds back %s", (_n, text, q, why) => expect(agendaDoubt(text, q)).toMatch(why as RegExp));
  it("tells Kansas City from Kansas and the county from the city", () => {
    expect(namesPlace("City of Kansas City, Missouri", "Kansas City, MO")).toBe(true);
    expect(namesPlace("Everson City Hall", "Edmonds, WA")).toBe(false);
    expect(printsDay("Meeting of 1/12/27", "2027-01-12")).toBe(true);
    expect(printsDay("Meeting of 11/12/27", "2027-01-12")).toBe(false);
  });
  it("names the body from the link or the document", () => {
    expect(bodyOf("city-council-agenda", "")).toBe("City Council");
    expect(bodyOf("Agenda", "Dawson County Board of Commissioners Voting Session")).toBe("Board of Commissioners");
    expect(bodyOf("Agenda", "Library friends picnic")).toBeNull();
  });
  it("may be published by the approver, and a revised file is the same meeting", () => {
    expect(Object.keys(VERIFIED_VIA)).toContain("town_site_scan");
    const row = { state: "WA", locality: "Everson, WA", body_name: "City Council", meeting_at: "2027-01-13T03:00:00Z", time_tba: false, agenda_url: "https://x.gov/b.pdf", discovered_via: "town_site_scan" };
    const filed = { ...row, id: "m1", moderation_status: "approved", agenda_url: "https://x.gov/a.pdf" };
    expect(decideFiling([filed], row)).toMatchObject({ action: "dup" });
    expect(decideFiling([{ ...filed, meeting_at: "2027-01-12T20:00:00Z", time_tba: true }], row)).toMatchObject({ action: "update", id: "m1", patch: { time_tba: false } });
    expect(decideFiling([{ ...filed, body_name: "Planning Commission" }], row)).toMatchObject({ action: "insert" });
  });
});

describe("walking one site", () => {
  const page = (html: string) => ({ type: "text/html", body: Buffer.from(html) });
  const site = (files: Record<string, ReturnType<typeof page>>) => {
    const asked: string[] = [];
    return { asked, get: async (url: string) => { asked.push(url); const f = files[url]; return f ? { url, ...f } : { fail: "http-404" }; } };
  };
  const read = async (r: { body: Buffer }) => r.body.toString("utf8").replace(/<[^>]+>/g, " ");
  const opts = { read, from: "2026-11-20", until: "2027-02-01", sleep: async () => {} };
  const HOME = `<a href="/parks">Parks</a><a href="/council/agendas">Agendas</a><a href="https://shop.example.com/agenda">Agenda planner</a>`;
  const LIST = `<table><tr><td>January 12, 2027</td><td><a href="/files/cc.pdf">Agenda</a></td></tr><tr><td>March 3, 2024</td><td><a href="/files/old.pdf">Agenda</a></td></tr></table>`;

  it("goes home, agendas, this month's file, and nowhere else", async () => {
    const s = site({ "https://x.gov/": page(HOME), "https://x.gov/council/agendas": page(LIST), "https://x.gov/files/cc.pdf": { type: "text/plain", body: Buffer.from(AGENDA) } });
    const r = await walkSite("https://x.gov/", { ...opts, get: s.get });
    expect(r).toMatchObject({ status: "ok", latest: "2027-01-12" });
    expect(r.docs).toHaveLength(1);
    expect(r.docs[0]).toMatchObject({ date: "2027-01-12", text: AGENDA });
    expect(s.asked.some((u) => /old\.pdf|shop\.example/.test(u))).toBe(false);
  });
  it("reads a file behind a plain address, and an agenda that is a web page", async () => {
    const s = site({
      "https://x.gov/": page(`<a href="/get.aspx?id=7">City Council Agenda January 12, 2027</a><a href="/meetings/2027-01-05-board-of-supervisors/">Board of Supervisors</a>`),
      "https://x.gov/get.aspx?id=7": { type: "text/plain", body: Buffer.from(AGENDA) },
      "https://x.gov/meetings/2027-01-05-board-of-supervisors/": page("Agenda. Public hearing on an ordinance to regulate kratom."),
    });
    const r = await walkSite("https://x.gov/", { ...opts, get: s.get });
    expect(r).toMatchObject({ status: "ok", agendas: 2, docs: [{ date: "2027-01-12" }], pages: [{ date: "2027-01-05" }] });
  });
  it("opens nothing on a site that says no, or that refuses us", async () => {
    const no = site({ "https://x.gov/robots.txt": { type: "text/plain", body: Buffer.from("User-agent: *\nDisallow: /") }, "https://x.gov/": page(HOME) });
    expect(await walkSite("https://x.gov/", { ...opts, get: no.get })).toMatchObject({ status: "refused", why: "robots" });
    expect(no.asked).toEqual(["https://x.gov/robots.txt"]);
    // The site answers its robots file with an error: we do not take that for a yes.
    const odd = site({ "https://y.gov/": page(HOME) });
    expect(await walkSite("https://y.gov/", { ...opts, get: async (u: string) => (/robots/.test(u) ? { fail: "http-406" } : odd.get(u)) })).toMatchObject({ status: "refused", why: "robots" });
    expect(odd.asked).toEqual([]);
    expect(await walkSite("https://z.gov/", { ...opts, get: async (u: string) => ({ fail: /robots/.test(u) ? "http-404" : "blocked" }) })).toMatchObject({ status: "refused", why: "blocked" });
  });
  it("does not open, or count as readable, files on a portal closed to scripts", async () => {
    const s = site({
      "https://x.gov/": page(`<a href="https://x.civicweb.net/document/9/a.pdf?d=1">City Council Agenda January 12, 2027</a><a href="https://x.civicweb.net/files/a.pdf">Agenda January 12, 2027</a>`),
      "https://x.civicweb.net/robots.txt": { type: "text/plain", body: Buffer.from("User-agent: *\nDisallow: /") },
    });
    expect(await walkSite("https://x.gov/", { ...opts, get: s.get })).toMatchObject({ status: "no-agendas", docs: [] });
    expect(s.asked.filter((u) => /civicweb/.test(u))).toEqual(["https://x.civicweb.net/robots.txt"]);
  });
  it("stops at its page limit", async () => {
    const many = Array.from({ length: 60 }, (_, i) => `<a href="/agenda-${i}">Agenda ${i}</a>`).join("");
    const s = site({ "https://x.gov/": page(many), ...Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`https://x.gov/agenda-${i}`, page("hi")])) });
    expect((await walkSite("https://x.gov/", { ...opts, get: s.get })).visited).toHaveLength(12);
  });
});

describe("official website from Wikidata", () => {
  const answer = (search: object[]) => async (url: string) => (/wbsearch/.test(url) ? { search } : { claims: { P856: [{ rank: "normal", mainsnak: { datavalue: { value: "https://www.cityofkellogg.example/" } } }] } });
  it("takes the one town of that name and state, or nothing", async () => {
    const kellogg = { id: "Q1", label: "Kellogg", description: "city in Shoshone County, Idaho, United States" };
    expect(await wikidataSite("Kellogg, ID", "Idaho", answer([kellogg, { id: "Q2", label: "Kellogg", description: "city in Iowa" }]))).toBe("www.cityofkellogg.example");
    expect(await wikidataSite("Kellogg, ID", "Idaho", answer([kellogg, { ...kellogg, id: "Q3" }]))).toBeNull();
    expect(await wikidataSite("Kellogg, ID", "Idaho", async () => null)).toBeNull();
  });
});

describe("house rules", () => {
  it("sends our own name and never poses as a browser", () => {
    for (const f of ["scripts/lib/town-site.mjs", "scripts/lib/hot-places.mjs", "scripts/lib/hot-places-db.mjs", "scripts/lib/geo/build-governments.mjs"]) expect(readFileSync(f, "utf8")).not.toMatch(/Mozilla|Chrome\/|Safari\//);
  });
});
