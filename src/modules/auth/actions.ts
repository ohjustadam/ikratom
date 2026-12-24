"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { createClient, getCachedUser } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getDistrictsForAddress } from "@/lib/civic";
import { autoRequestLocalCoverageIfMissing } from "@/lib/local-reps-auto-request";
import { isPasswordPwned } from "@/lib/pwned-passwords";
import { recordSignIn } from "./actions-devices";
import { recordAuthEvent } from "@/lib/auth-events";
import type { AuthResult } from "./types";
import { PENDING_JOIN_COOKIE, joinCodeFromPath, pendingJoinCookieOptions, pendingJoinPath } from "@/lib/pending-join";
import { classifySignUp, isEmailCapacityError } from "./signup-outcome";
import { queueSignupAfterEmailCap } from "./signup-queue";
import { CAPTCHA_FAILED_HINT, CAPTCHA_FAILED_MESSAGE, captchaTokenFrom, isCaptchaError } from "@/lib/captcha";

import { TAG_RESERVED_USERNAMES } from "@/lib/mentions";
import { isStance } from "@/lib/kratom-stance";
import { isKratomFocus } from "@/modules/compose/product-position";
/** Same answer everywhere the Turnstile check fails (src/lib/captcha.ts). */
const CAPTCHA_FAILED = { error: CAPTCHA_FAILED_MESSAGE, hint: CAPTCHA_FAILED_HINT, errorCode: "captcha_failed" } as const;

/**
 * Look up the most recent active campaign for a state and return its slug.
 * Used by post-signin routing when a `landing_state` cookie is present
 * (set by the proxy when the user arrived via an embed widget or shared
 * state-specific link).
 */
async function findBestCampaignForUser(
  supabase: Awaited<ReturnType<typeof createClient>>,
  stateCode: string,
  userCity: string | null,
  userCounty: string | null,
): Promise<string | null> {
  // FED → no state-specific campaign yet; fall back to /campaigns list
  if (stateCode === "FED") return null;

  // Prefer most-local match: if user has city + the state has an active
  // campaign with target_locality matching that city, route there.
  // Then fall back to county, then state-only.
  const cityKey = userCity ? `${userCity}, ${stateCode}` : null;
  const countyKey = userCounty ? `${userCounty}, ${stateCode}` : null;

  // 1. City-specific
  if (cityKey) {
    const { data } = await supabase
      .from("campaigns")
      .select("slug")
      .eq("active", true)
      .eq("state", stateCode)
      .eq("target_locality", cityKey)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return (data as { slug: string }).slug;
  }
  // 2. County-specific
  if (countyKey) {
    const { data } = await supabase
      .from("campaigns")
      .select("slug")
      .eq("active", true)
      .eq("state", stateCode)
      .eq("target_locality", countyKey)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return (data as { slug: string }).slug;
  }
  // 3. State-only (no target_locality)
  const { data } = await supabase
    .from("campaigns")
    .select("slug")
    .eq("active", true)
    .eq("state", stateCode)
    .is("target_locality", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { slug: string } | null)?.slug ?? null;
}

/** Read the landing-state cookie and clear it (one-shot routing). */
async function consumeLandingState(): Promise<string | null> {
  try {
    const c = await cookies();
    const v = c.get("landing_state")?.value;
    if (!v) return null;
    c.delete("landing_state");
    return /^([A-Z]{2}|FED)$/.test(v) ? v : null;
  } catch {
    return null;
  }
}

/** Accepts only same-origin relative paths. Prevents open-redirect. */
function safeRelative(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (!raw.startsWith("/")) return null;
  if (raw.startsWith("//") || raw.startsWith("/\\")) return null;
  if (/[\s\r\n\0]/.test(raw)) return null;
  return raw;
}

/** Sign up a new user with email + password. */
export async function signUp(formData: FormData): Promise<AuthResult> {
  const email = (formData.get("email") as string)?.trim().slice(0, 254);
  const password = formData.get("password") as string;
  const honeypot = (formData.get("website_url") as string) ?? "";
  const elapsedMs = Number(formData.get("form_elapsed_ms")) || 0;

  // ── Anti-bot ────────────────────────────────────────────────────────
  // Honeypot: real users never see this field. If it's filled, it's a bot.
  // Return the same shape as success so the bot can't tell it failed —
  // BUT log the attempt to auth_events so the abuse-signals dashboard
  // can surface bot patterns over time.
  if (honeypot.trim().length > 0) {
    const ip = await getClientIp();
    console.warn("[signup] honeypot triggered", { ip });
    await recordAuthEvent({
      kind: "signup",
      status: "cancelled",
      errorCode: "honeypot_triggered",
      email: email || null,
      ip,
      context: { honeypot_value_length: honeypot.length },
    });
    return { success: true };
  }
  // Timing trap: humans take >2s to read+fill+submit. Bots POST instantly.
  // Skip when elapsedMs is 0 (e.g. progressive enhancement / no JS).
  if (elapsedMs > 0 && elapsedMs < 2000) {
    const ip = await getClientIp();
    console.warn("[signup] timing trap triggered", { elapsedMs, ip });
    await recordAuthEvent({
      kind: "signup",
      status: "cancelled",
      errorCode: "timing_trap_triggered",
      email: email || null,
      ip,
      context: { elapsed_ms: elapsedMs },
    });
    return { success: true };
  }

  if (!email || !password) return { error: "Email and password are required." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Email is invalid." };
  if (password.length < 10) return { error: "Password must be at least 10 characters." };
  if (password.length > 200) return { error: "Password is too long." };

  // Username — required for new signups. Lowercased on the server so
  // user-typed casing doesn't matter; uniqueness check is case-insensitive.
  const usernameRaw = ((formData.get("username") as string) ?? "").trim().toLowerCase();
  if (!usernameRaw) return { error: "Username is required." };
  if (!/^[a-z0-9_]{3,30}$/.test(usernameRaw)) {
    return {
      error:
        "Username must be 3–30 characters, lowercase letters, digits, and underscore only.",
    };
  }
  // Reserved/abusable usernames — block trivially before the DB rejects.
  const RESERVED = new Set(["admin", "root", "owner", "ikratom", "support", "staff", "moderator", "mod", "system", "official", "anonymous", "anon"]);
  if (RESERVED.has(usernameRaw) || TAG_RESERVED_USERNAMES.has(usernameRaw)) return { error: "That username is reserved." };

  // Rate limit: 15 signups per IP per hour. It was 5 until the 2026-11-17 scale
  // audit: a shop event's QR code puts a room of new members on one Wi-Fi
  // address, and the 6th person in the hour was turned away.
  const ip = await getClientIp();
  if (!(await checkRateLimit(`signup:ip:${ip}`, 15, 3600))) {
    return { error: "Too many signup attempts from this network. Try again later." };
  }

  // Block passwords that have appeared in known breaches. Plaintext is
  // never sent to HIBP — see src/lib/pwned-passwords.ts. Fails open on
  // network error, so a HIBP outage doesn't lock signups.
  if (await isPasswordPwned(password)) {
    return {
      error:
        "This password has appeared in a known data breach. Please pick a different one — even if you've never used this account before, attackers will try this password first.",
    };
  }

  const supabase = await createClient();
  // Username reads and the stamp below run as the service role. Someone who
  // has just signed up has no session until they confirm, so as the visitor
  // they are `anon`, and profiles RLS never lets anon read or write a row.
  // Worse, since migration 0310 (2026-11-04) took EXECUTE on is_owner() away
  // from anon, the owner policies make that update ERROR: every new member saw
  // "Couldn't set username: permission denied for function is_owner" after
  // their account had in fact been created, and kept signing up again
  // (member report 2026-11-09). All 7 signups from Nov 5 to Nov 9 hit it.
  const sr = createServiceRoleClient();

  // Staff-looking handles ("ikratom_support", "admin_jane"): the database rule
  // is the authority (migration 0308), and also stops a later change via the API.
  const { data: reserved } = await supabase.rpc("is_reserved_username", { p: usernameRaw });
  if (reserved === true) return { error: "That username is reserved." };

  // Check username uniqueness BEFORE creating the auth user, so we don't
  // end up with an authed account that can't claim its desired handle.
  // Race: two parallel signups for the same username — the unique index
  // is the final guard; whoever lands second gets the friendly error
  // below when the post-signup update fails.
  const { data: existing } = await sr
    .from("profiles")
    .select("id")
    .eq("username", usernameRaw)
    .maybeSingle();
  if (existing) return { error: "That username is already taken." };

  const appUrl = process.env.APP_URL ?? "https://www.ikratom.org";
  const { error, data } = await supabase.auth.signUp({
    email,
    password,
    // Without this Supabase sends the link to the Site URL: the homepage,
    // which ignores ?code= and leaves the person signed out with no message.
    options: { emailRedirectTo: `${appUrl}/auth/callback`, captchaToken: captchaTokenFrom(formData) },
  });
  let kind = classifySignUp({ error, user: data?.user });
  // A real account id only when Supabase made or found an unconfirmed account;
  // for a confirmed address it hands back a stand-in with a random id.
  let realUserId = kind === "created" || kind === "resent" ? data?.user?.id ?? null : null;

  // No confirmation email could go out (a rush used up the hourly cap or the
  // provider's day). Make the account anyway, unconfirmed, and queue its link.
  let queued = false;
  if (kind === "capacity") {
    const q = await queueSignupAfterEmailCap(sr, { email, password });
    if (!q.ok) {
      console.error("[signup] queue after email cap failed:", q.error);
    } else {
      queued = true;
      realUserId = q.userId;
      kind = q.userId ? "created" : "resent";
    }
  }

  await recordAuthEvent({
    kind: "signup", provider: "password",
    status: error && !queued ? "fail" : "ok",
    errorCode: error ? error.code ?? "signup_error" : null,
    errorMessage: error?.message,
    userId: realUserId,
    email, ip: ip ?? null,
    context: { outcome: queued ? "queued" : kind },
  });

  if (kind === "capacity") {
    return {
      error: "We're getting a lot of signups right now and couldn't create your account. Please try again in a few minutes.",
      errorCode: "email_capacity",
    };
  }

  if (kind === "error") {
    if (isCaptchaError(error?.message)) return CAPTCHA_FAILED;
    return { error: error?.message || "We couldn't create the account. Try again in a minute." };
  }

  if (kind === "existing_confirmed") {
    // Email-enumeration defense: the form answers exactly as it does for a new
    // account, so nobody learns which addresses are registered. The owner of
    // the address gets a heads-up instead, so a member who forgot they had an
    // account is not left waiting for a confirmation that never comes.
    console.warn("[signup] existing account", { email_hash: hashForLog(email) });
    if (await checkRateLimit(`signup-notice:email:${email.toLowerCase()}`, 1, 86400)) {
      await sendExistingAccountNotice(email, appUrl);
    }
    return { success: true };
  }

  // "wait" and "resent" are an address with an unconfirmed account. A link is
  // in their inbox (sent now, or under a minute ago), and the form says to use
  // the newest one. The password typed this time is NOT applied, because
  // Supabase keeps the first one; the form's hint says so.

  // Came from a group invite? Remember it, so confirming the email lands
  // them in the group instead of on the default page (lib/pending-join.ts).
  const joinCode = joinCodeFromPath(formData.get("redirect") as string | null);
  if (joinCode) (await cookies()).set(PENDING_JOIN_COOKIE, joinCode, pendingJoinCookieOptions);

  if (kind === "created" && realUserId) {
    // The on_auth_user_created trigger has now inserted a profile row for
    // this user. Stamp the username on it. If the unique index trips
    // (race), surface a clean error.
    const { data: stamped, error: updateErr } = await sr
      .from("profiles")
      .update({ username: usernameRaw })
      .eq("id", realUserId)
      .select("id");
    if (updateErr) {
      // 23505 = unique violation
      if ((updateErr as { code?: string }).code === "23505") {
        return { error: "That username was taken just now. Try another." };
      }
      // Don't roll back the auth user — they can pick a username on
      // first profile save. Surface the error so they know.
      return { error: `Couldn't set username: ${updateErr.message}` };
    }
    if (!stamped?.length) console.warn("[signup] username stamp matched no profile row");
  }

  if (realUserId) {
    // Invite-redemption link. If the prospect landed via a friend's
    // /i/CODE link, proxy.ts wrote the code into the invite_ref
    // cookie. Call the SECURITY DEFINER RPC to:
    //   - validate the code → find inviter
    //   - insert a row into invite_redemptions (signed_up_at = now)
    //   - mirror onto profiles.referrer_id
    // Best-effort: any failure (bad code, self-invite, etc.) is
    // non-fatal. We don't want a flaky invite to block legit signups.
    try {
      const cookieJar = await cookies();
      const inviteCode = cookieJar.get("invite_ref")?.value;
      if (inviteCode) {
        // Service role, not the visitor's session: the RPC is locked to
        // service_role (mig 0267) so nobody can record fake redemptions for an
        // arbitrary invitee. realUserId comes from auth.signUp, not the client.
        await sr.rpc("record_invite_redemption", {
          p_invitee: realUserId,
          p_invite_code: inviteCode,
        });
        // Clear the cookie so we don't double-record on a later
        // re-signup edge case.
        cookieJar.set("invite_ref", "", { maxAge: 0, path: "/" });
      }
    } catch (e) {
      console.warn("[signup] invite redemption failed:", e);
    }
  }

  // A session means email confirmation is OFF (the surge switch in
  // private/SCALE_READINESS.md): the member is signed in already.
  if (data?.session) return { success: true, signedIn: true };
  return queued ? { success: true, queued: true } : { success: true };
}

/**
 * Best-effort heads-up to the owner of an address that already has a confirmed
 * account. No-op if Resend isn't configured.
 */
async function sendExistingAccountNotice(email: string, appUrl: string): Promise<void> {
  if (!process.env.RESEND_API_KEY) return;
  try {
    await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `${process.env.RESEND_FROM_NAME ?? "iKratom"} <${process.env.RESEND_FROM_EMAIL ?? "no-reply@ikratom.org"}>`,
        to: email,
        subject: "You already have an iKratom account",
        html: `<p>Hi,</p>
<p>Someone just tried to create a new iKratom account with this email, but your address already has one.</p>
<p>If that was you, just sign in:</p>
<p style="text-align:center;margin:32px 0"><a href="${appUrl}/login" style="display:inline-block;background:#10b981;color:#0a0a0a;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold">Sign in →</a></p>
<p>Forgot your password? <a href="${appUrl}/forgot">${appUrl}/forgot</a></p>
<p style="color:#666;font-size:12px">If it wasn't you, no action needed. We didn't reveal that your email is registered, and we didn't change anything on your account.</p>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error("[signup] heads-up email failed:", e);
  }
}

function hashForLog(s: string): string {
  // Lightweight non-crypto hash for logs only. We never need to reverse
  // it; we just want to correlate signup attempts without storing the
  // actual email.
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h).toString(16);
}

/** Sign in. Redirects on success. */
export async function signIn(formData: FormData): Promise<AuthResult> {
  const email = (formData.get("email") as string)?.trim().slice(0, 254);
  const password = formData.get("password") as string;
  const redirectTo = formData.get("redirect") as string;

  if (!email || !password) return { error: "Email and password are required." };

  // Rate limits: 20 attempts per IP per 5 min, AND 10 per email per 5 min
  const ip = await getClientIp();
  if (!(await checkRateLimit(`signin:ip:${ip}`, 20, 300))) {
    return { error: "Too many sign-in attempts from this network. Try again in a few minutes." };
  }
  if (!(await checkRateLimit(`signin:email:${email.toLowerCase()}`, 10, 300))) {
    return { error: "Too many sign-in attempts for this email. Try again in a few minutes." };
  }

  const supabase = await createClient();
  const { error, data } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: captchaTokenFrom(formData) },
  });
  if (error) {
    await recordAuthEvent({
      kind: "login", provider: "password", status: "fail",
      errorCode: error.code ?? "invalid_credentials",
      errorMessage: error.message,
      email, ip: ip ?? null,
    });
    // Map Supabase's generic error messages to user-friendly explanations.
    // Balance: we want to help legit users (who fat-fingered their password,
    // never confirmed their email, etc.) without enabling email-enumeration
    // attacks where an attacker probes a list of emails to discover which
    // ones exist. The trade-off here: we tell users about the "needs email
    // confirmation" state (which they can verify themselves), but leave
    // "wrong password" vs "no such account" intentionally ambiguous.
    const msg = error.message?.toLowerCase() ?? "";
    let friendly = error.message;
    let hint: string | undefined;

    if (
      msg.includes("email not confirmed") || msg.includes("not been confirmed") ||
      msg.includes("invalid login credentials") || msg.includes("invalid_credentials") ||
      msg.includes("user not found") || msg.includes("user_not_found")
    ) {
      // Email-enumeration defense (pen-test #11): "email not confirmed" only
      // fires for a REAL account, so distinguishing it from "wrong password" let
      // an attacker probe which emails are registered. Return ONE identical
      // response for all three, with a hint that generically covers the
      // unconfirmed case without confirming the account exists.
      friendly = "Email or password is incorrect.";
      hint = "Double-check your email and password. Signed up more than once? Your password is the one from your FIRST try. If you never confirmed your email, tap the link in the newest email from iKratom (check spam). Otherwise use 'Forgot password' to reset access, or 'Sign up' if you're new.";
    } else if (msg.includes("rate limit") || msg.includes("too many")) {
      friendly = "Too many attempts. Try again in a few minutes.";
    } else if (isCaptchaError(msg)) {
      friendly = CAPTCHA_FAILED_MESSAGE;
      hint = CAPTCHA_FAILED_HINT;
    } else if (msg.includes("banned") || msg.includes("blocked")) {
      friendly = "This account has been suspended.";
      hint = "Contact support if you think this is a mistake.";
    }

    return { error: friendly, hint };
  }

  // Record device + maybe insert new-device notification. Best-effort —
  // never blocks sign-in on failure.
  if (data.user) {
    try { await recordSignIn(data.user.id); } catch (e) {
      console.error("[signIn] recordSignIn failed:", e);
    }
    await recordAuthEvent({
      kind: "login", provider: "password", status: "ok",
      userId: data.user.id, email, ip: ip ?? null,
    });
  }

  // First-time signin: if onboarding not done yet, route through /onboarding.
  // Honors explicit redirect param (e.g. ?redirect=/messages) — only swaps dashboard.
  let dest = safeRelative(redirectTo) || "/dashboard";
  // A group invite remembered at signup beats the default landing page.
  if (!safeRelative(redirectTo)) {
    const jar = await cookies();
    const pending = pendingJoinPath(jar.get(PENDING_JOIN_COOKIE)?.value);
    if (pending) {
      dest = pending;
      jar.set(PENDING_JOIN_COOKIE, "", { maxAge: 0, path: "/" });
    }
  }
  if (dest === "/dashboard" && data.user) {
    const { data: prof } = await supabase
      .from("profiles")
      .select("onboarded_at")
      .eq("id", data.user.id)
      .single();
    if (!prof?.onboarded_at) dest = "/onboarding";
  }

  // Embed / state-share auto-routing: if the user arrived via an embed
  // widget or a state-specific shared link, the proxy stashed a
  // landing_state cookie. Try to route them into a matched active
  // campaign instead of /dashboard. Onboarding still wins.
  // Prefers city > county > state-level match using the user's profile.
  if (dest === "/dashboard" && data.user) {
    const landingState = await consumeLandingState();
    if (landingState) {
      const { data: locInfo } = await supabase
        .from("profiles")
        .select("city, county")
        .eq("id", data.user.id)
        .single();
      const slug = await findBestCampaignForUser(
        supabase,
        landingState,
        (locInfo as { city: string | null; county: string | null } | null)?.city ?? null,
        (locInfo as { city: string | null; county: string | null } | null)?.county ?? null,
      );
      if (slug) dest = `/campaigns/${slug}`;
    }
  }

  // MFA step-up: if the user has a verified TOTP factor but the current
  // session is only at aal1, force the second factor before they go
  // further — UNLESS this device is in trusted_devices for them. The
  // trusted-device check looks for a signed cookie + matching DB row.
  // Sensitive aal2-required actions still re-prompt (admin mutations,
  // password change, MFA management) — trust only skips the routine
  // sign-in challenge.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal?.currentLevel !== "aal2") {
    const { isCurrentDeviceTrusted } = await import("./actions-trusted-devices");
    const trusted = await isCurrentDeviceTrusted(data.user.id);
    if (!trusted) {
      const params = new URLSearchParams({ redirect: dest });
      redirect(`/login/mfa?${params.toString()}`);
    }
  }

  redirect(dest);
}

/**
 * Inline sign-in for the modal flow — same logic as signIn() above but
 * NEVER calls redirect(). Returns success/error so the modal can close
 * itself and the calling page can retry the user's pending submission
 * without losing form state.
 *
 * MFA step-up: if the user needs aal2, we return `mfaRequired: true` +
 * a redirect URL. The modal then shows a "Continue MFA" link rather
 * than awkwardly trying to challenge inside a popup.
 */
export async function signInInline(formData: FormData): Promise<AuthResult & { mfaRequiredUrl?: string }> {
  const email = (formData.get("email") as string)?.trim().slice(0, 254);
  const password = formData.get("password") as string;
  if (!email || !password) return { error: "Email and password are required." };

  const ip = await getClientIp();
  if (!(await checkRateLimit(`signin:ip:${ip}`, 20, 300))) {
    return { error: "Too many sign-in attempts from this network. Try again in a few minutes." };
  }
  if (!(await checkRateLimit(`signin:email:${email.toLowerCase()}`, 10, 300))) {
    return { error: "Too many sign-in attempts for this email. Try again in a few minutes." };
  }

  const supabase = await createClient();
  const { error, data } = await supabase.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: captchaTokenFrom(formData) },
  });
  if (error) {
    await recordAuthEvent({
      kind: "login", provider: "password", status: "fail",
      errorCode: error.code ?? "invalid_credentials",
      errorMessage: error.message,
      email, ip: ip ?? null,
    });
    const msg = error.message?.toLowerCase() ?? "";
    // Email-enumeration defense (pen-test #11): collapse "email not confirmed"
    // (fires only for a real account) into the generic incorrect-credentials
    // response so the two are indistinguishable to a probing attacker. The hint
    // covers the unconfirmed case generically.
    if (
      msg.includes("email not confirmed") || msg.includes("not been confirmed") ||
      msg.includes("invalid login credentials") || msg.includes("invalid_credentials") ||
      msg.includes("user not found")
    ) {
      return {
        error: "Email or password is incorrect.",
        hint: "If you signed up but never confirmed your email, check your inbox and spam for the link; otherwise use 'Forgot password'.",
        errorCode: "invalid_credentials",
      };
    }
    if (isCaptchaError(msg)) return CAPTCHA_FAILED;
    return { error: error.message, errorCode: error.code ?? null };
  }

  if (data.user) {
    try { await recordSignIn(data.user.id); } catch (e) { console.error("[signInInline] recordSignIn failed:", e); }
    await recordAuthEvent({
      kind: "login", provider: "password", status: "ok",
      userId: data.user.id, email, ip: ip ?? null,
    });
  }

  // Honor MFA step-up — but don't redirect. Tell the caller they need
  // to finish at /login/mfa, and they can decide whether to send the
  // user there now or queue it.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal?.currentLevel !== "aal2" && data.user) {
    const { isCurrentDeviceTrusted } = await import("./actions-trusted-devices");
    const trusted = await isCurrentDeviceTrusted(data.user.id);
    if (!trusted) {
      return { success: true, mfaRequiredUrl: "/login/mfa" };
    }
  }

  return { success: true };
}

/**
 * Inline sign-up for the modal flow. Mirrors signUp() but returns
 * structured success/error instead of redirecting. The Supabase
 * confirmation email still goes out — modal copy explains that step.
 */
export async function signUpInline(formData: FormData): Promise<AuthResult & { needsConfirmation?: boolean }> {
  // Delegate to existing signUp; it doesn't redirect, so this is straight passthrough.
  // We add needsConfirmation=true on success so the modal can render the
  // "Check your inbox" state instead of trying to auto-submit the pending action.
  const result = await signUp(formData);
  if (result.success) {
    // Confirmation OFF (surge switch): already signed in, let the modal finish.
    if (result.signedIn) return { success: true, signedIn: true };
    // Supabase email-confirmation defaults to ON. The user must click the
    // confirmation link before signInWithPassword works.
    return { success: true, needsConfirmation: true, queued: result.queued };
  }
  return result;
}

/**
 * Send a fresh signup confirmation link. The answer is the same whether or not
 * the address has an account waiting, so it can't be used to probe addresses.
 */
export async function resendSignupLink(formData: FormData): Promise<AuthResult> {
  const email = ((formData.get("email") as string) ?? "").trim().slice(0, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter the email address you signed up with." };
  }
  const ip = await getClientIp();
  if (!(await checkRateLimit(`resend-link:ip:${ip}`, 5, 3600))) {
    return { error: "Too many requests from this network. Try again in an hour." };
  }
  if (!(await checkRateLimit(`resend-link:email:${email.toLowerCase()}`, 3, 3600))) {
    return { error: "We've sent this address several links in the last hour. Use the newest email, and check spam." };
  }

  const supabase = await createClient();
  const appUrl = process.env.APP_URL ?? "https://www.ikratom.org";
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: `${appUrl}/auth/callback`, captchaToken: captchaTokenFrom(formData) },
  });
  await recordAuthEvent({
    kind: "signup", provider: "password",
    status: error ? "fail" : "ok",
    errorCode: error ? error.code ?? "resend_error" : null,
    errorMessage: error?.message,
    email, ip: ip ?? null,
    context: { outcome: "resend_link" },
  });
  // A failed bot check says nothing about the address, so it can be shown.
  if (isCaptchaError(error?.message)) return CAPTCHA_FAILED;
  // Out of email (a rush): queue the link instead. The hourly sender skips an
  // address with no account, so this never creates one, and the answer below
  // is the same either way.
  if (isEmailCapacityError(error)) {
    const { error: qErr } = await createServiceRoleClient().from("signup_email_queue").upsert(
      { email: email.toLowerCase(), status: "pending", attempts: 0, last_error: null, queued_at: new Date().toISOString() },
      { onConflict: "email" },
    );
    if (qErr) console.error("[resend-link] queue write failed:", qErr.message);
    return { success: true, queued: true };
  }
  return { success: true };
}

/** Sign out and return to home. */
export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/");
}

/** Send a password-reset email via Supabase. */
export async function requestPasswordReset(formData: FormData): Promise<AuthResult> {
  const email = (formData.get("email") as string)?.trim().slice(0, 254);
  if (!email) return { error: "Email is required." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Email is invalid." };

  // Rate limit: 3 reset emails per IP per hour
  const ip = await getClientIp();
  if (!(await checkRateLimit(`pwreset:ip:${ip}`, 3, 3600))) {
    return { error: "Too many reset requests. Try again later." };
  }
  if (!(await checkRateLimit(`pwreset:email:${email.toLowerCase()}`, 3, 3600))) {
    return { error: "Too many reset requests for this email. Try again later." };
  }

  const supabase = await createClient();
  const appUrl = process.env.APP_URL ?? "http://localhost:3001";
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${appUrl}/auth/callback?next=/reset-password`,
    captchaToken: captchaTokenFrom(formData),
  });
  // A failed bot check says nothing about the address, so it can be shown;
  // otherwise the member waits for an email that was never sent.
  if (isCaptchaError(error?.message)) return CAPTCHA_FAILED;

  // We always return success to prevent email enumeration. The user will get
  // the email if their account exists; otherwise nothing happens.
  if (error) {
    console.error("[pwreset]", error.message);
  }
  return { success: true };
}

/** Set a new password for the currently-authenticated session. */
export async function setNewPassword(formData: FormData): Promise<AuthResult> {
  const password = formData.get("password") as string;
  const confirm = formData.get("confirm") as string;

  if (!password || password.length < 10) {
    return { error: "Password must be at least 10 characters." };
  }
  if (password.length > 200) return { error: "Password is too long." };
  if (password !== confirm) return { error: "Passwords don't match." };

  if (await isPasswordPwned(password)) {
    return {
      error:
        "This password has appeared in a known data breach. Please pick a different one.",
    };
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !user.email) {
    return { error: "Not signed in. The reset link may have expired." };
  }

  // Recovery-origin gate (pen-test #8): only a session that arrived via the
  // emailed recovery link may set a new password WITHOUT the current one. The
  // recovery callback (/auth/callback?next=/reset-password) stamps an httpOnly
  // pw_recovery marker bound to this user id. A stolen NORMAL session lacks it,
  // so it can't silently take the account over here — it must change the
  // password from Account → Security, which re-auths with the current password.
  const recoveryMarker = (await cookies()).get("pw_recovery")?.value;
  if (recoveryMarker !== user.id) {
    return {
      error:
        "For your security, set a new password using the link we email you (Forgot password). To change it while signed in, use Account → Security.",
    };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  // One-time marker — consume it so a captured reset session can't be replayed.
  (await cookies()).delete("pw_recovery");

  // Parity with changePassword — same followups that flow needs:
  //   1. Audit-log for privileged accounts (so an admin's reset is
  //      traceable, not invisible).
  //   2. Clear password_must_change_at so a user who was on a temp
  //      password can use the reset link instead of going through
  //      the force-change page.
  //   3. Best-effort "your password was changed" email so a session-
  //      token thief who somehow obtained a reset link can't silently
  //      lock the user out.
  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("is_admin, is_owner, is_advocate_leader, password_must_change_at")
      .eq("id", user.id)
      .single();

    if (profile?.is_admin || profile?.is_owner || profile?.is_advocate_leader) {
      const { recordAdminAction } = await import("@/lib/audit");
      await recordAdminAction({
        action: "password_reset_completed",
        targetType: "user",
        targetId: user.id,
      });
    }

    if (profile?.password_must_change_at) {
      await supabase
        .from("profiles")
        .update({ password_must_change_at: null })
        .eq("id", user.id);
    }

    const ip = await getClientIp();
    const when = new Date().toLocaleString("en-US", { timeZone: "UTC" });
    const { sendTransactionalEmail, brandedHtml } = await import("@/lib/email/transactional");
    await sendTransactionalEmail({
      to: user.email,
      subject: "Your iKratom password was just reset",
      text:
        `Hi,\n\n` +
        `Your iKratom password was just reset via the password-reset link.\n\n` +
        `When: ${when} UTC\n` +
        `IP:   ${ip.slice(0, 64)}\n\n` +
        `If this was you, you can ignore this email.\n\n` +
        `If this WASN'T you, your account may be compromised. Use https://www.ikratom.org/forgot to reset again with a NEW link, and contact support.`,
      html: brandedHtml({
        headline: "Your password was just reset",
        body:
          `<p>Your iKratom password was just reset via the password-reset link.</p>` +
          `<table style="margin-top:16px;font-size:13px;color:#a1a1aa;"><tr><td style="padding-right:16px;">When</td><td style="color:#e4e4e7;">${when} UTC</td></tr><tr><td style="padding-right:16px;">IP</td><td style="color:#e4e4e7;font-family:monospace;">${ip.slice(0, 64)}</td></tr></table>` +
          `<p style="margin-top:16px;">If this was you, you can ignore this email.</p>` +
          `<p>If it <strong>wasn&apos;t</strong> you, your account may be compromised. Reset again with a new link.</p>`,
        ctaLabel: "Sign in",
        ctaHref: "https://www.ikratom.org/login",
      }),
      tag: "password_reset_completed",
    });
  } catch (e) {
    // Followups must never block the actual reset succeeding.
    console.error("[setNewPassword] post-reset followups failed:", e);
  }

  return { success: true };
}

/** Get the current user + their profile row. */
export async function getProfile() {
  // getCachedUser dedupes the auth round-trip across a render pass (the
  // dashboard calls getProfile + getCockpitLayout + a reps lookup in one pass).
  const user = await getCachedUser();
  if (!user) return { profile: null, email: null };

  const supabase = await createClient();
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  return { profile: data, email: user.email ?? null };
}

/** Update profile civic info (used to autofill legislator emails). */
export async function updateProfile(formData: FormData): Promise<AuthResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: "Not signed in." };

  // Trim + cap each string field. Caps prevent DB bloat / abuse.
  const cap = (s: string, n: number) => s.slice(0, n).trim() || null;

  const usernameRaw = ((formData.get("username") as string) ?? "").trim().toLowerCase();
  const fullName = cap((formData.get("full_name") as string) || "", 120);
  const phone = cap((formData.get("phone") as string) || "", 30);
  const street = cap((formData.get("street") as string) || "", 200);
  const city = cap((formData.get("city") as string) || "", 80);
  const stateRaw = ((formData.get("state") as string) || "").trim().toUpperCase().slice(0, 2);
  const zip = cap((formData.get("zip") as string) || "", 10);
  const isShopOwner = formData.get("is_shop_owner") === "on";
  const shopName = cap((formData.get("shop_name") as string) || "", 120);
  const isMedical = formData.get("is_medical_professional") === "on";

  // Opt-in user stance on 7-OH. Per migration 0143 check constraint:
  // only 'pro' / 'anti' / 'neutral' / NULL are accepted. Empty string
  // from the select means 'prefer not to say' → store NULL.
  const stanceRaw = ((formData.get("seven_oh_stance") as string) || "").trim();
  const sevenOhStance = isStance(stanceRaw) ? stanceRaw : null;
  // Which kratom matters most to them (migration 0364). Words their letters only.
  const focusRaw = ((formData.get("kratom_focus") as string) || "").trim();
  const kratomFocus = isKratomFocus(focusRaw) ? focusRaw : null;

  // Username is required (3–30 chars, lowercase letters/digits/_).
  // Existing users without one get this on first profile save.
  if (!usernameRaw) return { error: "Username is required." };
  if (!/^[a-z0-9_]{3,30}$/.test(usernameRaw)) {
    return { error: "Username must be 3–30 chars, lowercase letters, digits, underscore only." };
  }
  const RESERVED = new Set(["admin", "root", "owner", "ikratom", "support", "staff", "moderator", "mod", "system", "official", "anonymous", "anon"]);
  if (RESERVED.has(usernameRaw) || TAG_RESERVED_USERNAMES.has(usernameRaw)) return { error: "That username is reserved." };

  // Uniqueness pre-check (the unique index is the final guard).
  const { data: clash } = await supabase
    .from("profiles")
    .select("id")
    .eq("username", usernameRaw)
    .neq("id", user.id)
    .maybeSingle();
  if (clash) return { error: "That username is already taken." };

  const state = stateRaw && /^[A-Z]{2}$/.test(stateRaw) ? stateRaw : null;
  if (stateRaw && !state) return { error: "State must be a 2-letter code (e.g. OK)." };
  if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) return { error: "ZIP must be 5 or 9 digits." };
  if (phone && !/^[\d\s\-+().]{7,30}$/.test(phone)) return { error: "Phone has invalid characters." };

  // Look up districts + city + county via Census Geocoder. Failure is non-fatal.
  let districts = {
    congressional_district: null as string | null,
    state_senate_district: null as string | null,
    state_house_district: null as string | null,
    city: null as string | null,
    county: null as string | null,
  };
  if (street && city && state) {
    districts = await getDistrictsForAddress({ street, city, state, zip });
  }

  // Prefer Census-canonical city/county for consistent locality matching.
  // Falls back to user input if Census didn't resolve.
  const canonicalCity = districts.city ?? city;
  const canonicalCounty = districts.county ?? null;

  const { error } = await supabase
    .from("profiles")
    .update({
      username: usernameRaw,
      full_name: fullName,
      phone,
      street,
      city: canonicalCity,
      county: canonicalCounty,
      state,
      zip,
      congressional_district: districts.congressional_district,
      state_senate_district: districts.state_senate_district,
      state_house_district: districts.state_house_district,
      is_shop_owner: isShopOwner,
      shop_name: isShopOwner ? shopName : null,
      is_medical_professional: isMedical,
      seven_oh_stance: sevenOhStance,
      kratom_focus: kratomFocus,
      updated_at: new Date().toISOString(),
    })
    .eq("id", user.id);

  if (error) {
    if ((error as { code?: string }).code === "23505") {
      return { error: "That username was taken just now. Try another." };
    }
    return { error: error.message };
  }

  // Queue local-rep coverage requests if this user's locality isn't
  // in our coverage set. Fire-and-forget. See lib/local-reps-auto-request.
  if (state) {
    await autoRequestLocalCoverageIfMissing({
      userId: user.id,
      city: canonicalCity,
      county: canonicalCounty,
      state,
    });
  }

  return { success: true };
}
