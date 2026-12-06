import { createClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { recordAdminAction } from "@/lib/audit";
import { verifyMfaInline } from "@/modules/auth/actions-mfa";
import { verifyBackupCode } from "@/modules/auth/actions-backup-codes";
import { issueTrustedDevice } from "@/modules/auth/trusted-device-server";

/**
 * POST /api/auth/mfa/step-up — the 2FA pop-up's code check.
 *
 * A route, not a server action, on purpose: the pop-up opens WHILE the
 * refused server action is held by the browser-side interceptor, and Next.js
 * runs server actions one at a time through the router's action queue. A
 * verify sent as a server action would wait behind the held one forever.
 *
 * Body: { kind: "totp" | "backup", code: string, remember: boolean }
 * Reply: { ok: true, remaining?: number } | { error: string }
 *
 * On success the session is aal2 (TOTP) and/or the signed 1-hour bypass
 * cookie is set (both kinds), so replaying the refused action passes the
 * gate. With `remember`, this browser is also remembered for 30 days.
 */

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  // A cross-site form can't set a custom header, and a cross-origin fetch
  // carrying one needs a preflight this route never answers.
  if (request.headers.get("x-ikratom-mfa") !== "1") return json({ error: "Bad request." }, 400);

  let body: { kind?: unknown; code?: unknown; remember?: unknown };
  try {
    body = await request.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const kind = body.kind === "backup" ? "backup" : "totp";
  const code = typeof body.code === "string" ? body.code.slice(0, 32) : "";
  const remember = body.remember === true;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return json({ error: "Your session ended. Sign in again." }, 401);

  if (!(await checkRateLimit(`mfa-stepup:${user.id}`, 10, 600))) {
    return json({ error: "Too many tries. Wait ten minutes, then try again." }, 429);
  }

  let remaining: number | undefined;
  if (kind === "totp") {
    const r = await verifyMfaInline(code);
    if ("error" in r) return json({ error: r.error });
  } else {
    const r = await verifyBackupCode(code);
    if ("error" in r) return json({ error: r.error });
    remaining = r.remaining;
  }

  if (remember) {
    const t = await issueTrustedDevice(user.id);
    // The code was right; a failed "remember" must not undo that.
    if ("ok" in t) {
      await recordAdminAction({
        action: "user.trust_device",
        targetType: "user",
        targetId: user.id,
        details: { via: `step-up:${kind}` },
      });
    }
  }

  return json(remaining === undefined ? { ok: true } : { ok: true, remaining });
}
