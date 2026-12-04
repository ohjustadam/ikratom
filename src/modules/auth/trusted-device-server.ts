import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getClientIp } from "@/lib/rate-limit";
import {
  TRUSTED_DEVICE_COOKIE,
  DEFAULT_TRUST_DAYS,
  MAX_TRUST_DAYS,
  generateDeviceId,
  signTrustedCookie,
  verifyTrustedCookie,
  summarizeUserAgent,
} from "@/lib/trusted-device";

/**
 * Server-only trusted-device helpers ("remember this device for 30 days").
 *
 * Not a "use server" file on purpose: nothing here may be callable from the
 * browser. The callers decide whether the person has just proved a second
 * factor; these helpers only issue, look up and clear the trust.
 *
 * A device counts as verified when ALL of these hold: the signed `td` cookie
 * verifies for THIS user, and a matching trusted_devices row exists and has
 * not expired (30 days by default). Revoking the row on /account/security
 * ends it at once.
 */

export type IssueTrustResult = { ok: true } | { error: string };

/** Insert the row, then set the cookie. Call ONLY right after a verified code. */
export async function issueTrustedDevice(userId: string, days = DEFAULT_TRUST_DAYS): Promise<IssueTrustResult> {
  const span = Math.min(Math.max(Math.round(days), 1), MAX_TRUST_DAYS);
  const expiresAtMs = Date.now() + span * 24 * 60 * 60 * 1000;
  const deviceId = generateDeviceId();

  const cookieValue = signTrustedCookie({ userId, deviceId, expiresAtMs });
  if (!cookieValue) return { error: "Trusted-device signing key not configured." };

  const h = await headers();
  const ip = await getClientIp();
  const supabase = await createClient();
  // Row first, so the cookie is never valid without a backing row.
  const { error } = await supabase.from("trusted_devices").insert({
    user_id: userId,
    device_id: deviceId,
    ua_summary: summarizeUserAgent(h.get("user-agent")),
    ip_seen: ip.slice(0, 64),
    expires_at: new Date(expiresAtMs).toISOString(),
  });
  if (error) return { error: error.message };

  const store = await cookies();
  store.set(TRUSTED_DEVICE_COOKIE, cookieValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: span * 24 * 60 * 60,
    path: "/",
  });
  return { ok: true };
}

/**
 * True when this browser holds a live trusted-device cookie for `userId`
 * backed by a live row. Bumps last_used_at.
 */
export async function isDeviceTrustedFor(userId: string): Promise<boolean> {
  const store = await cookies();
  const payload = verifyTrustedCookie(store.get(TRUSTED_DEVICE_COOKIE)?.value);
  if (!payload || payload.userId !== userId) return false;

  const supabase = await createClient();
  const { data } = await supabase
    .from("trusted_devices")
    .select("id")
    .eq("user_id", userId)
    .eq("device_id", payload.deviceId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (!data) return false;

  // Fire-and-forget: recency for the /account/security list.
  supabase
    .from("trusted_devices")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id)
    .then(() => {});
  return true;
}

/** Forget every trusted device for `userId` and clear this browser's cookie. */
export async function forgetTrustedDevicesFor(userId: string): Promise<void> {
  const supabase = await createClient();
  await supabase.from("trusted_devices").delete().eq("user_id", userId);
  const store = await cookies();
  store.delete(TRUSTED_DEVICE_COOKIE);
}
