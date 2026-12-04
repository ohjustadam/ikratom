import { bodyCarriesMfaRequired } from "@/lib/mfa-error";

/**
 * Site-wide 2FA step-up for server actions (owner, 2026-05-16 and again
 * 2026-12-04: "it should automatically bring up the 2fa auth popup … then
 * once auth is complete, page should autoupdate … in any 2fa circumstance
 * for anyone whenever and wherever it is needed").
 *
 * ~180 server actions sit behind a 2FA gate, and before this only three
 * buttons opened the pop-up; the rest printed "Visit /login/mfa". Wiring each
 * button would rot the same way, so this sits under ALL of them instead:
 *
 *   1. Next.js sends every server action as a POST with a `Next-Action`
 *      header through `window.fetch`.
 *   2. We let it through. If the reply is the gate's refusal (the returned
 *      error starts with MFA_REQUIRED_PREFIX), we hold the reply and open the
 *      code pop-up.
 *   3. Code accepted → we send the SAME request again and hand the button the
 *      second reply, so the action simply succeeds. Then the page refreshes.
 *      Closed → the button gets the original refusal and shows it as before.
 *
 * Replaying is safe: a refused action stopped at the gate, before it changed
 * anything. A reply that revalidated the page did change something, so it is
 * never treated as a refusal and passes through untouched (and keeps
 * streaming).
 */

export type StepUp = () => Promise<boolean>;

const ACTION_HEADER = "next-action";

function headerValue(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  if (typeof Headers !== "undefined" && headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const hit = headers.find(([k]) => k.toLowerCase() === name);
    return hit ? hit[1] : null;
  }
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === name) return v;
  return null;
}

/** A Next.js server-action call: POST carrying a Next-Action id. */
export function isServerActionRequest(init: RequestInit | undefined): boolean {
  if (!init || (init.method ?? "GET").toUpperCase() !== "POST") return false;
  return !!headerValue(init.headers, ACTION_HEADER);
}

/** Bodies that can be sent twice. A stream can't, so it is never replayed. */
export function isReplayableBody(body: RequestInit["body"]): boolean {
  if (body == null || typeof body === "string") return true;
  if (typeof FormData !== "undefined" && body instanceof FormData) return true;
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return true;
  if (typeof Blob !== "undefined" && body instanceof Blob) return true;
  return body instanceof ArrayBuffer || ArrayBuffer.isView(body);
}

/** True when a server-action reply is the 2FA gate's refusal. Never consumes `res`. */
export async function isMfaRefusal(res: Response): Promise<boolean> {
  if (!res.ok) return false;
  // A redirect or a revalidation means the action ran: not a refusal.
  if (res.headers.get("x-action-redirect")) return false;
  if (res.headers.get("x-action-revalidated")) return false;
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("text/x-component")) return false;
  return bodyCarriesMfaRequired(await res.clone().text());
}

type Patched = typeof fetch & { __ikMfa?: true };

/**
 * Wrap window.fetch. Returns an uninstall function. Installing twice (a
 * remount, hot reload) is a no-op, so one pop-up ever answers one refusal.
 */
export function installMfaActionInterceptor(opts: {
  stepUp: StepUp;
  afterVerified: () => void;
}): () => void {
  if (typeof window === "undefined") return () => {};
  if ((window.fetch as Patched).__ikMfa) return () => {};

  const raw = window.fetch;
  const send: typeof fetch = (input, init) => raw.call(window, input, init);

  const wrapped: Patched = async (input, init) => {
    const res = await send(input, init);
    if (!isServerActionRequest(init) || !isReplayableBody(init?.body)) return res;

    let refused = false;
    try {
      refused = await isMfaRefusal(res);
    } catch {
      return res;
    }
    if (!refused) return res;

    if (!(await opts.stepUp())) return res;
    const retry = await send(input, init);
    opts.afterVerified();
    return retry;
  };
  wrapped.__ikMfa = true;
  window.fetch = wrapped;

  return () => {
    if (window.fetch === wrapped) window.fetch = raw;
  };
}
