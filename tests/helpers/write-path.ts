/**
 * Shared harness for tests of server actions that WRITE members' data.
 *
 * Why this exists (health check, 2026-12-08): 262 logic-layer modules were
 * never loaded by any test, mostly `actions.ts` files, i.e. the mutation
 * surface. Every one of them asks the same five questions, so the questions
 * live here once and each module's test only supplies its own inputs:
 *
 *   1. Is a signed-out or wrong-role caller refused BEFORE any write?
 *   2. Are bad ids and oversized text rejected?
 *   3. Does a user-driven write call the rate limiter?
 *   4. Does an admin mutation call `recordAdminAction`?
 *   5. Does the happy path write the expected table and columns?
 *
 * What it gives a test file:
 *
 *   - `world`: the one fake database, the signed-in user, the rate-limit and
 *     audit recorders. `resetWorld()` in `beforeEach`.
 *   - `signIn({ role, mfa })` / `signOut()`: the caller. Role flags land in a
 *     real `profiles` row, so the REAL `getAdminContext` / `getCreatorContext`
 *     decide admin-ness, exactly as in production. Nothing about roles is faked
 *     at the guard.
 *   - A query builder that records every call (`world.db.calls`) and also
 *     applies it to in-memory rows, so a test can assert both "what was asked"
 *     and "what the table holds afterwards".
 *   - `writes()`, `wrote()`, `rows()`, `seed()`: the assertion helpers.
 *
 * It mocks the infrastructure every action imports (`vi.mock` calls below run
 * when this file is imported, so import it BEFORE the module under test):
 * the Supabase clients, `@supabase/supabase-js`, `@/lib/rate-limit`,
 * `@/lib/audit`, the read-only gate, MFA bypass, `server-only`, and the
 * `next/*` runtime. Module-specific collaborators (moderation, push, mail) are
 * mocked by the test file itself.
 *
 * Nothing here touches the network or a real database, so none of this can
 * reach production. Never use it to stand in for RLS: it proves what the
 * ACTION does, not what Postgres would have refused (tests/rls.test.ts and
 * scripts/rls-pentest.mjs do that).
 */
import { vi } from "vitest";

type Row = Record<string, unknown>;
export type Op = "select" | "insert" | "update" | "upsert" | "delete" | "rpc";
export type Actor = "user" | "service";

export type Call = {
  seq: number;
  actor: Actor;
  table: string;
  op: Op;
  /** insert/upsert rows, update patch, or rpc args. */
  payload?: unknown;
  /** Every filter in call order, e.g. ["eq", "id", "x"]. Unknown ones too. */
  filters: [string, ...unknown[]][];
  /** Columns passed to `.select(cols)`, when present. */
  columns?: string;
};

export type FakeUser = { id: string; email: string | null; created_at: string };
export type Role = "member" | "leader" | "admin" | "owner";
export type Mfa = "verified" | "enrolled" | "none";

type RpcHandler = (args: unknown) => { data?: unknown; error?: { message: string } | null };

// ── Fake database ───────────────────────────────────────────────────────────

class Query {
  private op: Op = "select";
  private payload: unknown;
  private columns: string | undefined;
  private head = false;
  private wantCount = false;
  private returning = false;
  private singleMode: "maybe" | "one" | null = null;
  private maxRows: number | null = null;
  private sort: { col: string; asc: boolean } | null = null;
  private tests: ((r: Row) => boolean)[] = [];
  private filters: Call["filters"] = [];

  constructor(private db: FakeDb, private actor: Actor, private table: string) {
    // Any chain method we do not model (`or`, `contains`, `textSearch`...) is
    // recorded and ignored rather than throwing, so a new filter in an action
    // does not break unrelated tests. Tests that depend on it assert `filters`.
    return new Proxy(this, {
      get(target, prop, receiver) {
        if (typeof prop === "string" && !(prop in target) && prop !== "then") {
          return (...args: unknown[]) => { target.filters.push([prop, ...args]); return receiver; };
        }
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  select(cols?: string, opts?: { count?: string; head?: boolean }) {
    if (this.op === "select") {
      this.columns = cols;
      this.head = !!opts?.head;
      this.wantCount = !!opts?.count;
    } else {
      this.returning = true;
    }
    return this;
  }
  insert(rows: Row | Row[]) { this.op = "insert"; this.payload = rows; return this; }
  upsert(rows: Row | Row[]) { this.op = "upsert"; this.payload = rows; return this; }
  update(patch: Row) { this.op = "update"; this.payload = patch; return this; }
  delete() { this.op = "delete"; return this; }

  private f(name: string, args: unknown[], test: (r: Row) => boolean) {
    this.filters.push([name, ...args]);
    this.tests.push(test);
    return this;
  }
  eq(c: string, v: unknown) { return this.f("eq", [c, v], (r) => r[c] === v); }
  neq(c: string, v: unknown) { return this.f("neq", [c, v], (r) => r[c] !== v); }
  in(c: string, vs: unknown[]) { return this.f("in", [c, vs], (r) => vs.includes(r[c])); }
  is(c: string, v: unknown) { return this.f("is", [c, v], (r) => (v === null ? r[c] == null : r[c] === v)); }
  not(c: string, op: string, v: unknown) {
    return this.f("not", [c, op, v], (r) => (op === "is" && v === null ? r[c] != null : op === "eq" ? r[c] !== v : true));
  }
  gte(c: string, v: unknown) { return this.f("gte", [c, v], (r) => String(r[c]) >= String(v)); }
  gt(c: string, v: unknown) { return this.f("gt", [c, v], (r) => String(r[c]) > String(v)); }
  lte(c: string, v: unknown) { return this.f("lte", [c, v], (r) => String(r[c]) <= String(v)); }
  lt(c: string, v: unknown) { return this.f("lt", [c, v], (r) => String(r[c]) < String(v)); }
  order(col: string, o?: { ascending?: boolean }) { this.sort = { col, asc: o?.ascending !== false }; return this; }
  limit(n: number) { this.maxRows = n; return this; }
  range(from: number, to: number) { this.maxRows = to - from + 1; return this; }
  maybeSingle() { this.singleMode = "maybe"; return this; }
  single() { this.singleMode = "one"; return this; }

  // Awaiting a chain runs it, as supabase-js's builders do.
  then(ok?: ((v: never) => unknown) | null, bad?: ((e: unknown) => unknown) | null): Promise<unknown> {
    return Promise.resolve(this.run()).then(ok as never, bad as never);
  }

  private run() {
    const db = this.db;
    const call: Call = {
      seq: ++db.seq,
      actor: this.actor,
      table: this.table,
      op: this.op,
      payload: this.payload,
      filters: this.filters,
      columns: this.columns,
    };
    db.calls.push(call);

    const failure = db.failOn[`${this.table}.${this.op}`];
    if (failure) return { data: null, error: { message: failure }, count: null };

    const t = (db.tables[this.table] ??= []);
    const match = () => t.filter((r) => this.tests.every((f) => f(r)));

    if (this.op === "insert" || this.op === "upsert") {
      const incoming = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
      const now = new Date().toISOString();
      const added = incoming.map((r) => ({ id: `${this.table}-${++db.seq}`, created_at: now, ...r }));
      t.push(...added);
      return this.shape(this.returning ? added : null);
    }
    if (this.op === "update") {
      const hit = match();
      for (const r of hit) Object.assign(r, this.payload as Row);
      return this.shape(this.returning ? hit.map((r) => ({ ...r })) : null);
    }
    if (this.op === "delete") {
      const hit = match();
      db.tables[this.table] = t.filter((r) => !hit.includes(r));
      return this.shape(this.returning ? hit : null);
    }

    let rows = match();
    if (this.sort) {
      const { col, asc } = this.sort;
      rows = [...rows].sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (asc ? 1 : -1));
    }
    const total = rows.length;
    if (this.maxRows != null) rows = rows.slice(0, this.maxRows);
    if (this.head) return { data: null, error: null, count: total };
    return this.shape(rows.map((r) => ({ ...r })), this.wantCount ? total : undefined);
  }

  private shape(data: Row[] | null, count?: number) {
    if (this.singleMode && data) {
      if (data[0] === undefined) {
        return this.singleMode === "one"
          ? { data: null, error: { message: "JSON object requested, multiple (or no) rows returned" }, count: null }
          : { data: null, error: null, count: null };
      }
      return { data: data[0], error: null, count: null };
    }
    return { data, error: null, count: count ?? null };
  }
}

export class FakeDb {
  tables: Record<string, Row[]> = {};
  calls: Call[] = [];
  seq = 0;
  /** `"table.op"` → the error message that statement returns. */
  failOn: Record<string, string> = {};
  rpcs: Record<string, RpcHandler> = {};
  /** The user the next `auth.getUser()` resolves, set by `signIn`. */
  user: FakeUser | null = null;
  aal: { currentLevel: "aal1" | "aal2"; nextLevel: "aal1" | "aal2" } = { currentLevel: "aal2", nextLevel: "aal2" };
  /** auth.users as `auth.admin.getUserById` sees them: id → email. */
  authUsers: Record<string, string> = {};
  /** Every `auth.admin.*` call (service role only), in order. */
  authCalls: { fn: "getUserById" | "generateLink" | "updateUserById"; args: unknown[] }[] = [];
  /** Storage objects: "path" → bytes, as `storage.from(b).download(path)` sees them. */
  files: Record<string, Uint8Array> = {};
  /** Every storage `remove` (bucket + paths), in order. */
  storageRemoved: { bucket: string; paths: string[] }[] = [];
  /** `auth.admin` function → the error message it returns. */
  authFail: Partial<Record<"getUserById" | "generateLink" | "updateUserById", string>> = {};

  client(actor: Actor) {
    // The returned object outlives this call and needs the db, not its own `this`.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    return {
      from: (table: string) => new Query(db, actor, table) as never,
      rpc: async (name: string, args?: unknown) => {
        db.calls.push({ seq: ++db.seq, actor, table: name, op: "rpc", payload: args, filters: [] });
        const h = db.rpcs[name];
        const out = h ? h(args) : { data: null, error: null };
        return { data: out.data ?? null, error: out.error ?? null };
      },
      auth: {
        getUser: async () => ({ data: { user: actor === "user" ? db.user : null }, error: null }),
        mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: db.aal, error: null }) },
        admin: {
          getUserById: async (id: string) => {
            db.authCalls.push({ fn: "getUserById", args: [id] });
            const email = db.authUsers[id];
            if (db.authFail.getUserById || !email) return { data: { user: null }, error: { message: db.authFail.getUserById ?? "not found" } };
            return { data: { user: { id, email } }, error: null };
          },
          generateLink: async (arg: { email: string }) => {
            db.authCalls.push({ fn: "generateLink", args: [arg] });
            if (db.authFail.generateLink) return { data: null, error: { message: db.authFail.generateLink } };
            return { data: { properties: { hashed_token: "hash123", verification_type: "recovery", action_link: "https://x.test/raw" } }, error: null };
          },
          updateUserById: async (id: string, attrs: unknown) => {
            db.authCalls.push({ fn: "updateUserById", args: [id, attrs] });
            return { data: null, error: db.authFail.updateUserById ? { message: db.authFail.updateUserById } : null };
          },
        },
      },
      storage: {
        from: (bucket: string) => ({
          upload: async () => ({ data: null, error: null }),
          remove: async (paths: string[]) => { db.storageRemoved.push({ bucket, paths }); return { data: null, error: null }; },
          download: async (path: string) => {
            const f = db.files[path];
            return f ? { data: new Blob([f as BlobPart]), error: null } : { data: null, error: { message: "Object not found" } };
          },
        }),
      },
    };
  }
}

// ── The world a test runs in ────────────────────────────────────────────────

export type RateCall = { key: string; max: number; windowSeconds: number };
export type AuditInput = { action: string; targetType?: string; targetId?: string; details?: Record<string, unknown> };

export const world = {
  db: new FakeDb(),
  /** true = every limiter allows; false = every limiter refuses; fn = per key. */
  rateAllow: true as boolean | ((key: string) => boolean),
  rateCalls: [] as RateCall[],
  rateReleased: [] as { key: string; n: number }[],
  /** What `rateLimitUsed(key)` answers: how much of an allowance is already spent. */
  rateUsed: {} as Record<string, number>,
  audits: [] as AuditInput[],
  revalidated: [] as string[],
  /** A message makes `assertNotReadOnly()` refuse, as the emergency brake does. */
  readOnly: null as string | null,
  /** A code entered in the last hour, or a remembered device (mfa-bypass.ts). */
  mfaBypass: false,
  ip: "203.0.113.9",
};

export function resetWorld() {
  world.db = new FakeDb();
  world.rateAllow = true;
  world.rateCalls = [];
  world.rateReleased = [];
  world.rateUsed = {};
  world.audits = [];
  world.revalidated = [];
  world.readOnly = null;
  world.mfaBypass = false;
}

export const USER_ID = "11111111-1111-4111-8111-111111111111";
const ADULT_ACCOUNT = "2025-01-01T00:00:00.000Z";

/**
 * Sign a caller in. `role` sets the flags in a real `profiles` row, so the
 * production guards decide. `mfa`: "verified" = factor enrolled and this
 * session passed it (aal2); "enrolled" = factor enrolled, session still aal1;
 * "none" = no factor. `profile` adds columns (state, created_at, ...).
 */
export function signIn(opts: { id?: string; role?: Role; mfa?: Mfa; email?: string; profile?: Row; createdAt?: string } = {}) {
  const id = opts.id ?? USER_ID;
  const role = opts.role ?? "member";
  const created_at = opts.createdAt ?? ADULT_ACCOUNT;
  world.db.user = { id, email: opts.email ?? `${id.slice(0, 4)}@example.test`, created_at };
  const mfa = opts.mfa ?? "verified";
  world.db.aal = {
    currentLevel: mfa === "verified" ? "aal2" : "aal1",
    nextLevel: mfa === "none" ? "aal1" : "aal2",
  };
  // One profile per id: signing in again as the same user replaces the row.
  world.db.tables.profiles = (world.db.tables.profiles ?? []).filter((p) => p.id !== id);
  world.db.tables.profiles.push({
    id,
    is_owner: role === "owner",
    is_admin: role === "admin" || role === "owner",
    is_advocate_leader: role === "leader",
    created_at,
    ...opts.profile,
  });
  return id;
}

export function signOut() { world.db.user = null; }

/** Grant or revoke one permission for the signed-in user (owner overrides). */
export function grantPermission(userId: string, permission: string, granted = true) {
  seed("user_permissions", [{ user_id: userId, permission, granted }]);
}

// ── Assertion helpers ───────────────────────────────────────────────────────

export function seed(table: string, rows: Row[]) {
  (world.db.tables[table] ??= []).push(...rows.map((r) => ({ ...r })));
}
/** `auth.admin.*` calls, optionally one function. */
export const authCalls = (fn?: "getUserById" | "generateLink" | "updateUserById") =>
  world.db.authCalls.filter((c) => fn === undefined || c.fn === fn);
export const rows = (table: string): Row[] => world.db.tables[table] ?? [];

const WRITE_OPS: Op[] = ["insert", "update", "upsert", "delete"];
/** Every insert, update, upsert and delete issued so far, by anyone. */
export const writes = (): Call[] => world.db.calls.filter((c) => WRITE_OPS.includes(c.op));
/** Writes to one table (and optionally one op). */
export const wrote = (table: string, op?: Op): Call[] =>
  writes().filter((c) => c.table === table && (op === undefined || c.op === op));
/** Calls to a Postgres function. */
export const rpcCalls = (name?: string): Call[] =>
  world.db.calls.filter((c) => c.op === "rpc" && (name === undefined || c.table === name));
/** The single row an insert wrote (first row when several). */
export function inserted(table: string): Row {
  const c = wrote(table, "insert")[0];
  if (!c) throw new Error(`nothing was inserted into ${table}`);
  const p = c.payload;
  return (Array.isArray(p) ? p[0] : p) as Row;
}
/** Rate-limit calls whose key starts with `prefix`. */
export const rateCallsFor = (prefix: string): RateCall[] => world.rateCalls.filter((c) => c.key.startsWith(prefix));
export const audited = (action: string): AuditInput[] => world.audits.filter((a) => a.action === action);

/** A FormData from a plain object; arrays append one entry per item. */
export function form(fields: Record<string, string | string[]>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of Array.isArray(v) ? v : [v]) fd.append(k, x);
  return fd;
}

/** Thrown by the mocked `redirect()`, as Next's own does. */
export class RedirectSignal extends Error {
  constructor(public url: string) { super(`NEXT_REDIRECT ${url}`); }
}
/** Runs a redirecting action and returns where it went (or null if it returned). */
export async function redirectedTo(run: () => Promise<unknown>): Promise<string | null> {
  try { await run(); return null; } catch (e) { if (e instanceof RedirectSignal) return e.url; throw e; }
}

// ── Infrastructure mocks (registered when this file is imported) ────────────

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => world.db.client("user") }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => world.db.client("service") }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => world.db.client("service") }));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: async (key: string, max: number, windowSeconds: number) => {
    world.rateCalls.push({ key, max, windowSeconds });
    return typeof world.rateAllow === "function" ? world.rateAllow(key) : world.rateAllow;
  },
  rateLimitUsed: async (key: string) => world.rateUsed[key] ?? 0,
  releaseRateLimit: async (key: string, n: number) => { world.rateReleased.push({ key, n }); },
  getClientIp: async () => world.ip,
}));
vi.mock("@/lib/audit", () => ({
  recordAdminAction: async (input: AuditInput) => { world.audits.push(input); },
}));
vi.mock("@/lib/read-only-mode", () => ({ assertNotReadOnly: async () => world.readOnly }));
vi.mock("@/modules/auth/mfa-bypass", () => ({ hasMfaBypass: async () => world.mfaBypass }));
vi.mock("next/cache", () => ({
  revalidatePath: (p: string) => { world.revalidated.push(p); },
  revalidateTag: (t: string) => { world.revalidated.push(`tag:${t}`); },
  updateTag: (t: string) => { world.revalidated.push(`tag:${t}`); },
  unstable_cache: (fn: unknown) => fn,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": world.ip }),
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new RedirectSignal(url); },
  notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));
