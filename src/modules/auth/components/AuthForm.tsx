"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { signIn, signUp } from "../actions";
import { SIGNUP_QUEUED_MESSAGE, SIGNUP_SENT_HINT, SIGNUP_SENT_MESSAGE } from "../signup-outcome";
import { useTurnstile } from "@/components/auth/useTurnstile";
import { CAPTCHA_FIELD } from "@/lib/captcha";
import { AuthNotice } from "./AuthNotice";
import { ResendLinkForm } from "./ResendLinkForm";
import { safeRelativePath } from "@/lib/safe-redirect";

type Mode = "signin" | "signup";

/**
 * `?redirect=` is read HERE, in the browser, so /login can be a static file
 * (2026-10-04: the page read searchParams on the server only to pass this
 * through, which made every visit a ~0.6 s server render — 414 of them in
 * three ordinary days). The server action still validates the target.
 */
export function AuthForm({ redirectTo: redirectProp }: { redirectTo?: string }) {
  const params = useSearchParams();
  // Our own paths only: the signup branch below hands this to
  // window.location.assign, where "https://evil…" or "javascript:" would run
  // (security audit 2026-12-18; the server action already checked its copy).
  const redirectTo = safeRelativePath(redirectProp ?? params.get("redirect")) ?? undefined;
  // ?mode=signup opens on "Create account" (a group invite sends new people here).
  const [mode, setMode] = useState<Mode>(params.get("mode") === "signup" ? "signup" : "signin");
  const [error, setError] = useState<string | null>(null);
  const [errorHint, setErrorHint] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState("");
  const [queued, setQueued] = useState(false);
  const [pending, startTransition] = useTransition();
  const { slot: captchaSlot, ...captcha } = useTurnstile("auth");

  // Anti-bot: capture how long the form was visible before submit.
  // Bots typically POST instantly; humans take >2s.
  const mountedAt = useRef<number>(0);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setErrorHint(null);
    setSuccess(null);
    const formData = new FormData(e.currentTarget);
    formData.set("form_elapsed_ms", String(Date.now() - mountedAt.current));
    startTransition(async () => {
      const token = await captcha.getToken();
      if (token) formData.set(CAPTCHA_FIELD, token);
      const result =
        mode === "signin" ? await signIn(formData) : await signUp(formData);
      captcha.reset(); // tokens are single-use
      if (result?.error) {
        setError(result.error);
        if ("hint" in result && result.hint) setErrorHint(result.hint);
      } else if (mode === "signup" && result?.signedIn) {
        // Email confirmation is off (surge switch): the account is live now.
        window.location.assign(redirectTo ?? "/account?welcome=1");
      } else if (mode === "signup") {
        setSentTo(String(formData.get("email") ?? ""));
        setQueued(Boolean(result?.queued));
        setSuccess(result?.queued ? SIGNUP_QUEUED_MESSAGE : SIGNUP_SENT_MESSAGE);
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <AuthNotice />
      <div className="flex rounded-md border border-zinc-800 bg-zinc-950/40 p-1">
        <Tab active={mode === "signin"} onClick={() => setMode("signin")}>
          Sign in
        </Tab>
        <Tab active={mode === "signup"} onClick={() => setMode("signup")}>
          Create account
        </Tab>
      </div>

      <Field label="Email" name="email" type="email" required />
      {mode === "signup" && (
        <Field
          label="Username"
          name="username"
          type="text"
          required
          hint="3–30 chars: lowercase letters, digits, and _ only. This is your public handle (other users see this; your real name stays optional)."
        />
      )}
      <Field
        label="Password"
        name="password"
        type="password"
        required
        hint={mode === "signup" ? "Minimum 10 characters." : undefined}
      />

      {/* Honeypot: hidden from humans, attractive to dumb form bots.
          If anything ends up in this field, the server treats the submission
          as spam and silently drops it. */}
      <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", height: 0, width: 0, overflow: "hidden" }}>
        <label htmlFor="website_url">Website (leave blank)</label>
        <input
          id="website_url"
          name="website_url"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          defaultValue=""
        />
      </div>

      {redirectTo && <input type="hidden" name="redirect" value={redirectTo} />}

      {error && (
        <div className="rounded-md border border-red-900/40 bg-red-950/40 px-3 py-2 text-sm">
          <p className="font-semibold text-red-300">{error}</p>
          {errorHint && (
            <p className="mt-1 text-xs text-red-200/80">{errorHint}</p>
          )}
          {mode === "signin" && (
            <div className="mt-2 flex flex-wrap gap-3 text-xs">
              <a href="/forgot" className="text-emerald-400 hover:underline">
                Forgot password →
              </a>
              <button
                type="button"
                onClick={() => { setMode("signup"); setError(null); setErrorHint(null); }}
                className="text-emerald-400 hover:underline"
              >
                Sign up instead →
              </button>
            </div>
          )}
        </div>
      )}
      {success && (
        <div className="rounded-md border border-emerald-900/40 bg-emerald-950/40 px-3 py-2 text-sm">
          <p className="text-emerald-300">{success}</p>
          {/* A queued email has no resend: asking again would hit the same full queue. */}
          {!queued && (
            <>
              <p className="mt-1 text-xs text-emerald-200/70">{SIGNUP_SENT_HINT}</p>
              <p className="mt-2 text-xs text-zinc-400">Nothing arrived after a few minutes?</p>
              <ResendLinkForm defaultEmail={sentTo} />
            </>
          )}
        </div>
      )}

      {/* Bot check (Cloudflare Turnstile). Usually invisible. */}
      <div ref={captchaSlot} />

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-emerald-500 px-4 py-2.5 font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
      >
        {pending
          ? "..."
          : mode === "signin"
          ? "Sign in"
          : "Create account"}
      </button>

      {mode === "signin" && (
        <p className="text-center text-xs text-zinc-500">
          <a href="/forgot" className="hover:text-emerald-400">Forgot password?</a>
        </p>
      )}
    </form>
  );
}

function Tab({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex-1 rounded px-3 py-1.5 text-sm font-medium transition ${
        active ? "bg-emerald-500 text-zinc-950" : "text-zinc-400 hover:text-zinc-100"
      }`}
    >
      {children}
    </button>
  );
}

function Field({
  label,
  name,
  type,
  required,
  hint,
}: {
  label: string;
  name: string;
  type: string;
  required?: boolean;
  hint?: string;
}) {
  return (
    <div>
      <label htmlFor={name} className="block text-sm font-medium text-zinc-300">
        {label}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        required={required}
        // text-base (16px) prevents iOS Safari from auto-zooming the
        // viewport when the input receives focus on phones.
        className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-base text-zinc-100 placeholder-zinc-600 focus:border-emerald-500 focus:outline-none"
      />
      {hint && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}
    </div>
  );
}
