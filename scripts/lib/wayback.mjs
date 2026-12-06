/**
 * wayback.mjs — read a public page's saved copy from the Internet Archive when
 * the publisher's bot wall refuses our news reader.
 *
 * WHY (2026-12-06): the DOJ/HHS press release on DEA's temporary 7-OH order sat
 * on iKratom with no text. hhs.gov answers our reader with an Akamai "Access
 * Denied" page, and headless Chromium is fingerprinted too (2026-10-29). We do
 * not disguise the reader to get past a block. The Wayback Machine had already
 * saved the page the same day, and reading a public archive's copy is ordinary
 * library use: keyless, free, attributed to the original source.
 *
 * Only an EXISTING snapshot is read. We never ask the archive to fetch a page
 * on our behalf, so this can't be used to route around a block.
 */

const UA = "Mozilla/5.0 (compatible; iKratom-reader/1.0; +https://www.ikratom.org)";

/**
 * The raw-capture URL for the archive's closest 200 snapshot, or null.
 * `id_` returns the page as captured, without the Wayback toolbar.
 *
 * @param {unknown} json  the body of archive.org/wayback/available
 * @param {string} url    the page that was asked for
 */
export function snapshotFromAvailability(json, url) {
  const s = json?.archived_snapshots?.closest;
  if (!s || s.available !== true || String(s.status) !== "200") return null;
  if (!/^\d{14}$/.test(String(s.timestamp ?? ""))) return null;
  return { timestamp: s.timestamp, rawUrl: `https://web.archive.org/web/${s.timestamp}id_/${url}` };
}

/** Look up the closest saved copy of `url`. Never throws: null when none. */
export async function findSnapshot(url, { fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    return snapshotFromAvailability(await res.json(), url);
  } catch {
    return null;
  }
}

/** The saved copy's HTML, or null. */
export async function fetchSnapshotHtml(url, { fetchImpl = fetch } = {}) {
  const snap = await findSnapshot(url, { fetchImpl });
  if (!snap) return null;
  try {
    const res = await fetchImpl(snap.rawUrl, {
      redirect: "follow",
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const html = (await res.text()).slice(0, 2_000_000);
    return { html, timestamp: snap.timestamp };
  } catch {
    return null;
  }
}
