import { createClient } from "@/lib/supabase/server";
import { hasMfaBypass } from "@/modules/auth/mfa-bypass";
import { isCurrentDeviceTrusted } from "@/modules/auth/actions-trusted-devices";

/**
 * Pages only a signed-in member with 2-step sign-in may read (owner,
 * 2026-12-04: the weekly "show our work" patch notes, "requiring a log in and
 * 2fa"). Not a "use server" file: nothing here is callable from the browser.
 *
 *   sign-in  no session
 *   enroll   signed in, no verified factor: the page asks them to turn it on
 *   verify   has a factor, this session hasn't cleared it yet
 *   ok       aal2, the 1-hour code cookie, or a device they chose to remember
 *            (30 days), the same things that clear sign-in
 *
 * Every page that uses it must be dynamic: a cached render would hand the
 * first reader's view to everyone after them.
 */
export type Member2faAccess = "ok" | "sign-in" | "enroll" | "verify";

type Level = "aal1" | "aal2" | null | undefined;

export function decideMember2faAccess(s: {
  signedIn: boolean;
  currentLevel: Level;
  nextLevel: Level;
  cleared: boolean;
}): Member2faAccess {
  if (!s.signedIn) return "sign-in";
  if (s.nextLevel !== "aal2") return "enroll";
  if (s.currentLevel === "aal2" || s.cleared) return "ok";
  return "verify";
}

export async function member2faAccess(): Promise<Member2faAccess> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return "sign-in";
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const first = decideMember2faAccess({
    signedIn: true,
    currentLevel: aal?.currentLevel as Level,
    nextLevel: aal?.nextLevel as Level,
    cleared: false,
  });
  if (first !== "verify") return first;
  // Only a member who has a factor but hasn't entered it this session gets here.
  const cleared = (await hasMfaBypass()) || (await isCurrentDeviceTrusted(user.id));
  return cleared ? "ok" : "verify";
}
