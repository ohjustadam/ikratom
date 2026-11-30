/**
 * org-watch.mjs — pure helpers for watch-policy-orgs.mjs.
 */
const NEWS_LINK = /\/(news|updates?|press|blog|media|newsroom|latest|alerts?)(-and-updates|-releases|room)?\/?($|[?#])/i;

/** The group's own news / updates / press page, if its homepage links one on the same site. */
export function newsPage(html, base) {
  let host;
  try { host = new URL(base).hostname.replace(/^www\./, ""); } catch { return null; }
  for (const m of String(html ?? "").matchAll(/href="([^"#]+)"/g)) {
    let u;
    try { u = new URL(m[1], base); } catch { continue; }
    if (u.hostname.replace(/^www\./, "") !== host || !/^https?:$/.test(u.protocol)) continue;
    if (NEWS_LINK.test(u.pathname)) return u.href;
  }
  return null;
}
