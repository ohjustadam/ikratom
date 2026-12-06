import Link from "@/components/Link";
import type { Member2faAccess } from "@/modules/auth/member-2fa-gate";
import { EnterCodeButton } from "@/components/auth/EnterCodeButton";

const COPY: Record<Exclude<Member2faAccess, "ok">, { body: string; cta: string; href?: (path: string) => string }> = {
  "sign-in": {
    body: "Our weekly notes on what we built are for members who sign in with 2-step sign-in turned on.",
    cta: "Sign in",
    href: (path) => `/login?redirect=${encodeURIComponent(path)}`,
  },
  enroll: {
    body:
      "Turn on 2-step sign-in to read them. It takes about a minute with a free authenticator app, " +
      "and you can have us remember this device for 30 days so you aren't asked every time.",
    cta: "Turn on 2-step sign-in",
    href: () => "/account/security",
  },
  verify: {
    body: "Enter the 6-digit code from your authenticator app to read them.",
    // No href: the code pop-up opens on this page and the page re-renders.
    cta: "Enter my code",
  },
};

const CTA =
  "mt-6 inline-block rounded-lg bg-emerald-500 px-6 py-3 text-lg font-bold text-zinc-950 hover:bg-emerald-400";

/** What a reader without access sees on a members-with-2FA page. */
export function Members2faOnly({ access, path }: { access: Exclude<Member2faAccess, "ok">; path: string }) {
  const c = COPY[access];
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center">
      <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">🔒 Show our work</p>
      <h1 className="mt-2 text-2xl font-bold text-zinc-50">For members with 2-step sign-in</h1>
      <p className="mt-3 text-base text-zinc-300">{c.body}</p>
      {c.href ? (
        <Link href={c.href(path)} className={CTA}>
          {c.cta}
        </Link>
      ) : (
        <EnterCodeButton className={CTA}>{c.cta}</EnterCodeButton>
      )}
      {access === "sign-in" && (
        <p className="mt-4 text-sm text-zinc-400">
          Not a member yet?{" "}
          <Link href="/signup" className="text-emerald-400 hover:underline">
            Join free
          </Link>
        </p>
      )}
    </div>
  );
}
