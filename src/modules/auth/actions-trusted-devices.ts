"use server";

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { recordAdminAction } from "@/lib/audit";
import {
  TRUSTED_DEVICE_COOKIE,
  DEFAULT_TRUST_DAYS,
  verifyTrustedCookie,
  summarizeUserAgent,
} from "@/lib/trusted-device";
import { issueTrustedDevice, isDeviceTrustedFor } from "./trusted-device-server";
import { hasMfaBypass } from "./mfa-bypass";

/**
 * "Remember this device for 30 days" (owner, 2026-12-04: for everyone, and it
 * covers admin actions too, not just sign-in).
 *
 * Opt-in after a successful code. While it lasts, this browser skips the
 * code at sign-in AND at the admin/leader 2FA gates (mfa-bypass.ts counts
 * it). Two checks Supabase itself enforces still ask for the code: changing
 * the password and removing an authenticator. Those open the same pop-up.
 */

export async function trustThisDevice(opts?: { days?: number }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };

  // The caller is supposed to invoke this immediately after a successful
  // MFA verify in the same request flow. Defense-in-depth: re-check the
  // session aal so a malicious client can't trust a device without
  // having actually completed MFA.
  // A backup code leaves the session at aal1 but sets the signed bypass
  // cookie, so either proves the second factor.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.currentLevel !== "aal2" && !(await hasMfaBypass())) {
    return { error: "MFA verification required to trust a device." };
  }

  const days = opts?.days ?? DEFAULT_TRUST_DAYS;
  const r = await issueTrustedDevice(user.id, days);
  if ("error" in r) return r;

  const h = await headers();
  await recordAdminAction({
    action: "user.trust_device",
    targetType: "user",
    targetId: user.id,
    details: { ua_summary: summarizeUserAgent(h.get("user-agent")), days },
  });
  return { ok: true };
}

/**
 * Called from the sign-in flow BEFORE redirecting to /login/mfa. True when
 * this browser holds a live trusted-device cookie for the user (see
 * trusted-device-server.ts); the caller then skips the code.
 *
 * Side effect: bumps last_used_at on the matching row.
 */
export async function isCurrentDeviceTrusted(userId: string): Promise<boolean> {
  return isDeviceTrustedFor(userId);
}

export async function listMyTrustedDevices() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from("trusted_devices")
    .select("id, device_id, ua_summary, ip_seen, last_used_at, expires_at, created_at")
    .eq("user_id", user.id)
    .gt("expires_at", new Date().toISOString())
    .order("last_used_at", { ascending: false });

  // Mark which row is the CURRENT device so the UI can label it
  const cookieStore = await cookies();
  const raw = cookieStore.get(TRUSTED_DEVICE_COOKIE)?.value;
  const payload = verifyTrustedCookie(raw);
  const currentDeviceId = payload?.userId === user.id ? payload.deviceId : null;

  return ((data ?? []) as Array<{
    id: string;
    device_id: string;
    ua_summary: string | null;
    ip_seen: string | null;
    last_used_at: string;
    expires_at: string;
    created_at: string;
  }>).map((d) => ({
    ...d,
    is_current: d.device_id === currentDeviceId,
  }));
}

export async function revokeTrustedDevice(rowId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };
  if (!/^[0-9a-f-]{36}$/i.test(rowId)) return { error: "Invalid id." };

  // Look up the row first so we know its device_id (so we can clear
  // the cookie if the user is revoking their CURRENT device).
  const { data: row } = await supabase
    .from("trusted_devices")
    .select("device_id")
    .eq("id", rowId)
    .eq("user_id", user.id)
    .maybeSingle();

  const { error } = await supabase
    .from("trusted_devices")
    .delete()
    .eq("id", rowId)
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  // If they revoked the current device, clear the cookie too
  if (row?.device_id) {
    const cookieStore = await cookies();
    const raw = cookieStore.get(TRUSTED_DEVICE_COOKIE)?.value;
    const payload = verifyTrustedCookie(raw);
    if (payload?.deviceId === row.device_id) {
      cookieStore.delete(TRUSTED_DEVICE_COOKIE);
    }
  }

  await recordAdminAction({
    action: "user.revoke_trusted_device",
    targetType: "user",
    targetId: user.id,
  });
  revalidatePath("/account/security");
  return { ok: true };
}

/**
 * Revoke ALL trusted devices for the current user. "Sign me out
 * everywhere"-flavored. The cookie is also cleared.
 */
export async function revokeAllTrustedDevices() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };
  const { error } = await supabase
    .from("trusted_devices")
    .delete()
    .eq("user_id", user.id);
  if (error) return { error: error.message };

  const cookieStore = await cookies();
  cookieStore.delete(TRUSTED_DEVICE_COOKIE);

  await recordAdminAction({
    action: "user.revoke_all_trusted_devices",
    targetType: "user",
    targetId: user.id,
  });
  revalidatePath("/account/security");
  return { ok: true };
}
