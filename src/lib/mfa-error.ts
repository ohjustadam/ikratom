/**
 * The "MFA step-up required" signal, shared by the server gates and the
 * browser.
 *
 * Owner directive 2026-05-16, restated 2026-12-04: a 2FA prompt is a pop-up
 * on the same page, never a redirect, for everyone, wherever it is needed;
 * once the code is in, the page updates and the action goes through.
 *
 * Every server gate (src/modules/admin/mfa.ts, the password change, MFA
 * removal) returns an error that STARTS WITH `MFA_REQUIRED_PREFIX`. The
 * browser side (src/components/auth/mfa-action-interceptor.ts) watches every
 * server-action response for it, opens the code pop-up, and replays the same
 * request once the code is accepted, so no button has to wire this itself.
 * The prefix is the contract: change it here and both ends follow.
 */
export const MFA_REQUIRED_PREFIX = "Two-factor verification required";

/** What a refused action returns. Shown as-is only if the pop-up is closed. */
export const MFA_REQUIRED_MESSAGE = `${MFA_REQUIRED_PREFIX}. Enter your 6-digit code when asked, then try again.`;

/** True when an action's error means "enter your code to continue". */
export function wasMfaRequired(error: string | undefined | null): boolean {
  if (!error) return false;
  return error.startsWith(MFA_REQUIRED_PREFIX);
}

const IN_BODY = new RegExp(`(^|[^\\\\])"${MFA_REQUIRED_PREFIX}`);

/**
 * True when a server-action response body carries the step-up error as a
 * returned value: a JSON string that STARTS with the prefix. Text that only
 * quotes it mid-sentence (an escaped `\"Two-factor…`) or mentions 2FA in
 * passing never trips it.
 */
export function bodyCarriesMfaRequired(body: string): boolean {
  return IN_BODY.test(body);
}
