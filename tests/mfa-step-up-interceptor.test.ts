import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  bodyCarriesMfaRequired,
  MFA_REQUIRED_MESSAGE,
  MFA_REQUIRED_PREFIX,
  wasMfaRequired,
} from "@/lib/mfa-error";
import { ADMIN_MFA_ENROLL_MESSAGE, requireMfaForMutation, requireMfaEnrolled } from "@/modules/admin/mfa";
import {
  installMfaActionInterceptor,
  isMfaRefusal,
  isReplayableBody,
  isServerActionRequest,
} from "@/components/auth/mfa-action-interceptor";

// Owner, 2026-12-04: a 2FA refusal opens the code pop-up on the page, for
// every action, and the action finishes once the code is in. These pin the
// contract between the server gates and the browser interceptor.

/** What Next.js sends back for `return { ok: false, error }` from an action. */
function flight(result: unknown, headers: Record<string, string> = {}): Response {
  const body = `0:{"a":"$@1","f":"","b":"build"}\n1:${JSON.stringify(result)}\n`;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/x-component", ...headers },
  });
}

const ACTION_INIT: RequestInit = {
  method: "POST",
  headers: { Accept: "text/x-component", "Next-Action": "abc123" },
  body: '["x"]',
};

describe("the refusal signal", () => {
  it("the gate's refusal carries the prefix in the shape the browser looks for", () => {
    const err = requireMfaForMutation({ isAdmin: true, isOwner: false, aal: "aal1", aalNext: "aal2" });
    expect(err).toBe(MFA_REQUIRED_MESSAGE);
    expect(wasMfaRequired(err)).toBe(true);
    expect(bodyCarriesMfaRequired(JSON.stringify({ ok: false, error: err }))).toBe(true);
    expect(wasMfaRequired(requireMfaEnrolled({ aal: "aal1", aalNext: "aal2" }))).toBe(true);
  });

  it("a remembered device or fresh code passes the gate", () => {
    expect(requireMfaForMutation({ isAdmin: true, isOwner: false, aal: "aal1", aalNext: "aal2", mfaBypass: true })).toBeNull();
  });

  it("no factor at all never opens the code pop-up (nothing to enter)", () => {
    expect(bodyCarriesMfaRequired(JSON.stringify({ error: ADMIN_MFA_ENROLL_MESSAGE }))).toBe(false);
  });

  it("text that only quotes or mentions it does not count", () => {
    expect(bodyCarriesMfaRequired(JSON.stringify({ text: `the "${MFA_REQUIRED_PREFIX}" message` }))).toBe(false);
    expect(bodyCarriesMfaRequired(`${MFA_REQUIRED_PREFIX} appears in prose`)).toBe(false);
    expect(bodyCarriesMfaRequired(JSON.stringify({ text: "two-factor verification required" }))).toBe(false);
  });

  it("the message is written in ONE place: every gate imports the prefix", () => {
    const root = path.resolve(__dirname, "../src");
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== "__tests__") walk(p);
        } else if (/\.(ts|tsx)$/.test(name) && readFileSync(p, "utf8").includes(MFA_REQUIRED_PREFIX)) {
          hits.push(path.relative(root, p).replace(/\\/g, "/"));
        }
      }
    };
    walk(root);
    // Non-vacuity: the scan does see the one file that defines it.
    expect(hits).toContain("lib/mfa-error.ts");
    expect(hits.filter((h) => h !== "lib/mfa-error.ts")).toEqual([]);
  });

  it("only the full-page sign-in sends anyone to /login/mfa; every other prompt is the pop-up", () => {
    const root = path.resolve(__dirname, "../src");
    const hits = new Set<string>();
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) {
          if (name !== "__tests__") walk(p);
        } else if (/\.(ts|tsx)$/.test(name)) {
          for (const line of readFileSync(p, "utf8").split("\n")) {
            const code = line.trim();
            if (/^(\*|\/\/|\/\*)/.test(code)) continue;
            if (code.includes("/login/mfa")) hits.add(path.relative(root, p).replace(/\\/g, "/"));
          }
        }
      }
    };
    walk(root);
    // Non-vacuity: the scan does see the sign-in flow's own step 2.
    expect(hits.has("modules/auth/actions.ts")).toBe(true);
    expect([...hits].filter((h) => h !== "modules/auth/actions.ts")).toEqual([]);
  });
});

describe("request and reply checks", () => {
  it("knows a server-action call", () => {
    expect(isServerActionRequest(ACTION_INIT)).toBe(true);
    expect(isServerActionRequest({ ...ACTION_INIT, headers: new Headers({ "next-action": "x" }) })).toBe(true);
    expect(isServerActionRequest({ ...ACTION_INIT, headers: [["Next-Action", "x"]] })).toBe(true);
    expect(isServerActionRequest({ method: "POST", headers: { "Content-Type": "application/json" } })).toBe(false);
    expect(isServerActionRequest({ headers: { "Next-Action": "x" } })).toBe(false);
    expect(isServerActionRequest(undefined)).toBe(false);
  });

  it("replays only bodies that can be sent twice", () => {
    expect(isReplayableBody('["x"]')).toBe(true);
    expect(isReplayableBody(new FormData())).toBe(true);
    expect(isReplayableBody(undefined)).toBe(true);
    expect(isReplayableBody(new ReadableStream())).toBe(false);
  });

  it("spots a refusal without spending the reply", async () => {
    const res = flight({ ok: false, error: MFA_REQUIRED_MESSAGE });
    expect(await isMfaRefusal(res)).toBe(true);
    expect(res.bodyUsed).toBe(false);
    expect(await res.text()).toContain(MFA_REQUIRED_PREFIX);
  });

  it("an action that ran (revalidated or redirected) is never a refusal", async () => {
    const err = { ok: false, error: MFA_REQUIRED_MESSAGE };
    expect(await isMfaRefusal(flight(err, { "x-action-revalidated": "1" }))).toBe(false);
    expect(await isMfaRefusal(flight(err, { "x-action-redirect": "/x;push" }))).toBe(false);
    expect(await isMfaRefusal(flight({ ok: true }))).toBe(false);
    expect(await isMfaRefusal(new Response("err", { status: 500 }))).toBe(false);
  });
});

describe("installMfaActionInterceptor", () => {
  const realWindow = (globalThis as { window?: unknown }).window;
  afterEach(() => {
    (globalThis as { window?: unknown }).window = realWindow;
  });

  function setup(replies: Response[]) {
    const fetchMock = vi.fn(async () => replies.shift()!);
    const win = { fetch: fetchMock as unknown as typeof fetch };
    (globalThis as { window?: unknown }).window = win;
    return { win, fetchMock };
  }

  it("opens the pop-up, replays the same request, and refreshes the page", async () => {
    const { win, fetchMock } = setup([flight({ ok: false, error: MFA_REQUIRED_MESSAGE }), flight({ ok: true })]);
    const stepUp = vi.fn(async () => true);
    const afterVerified = vi.fn();
    const uninstall = installMfaActionInterceptor({ stepUp, afterVerified });

    const res = await win.fetch("/admin/forum", ACTION_INIT);
    expect(await res.text()).toContain('"ok":true');
    expect(stepUp).toHaveBeenCalledTimes(1);
    expect(afterVerified).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]).toEqual(fetchMock.mock.calls[0]);
    uninstall();
    expect(win.fetch).toBe(fetchMock);
  });

  it("closing the pop-up hands back the original refusal", async () => {
    const { win, fetchMock } = setup([flight({ ok: false, error: MFA_REQUIRED_MESSAGE })]);
    const afterVerified = vi.fn();
    installMfaActionInterceptor({ stepUp: async () => false, afterVerified });

    const res = await win.fetch("/admin/forum", ACTION_INIT);
    expect(await res.text()).toContain(MFA_REQUIRED_PREFIX);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(afterVerified).not.toHaveBeenCalled();
  });

  it("leaves everything else alone", async () => {
    const { win } = setup([flight({ ok: false, error: MFA_REQUIRED_MESSAGE }), flight({ ok: true })]);
    const stepUp = vi.fn(async () => true);
    installMfaActionInterceptor({ stepUp, afterVerified: () => {} });

    // A plain API call, even one whose reply quotes the gate, is not an action.
    await win.fetch("/api/x", { method: "POST", body: "{}" });
    expect(stepUp).not.toHaveBeenCalled();
  });

  it("installs once, so one refusal never opens two pop-ups", () => {
    const { win } = setup([]);
    installMfaActionInterceptor({ stepUp: async () => true, afterVerified: () => {} });
    const first = win.fetch;
    const noop = installMfaActionInterceptor({ stepUp: async () => true, afterVerified: () => {} });
    expect(win.fetch).toBe(first);
    noop();
    expect(win.fetch).toBe(first);
  });
});
