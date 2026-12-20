/**
 * A stand-in for Supabase, used only while taking tutorial screenshots.
 *
 * The site's local dev server talks to this instead of the real project:
 *  - sign-in answers with a made-up member (demo-data.mjs), so no real
 *    member's data can appear in a picture;
 *  - tables in DEMO_TABLES answer with made-up rows;
 *  - every other READ goes to the real project with the public (anon) key, so
 *    bills, officials and news are the same ones any visitor sees;
 *  - every WRITE is swallowed here. Nothing can reach production.
 */
import http from "node:http";
import { demoRpc, demoTables, demoUser, readOnlyRpcs } from "./demo-data.mjs";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,PUT,DELETE,HEAD,OPTIONS",
  "access-control-expose-headers": "content-range",
};

/** Cut-down PostgREST filters: enough for the pages we photograph. */
function applyFilters(rows, params) {
  let out = [...rows];
  for (const [key, raw] of params) {
    if (["select", "order", "limit", "offset", "or", "and", "on_conflict", "columns"].includes(key)) continue;
    const m = raw.match(/^(not\.)?(eq|neq|is|in|gte|gt|lte|lt)\.(.*)$/s);
    if (!m) continue;
    const [, not, op, val] = m;
    const list = op === "in" ? val.replace(/^\(|\)$/g, "").split(",").map((s) => s.replace(/^"|"$/g, "")) : null;
    const test = (r) => {
      const v = r[key];
      if (v === undefined) return true;
      if (op === "is") return val === "null" ? v === null : String(v) === val;
      if (op === "in") return list.includes(String(v));
      if (op === "eq") return String(v) === val;
      if (op === "neq") return String(v) !== val;
      if (v === null) return false;
      if (op === "gte") return String(v) >= val;
      if (op === "gt") return String(v) > val;
      if (op === "lte") return String(v) <= val;
      return String(v) < val;
    };
    out = out.filter((r) => (not ? !test(r) : test(r)));
  }
  const order = params.get("order")?.split(",")[0]?.split(".");
  if (order) {
    const dir = order[1] === "desc" ? -1 : 1;
    out.sort((a, b) => (a[order[0]] > b[order[0]] ? dir : a[order[0]] < b[order[0]] ? -dir : 0));
  }
  const limit = Number(params.get("limit"));
  return limit ? out.slice(0, limit) : out;
}

export function startMock({ port, realUrl, anonKey, role = () => "member", log = () => {} }) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString("utf8");
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object");
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...CORS, ...headers });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(data));
    };
    if (req.method === "OPTIONS") return send(204, null);

    if (url.pathname.startsWith("/auth/v1/")) {
      const signedIn = (req.headers.authorization ?? "").includes("demo-session");
      const user = demoUser(role());
      if (url.pathname.endsWith("/user")) return signedIn ? send(200, user) : send(401, { msg: "no session" });
      if (url.pathname.includes("jwks")) return send(200, { keys: [] });
      if (url.pathname.includes("factors")) return send(200, []);
      return send(200, {});
    }
    if (url.pathname.startsWith("/storage/v1/")) {
      const r = await fetch(realUrl + req.url, { headers: { apikey: anonKey } }).catch(() => null);
      if (!r) return send(502, {});
      res.writeHead(r.status, { "content-type": r.headers.get("content-type") ?? "application/octet-stream", ...CORS });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }

    const rows = (list) => {
      const filtered = applyFilters(list, url.searchParams);
      const range = `${filtered.length ? `0-${filtered.length - 1}` : "*"}/${filtered.length}`;
      if (!single) return send(200, filtered, { "content-range": range });
      return filtered.length ? send(200, filtered[0]) : send(406, { code: "PGRST116", message: "0 rows" });
    };

    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)/)?.[1];
    if (rpc) {
      const readPublic = (path) => fetch(realUrl + path, { headers: { apikey: anonKey, authorization: `Bearer ${anonKey}` } }).then((r) => r.json());
      const mocks = demoRpc(role(), readPublic);
      if (rpc in mocks) {
        const v = typeof mocks[rpc] === "function" ? await mocks[rpc](body ? JSON.parse(body) : {}) : mocks[rpc];
        return send(200, single && Array.isArray(v) ? v[0] : v);
      }
      if (!readOnlyRpcs.has(rpc)) { log(`rpc ${rpc} -> null`); return send(200, null); }
    } else {
      const table = url.pathname.match(/^\/rest\/v1\/(\w+)/)?.[1];
      if (!table) return send(404, {});
      const mocks = demoTables(role());
      if (req.method !== "GET" && req.method !== "HEAD") { log(`write ${req.method} ${table} swallowed`); return send(201, single ? {} : []); }
      if (table in mocks) return rows(mocks[table]);
    }

    // A public read: pass it on with the public key only.
    const headers = { apikey: anonKey, authorization: `Bearer ${anonKey}` };
    for (const h of ["accept", "prefer", "range", "range-unit", "content-type", "accept-profile", "content-profile"]) if (req.headers[h]) headers[h] = req.headers[h];
    const r = await fetch(realUrl + req.url, { method: req.method, headers, body: rpc ? body || "{}" : undefined }).catch((e) => ({ status: 502, text: async () => JSON.stringify({ message: String(e) }), headers: new Headers() }));
    const text = await r.text();
    if (r.status >= 400) log(`${r.status} ${rpc ? `rpc ${rpc}` : url.pathname} ${text.slice(0, 140)}`);
    res.writeHead(r.status, { "content-type": "application/json", ...CORS, ...(r.headers.get("content-range") ? { "content-range": r.headers.get("content-range") } : {}) });
    res.end(req.method === "HEAD" ? undefined : text);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}
