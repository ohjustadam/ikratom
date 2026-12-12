/**
 * Research-paper submissions (advocate leaders and admins): by URL and by
 * uploaded file.
 *
 * research_papers is anon-readable, so what lands there is published to
 * everyone. Pinned:
 *   - signed-out and plain-member callers are refused before any fetch or
 *     write; submissions are limited to 20 an hour per account;
 *   - a URL must be http(s); tracking parameters are stripped before it is
 *     stored or compared; a paper already on the shelf is returned, not
 *     duplicated;
 *   - the page is fetched only through the SSRF-safe fetcher;
 *   - an upload must sit in the caller's own folder, carry an allowed
 *     extension and real file-signature bytes, or it is deleted again;
 *   - the row carries the expected columns, text capped, and the submission is
 *     audited.
 *
 * The page fetch, DOI lookup and AI enrichment are stubbed: nothing leaves this
 * file. Harness: tests/helpers/write-path.ts.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { world, resetWorld, signIn, signOut, seed, rows, writes, wrote, inserted, rateCallsFor, audited, USER_ID } from "./helpers/write-path";

const net = vi.hoisted(() => ({
  html: null as string | null,
  fetched: [] as string[],
  doi: { abstract: null as string | null, abstract_source: "crossref", authors: [] as string[], journal: null as string | null, publicationYear: null as number | null, publicationDate: null as string | null, pmid: null as string | null, sources_tried: [] as string[] },
  ai: { ok: false } as { ok: boolean; abstract?: string; chars?: number; provider?: string },
}));
vi.mock("@/lib/url-safety", () => ({
  safeFetch: async (url: string) => {
    net.fetched.push(url);
    return net.html === null ? { ok: false, error: "blocked" } : { ok: true, response: new Response(net.html, { status: 200 }) };
  },
}));
vi.mock("@/lib/research-doi-lookup", async (orig) => ({ ...(await orig<object>()), lookupByDoi: async () => net.doi }));
vi.mock("@/lib/research-enrich-ai", () => ({ enrichAbstractFromUrl: async () => net.ai }));

import { submitResearchPaper, submitResearchPaperUpload } from "../src/modules/research/submit-actions";

const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
const EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]);
const PAGE = '<html><head><meta name="citation_title" content="Mitragynine and mood"><meta name="citation_author" content="Doe, J."></head></html>';

beforeEach(() => {
  resetWorld();
  net.html = null;
  net.fetched.length = 0;
  net.ai = { ok: false };
  net.doi = { abstract: null, abstract_source: "crossref", authors: [], journal: null, publicationYear: null, publicationDate: null, pmid: null, sources_tried: [] };
  signIn({ role: "leader" });
});

describe("submitResearchPaper: refused before any fetch or write", () => {
  const url = "https://journal.example.org/paper/1";
  const untouched = () => { expect(net.fetched).toEqual([]); expect(writes()).toEqual([]); };

  it("when signed out, and for a plain member", async () => {
    signOut();
    expect(await submitResearchPaper(url)).toEqual({ ok: false, error: "Not signed in." });
    signIn({ id: "22222222-2222-4222-8222-222222222222", role: "member" });
    expect(await submitResearchPaper(url)).toMatchObject({ ok: false, error: expect.stringMatching(/limited to advocate leaders/) });
    untouched();
  });

  it("past 20 submissions an hour", async () => {
    world.rateAllow = false;
    expect(await submitResearchPaper(url)).toEqual({ ok: false, error: "Too many submissions this hour — slow down." });
    expect(rateCallsFor("research_submit:")).toEqual([{ key: `research_submit:${USER_ID}`, max: 20, windowSeconds: 3600 }]);
    untouched();
  });

  it.each(["javascript:alert(1)", "ftp://x.org/a", "not a url", "https://a.org/with space"])("for %s", async (bad) => {
    expect(await submitResearchPaper(bad)).toEqual({ ok: false, error: "Paste a valid http(s) URL." });
    untouched();
  });
});

describe("submitResearchPaper: the write", () => {
  it("returns the paper already on the shelf instead of writing a second", async () => {
    seed("research_papers", [{ id: "p-1", full_text_url: "https://journal.example.org/paper/1", pdf_url: null }]);
    expect(await submitResearchPaper("https://journal.example.org/paper/1?utm_source=fb&fbclid=abc")).toEqual({ ok: true, paperId: "p-1", isDuplicate: true });
    expect(net.fetched).toEqual([]);
    expect(wrote("research_papers")).toEqual([]);
  });

  it("strips tracking parameters, fetches through the safe fetcher, and stores the scraped fields", async () => {
    net.html = PAGE;
    const out = await submitResearchPaper("  https://journal.example.org/paper/2?utm_source=fb&fbclid=abc  ");
    expect(out).toMatchObject({ ok: true, isDuplicate: false });
    expect(net.fetched).toEqual(["https://journal.example.org/paper/2"]);
    expect(inserted("research_papers")).toMatchObject({
      title: "Mitragynine and mood", full_text_url: "https://journal.example.org/paper/2",
      ingested_via: "leader_submit", submitted_by: USER_ID, is_active: true,
      topics: ["needs_review", "leader_submitted"],
    });
    expect(wrote("research_papers", "insert")[0].actor).toBe("service");
    expect(audited("research.leader_submit")[0].details).toMatchObject({ url: "https://journal.example.org/paper/2", title: "Mitragynine and mood" });
  });

  it("falls back to the URL as title when the page can't be fetched, and caps the title at 500", async () => {
    const long = "https://journal.example.org/" + "a".repeat(600);
    await submitResearchPaper(long);
    expect((inserted("research_papers").title as string).length).toBe(500);
  });

  it("uses the DOI lookup's abstract when the page has none, and says so in the notes", async () => {
    net.html = PAGE.replace("</head>", '<meta name="citation_doi" content="10.1000/xyz123"></head>');
    net.doi = { ...net.doi, abstract: "A".repeat(9000), abstract_source: "crossref" };
    await submitResearchPaper("https://journal.example.org/paper/3");
    const row = inserted("research_papers");
    expect((row.abstract as string).length).toBe(8000);
    expect(row.doi).toBe("10.1000/xyz123");
    expect(row.admin_notes_md).toMatch(/Abstract from crossref via DOI 10\.1000\/xyz123/);
  });

  it("returns an existing paper that has the same DOI", async () => {
    net.html = PAGE.replace("</head>", '<meta name="citation_doi" content="10.1000/xyz123"></head>');
    seed("research_papers", [{ id: "p-doi", doi: "10.1000/xyz123" }]);
    expect(await submitResearchPaper("https://journal.example.org/paper/4")).toEqual({ ok: true, paperId: "p-doi", isDuplicate: true });
    expect(wrote("research_papers")).toEqual([]);
  });

  it("reports a database error and writes no audit row", async () => {
    world.db.failOn["research_papers.insert"] = "boom";
    expect(await submitResearchPaper("https://journal.example.org/paper/5")).toEqual({ ok: false, error: "Couldn't save: boom" });
    expect(world.audits).toEqual([]);
  });
});

describe("submitResearchPaperUpload", () => {
  const path = `${USER_ID}/abc/paper.pdf`;
  const up = (extra: Partial<Parameters<typeof submitResearchPaperUpload>[0]> = {}) =>
    submitResearchPaperUpload({ storagePath: path, filename: "paper.pdf", sizeBytes: 4096, ...extra });

  beforeEach(() => { world.db.files[path] = PDF; });

  it("is refused for signed-out and plain-member callers, and over the hourly limit", async () => {
    signOut();
    expect(await up()).toEqual({ ok: false, error: "Not signed in." });
    signIn({ id: "22222222-2222-4222-8222-222222222222", role: "member" });
    expect(await up()).toMatchObject({ ok: false, error: expect.stringMatching(/limited to advocate leaders/) });
    signOut();
    signIn({ role: "leader" });
    world.rateAllow = false;
    expect(await up()).toEqual({ ok: false, error: "Too many submissions this hour — slow down." });
    expect(writes()).toEqual([]);
  });

  it("refuses a path outside the caller's own folder, before reading or deleting anything", async () => {
    expect(await up({ storagePath: "someone-else/abc/paper.pdf" })).toEqual({ ok: false, error: "Storage path must be in your own folder." });
    expect(world.db.storageRemoved).toEqual([]);
    expect(writes()).toEqual([]);
  });

  it("deletes the upload and refuses a disallowed extension", async () => {
    const out = await up({ filename: "paper.exe", storagePath: `${USER_ID}/abc/paper.exe` });
    expect(out).toMatchObject({ ok: false, error: expect.stringMatching(/\.exe isn't allowed/) });
    expect(world.db.storageRemoved).toEqual([{ bucket: "research-uploads", paths: [`${USER_ID}/abc/paper.exe`] }]);
    expect(wrote("research_papers")).toEqual([]);
  });

  it("deletes the upload when the bytes are not what the extension claims (a renamed executable)", async () => {
    world.db.files[path] = EXE;
    expect(await up()).toMatchObject({ ok: false, error: expect.stringMatching(/Executables are not allowed/) });
    expect(world.db.storageRemoved).toHaveLength(1);
    expect(wrote("research_papers")).toEqual([]);
  });

  it("deletes the upload when it can't be read back", async () => {
    delete world.db.files[path];
    expect(await up()).toEqual({ ok: false, error: "Couldn't read the uploaded file to verify its contents." });
    expect(world.db.storageRemoved).toHaveLength(1);
  });

  it("stores the paper with no signed URL, capped metadata and the upload path, and audits", async () => {
    const out = await up({
      title: "T".repeat(700), authorsCsv: Array.from({ length: 60 }, (_, i) => `Author ${i}`).join(","),
      journal: "J".repeat(300), publicationYear: 2024, abstract: "A".repeat(9000),
    });
    expect(out).toMatchObject({ ok: true, isDuplicate: false });
    const row = inserted("research_papers");
    expect(row).toMatchObject({
      pdf_url: null, uploaded_storage_path: path, ingested_via: "leader_upload", submitted_by: USER_ID,
      topics: ["needs_review", "leader_submitted", "uploaded_pdf"], publication_year: 2024, is_active: true,
    });
    expect((row.title as string).length).toBe(500);
    expect((row.authors as string[]).length).toBe(50);
    expect((row.journal as string).length).toBe(200);
    expect((row.abstract as string).length).toBe(5000);
    expect(audited("research.leader_upload")[0].details).toMatchObject({ storage_path: path, size_bytes: 4096 });
  });

  it("ignores an implausible publication year", async () => {
    await up({ publicationYear: 3024 });
    expect(inserted("research_papers").publication_year).toBeNull();
  });

  it("reports a database error", async () => {
    world.db.failOn["research_papers.insert"] = "boom";
    expect(await up()).toEqual({ ok: false, error: "Couldn't save: boom" });
    expect(rows("research_papers")).toEqual([]);
  });
});
