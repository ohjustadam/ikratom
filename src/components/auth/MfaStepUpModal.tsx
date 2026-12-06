"use client";

import { useEffect, useRef, useState, useTransition } from "react";

/**
 * MfaStepUpModal — in-page TOTP / backup-code challenge.
 *
 * Owner directive 2026-05-16: "anytime we receive this message to re auth
 * for 2step, that you bring up a popup auth window that doesnt redirect
 * to another page so it can be completed right then and there. this should
 * be the case SITE WIDE for anything like this with 2step auth."
 *
 * Opened by <SignInProvider> via useSignIn().requireMfa(), which every
 * server action refused by a 2FA gate triggers by itself
 * (mfa-action-interceptor.ts). One mount point at root, Promise-based open
 * API, resolves true on success / false on cancel.
 *
 * The code goes to POST /api/auth/mfa/step-up, NOT a server action: the
 * refused action is still held while this is open, and Next.js runs server
 * actions one at a time, so a server-action verify would wait forever.
 * On success the session is aal2 and/or the signed 1-hour bypass cookie is
 * set, and with "Remember this device" ticked (the default) this browser is
 * remembered for 30 days, admin actions included.
 */

type StepUpReply = { ok: true; remaining?: number } | { error: string };

async function sendCode(kind: "totp" | "backup", code: string, remember: boolean): Promise<StepUpReply> {
  try {
    const res = await fetch("/api/auth/mfa/step-up", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ikratom-mfa": "1" },
      body: JSON.stringify({ kind, code, remember }),
    });
    return (await res.json()) as StepUpReply;
  } catch {
    return { error: "Couldn't reach the server. Check your connection and try again." };
  }
}

type Props = {
  open: boolean;
  onClose: () => void;
  onVerified: () => void;
};

type Mode = "totp" | "backup";

export function MfaStepUpModal({ open, onClose, onVerified }: Props) {
  const [mode, setMode] = useState<Mode>("totp");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [noFactor, setNoFactor] = useState(false);
  const [pending, startTransition] = useTransition();
  const dialogRef = useRef<HTMLDivElement>(null);

  // Reset state on each open
  useEffect(() => {
    if (open) {
      setMode("totp");
      setCode("");
      setBackup("");
      setError(null);
      setNoFactor(false);
    }
  }, [open]);

  // Esc closes THIS pop-up only. It often sits on top of another one (the
  // sign-in pop-up), whose own Esc listener is on document: catching the key
  // on window in the capture phase and stopping it there keeps that one open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, onClose]);

  // Autofocus the code input on open / mode flip
  useEffect(() => {
    if (open) {
      requestAnimationFrame(() => {
        const sel = mode === "totp" ? 'input[name="totp-code"]' : 'input[name="backup-code"]';
        dialogRef.current?.querySelector<HTMLInputElement>(sel)?.focus();
      });
    }
  }, [open, mode]);

  function onTotpSubmit() {
    setError(null);
    startTransition(async () => {
      const r = await sendCode("totp", code, remember);
      if ("error" in r) {
        if (r.error === "no-factor") {
          setNoFactor(true);
          return;
        }
        setError(r.error);
        return;
      }
      onVerified();
    });
  }

  function onBackupSubmit() {
    setError(null);
    startTransition(async () => {
      const r = await sendCode("backup", backup, remember);
      if ("error" in r) {
        setError(r.error);
        return;
      }
      if (r.remaining !== undefined && r.remaining <= 2) {
        alert(`Backup code accepted. You have ${r.remaining} backup code${r.remaining === 1 ? "" : "s"} left — generate new ones from /account/security soon.`);
      }
      onVerified();
    });
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="mfa-modal-title"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-lg border border-emerald-700/40 bg-zinc-950 p-6 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
              🔐 Two-factor required
            </p>
            <h2 id="mfa-modal-title" className="mt-1 text-xl font-bold text-zinc-100">
              {noFactor ? "No authenticator on file" : "Enter your 6-digit code"}
            </h2>
            <p className="mt-1 text-[12px] text-zinc-400">
              {noFactor
                ? "This action needs a verified second factor."
                : "Your action is waiting. Verify here and we'll finish it for you, right on this page."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
          >
            ✕
          </button>
        </div>

        {noFactor ? (
          <div className="rounded-md border border-amber-700/40 bg-amber-950/15 p-4 text-sm text-amber-200">
            <p>You haven&apos;t enrolled a TOTP authenticator yet. Set one up first:</p>
            <a
              href="/account/security"
              className="mt-3 inline-block rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-500"
            >
              Open /account/security →
            </a>
          </div>
        ) : mode === "totp" ? (
          <div className="space-y-3">
            <label htmlFor="totp-code" className="block text-[11px] uppercase tracking-wider text-zinc-400">
              6-digit code from your authenticator app
            </label>
            <input
              id="totp-code"
              name="totp-code"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && code.length === 6 && !pending) onTotpSubmit();
              }}
              placeholder="123456"
              disabled={pending}
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-center font-mono text-2xl tracking-widest text-zinc-100 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
            {error && (
              <div className="rounded-md border border-red-900/50 bg-red-950/40 p-2.5 text-[12px] text-red-300">
                {error}
              </div>
            )}
            <RememberDevice checked={remember} onChange={setRemember} disabled={pending} />
            <button
              type="button"
              onClick={onTotpSubmit}
              disabled={pending || code.length !== 6}
              className="w-full rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-500 disabled:opacity-60"
            >
              {pending ? "Verifying…" : "Verify + continue →"}
            </button>
            <p className="text-center text-[11px]">
              <button
                type="button"
                onClick={() => { setMode("backup"); setError(null); }}
                disabled={pending}
                className="text-emerald-400 hover:underline disabled:opacity-60"
              >
                Lost your authenticator? Use a backup code →
              </button>
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <label htmlFor="backup-code" className="block text-[11px] uppercase tracking-wider text-zinc-400">
              Backup code
            </label>
            <p className="text-[10px] text-zinc-500">
              One of the 8 single-use codes you saved when enrolling 2FA.
            </p>
            <input
              id="backup-code"
              name="backup-code"
              type="text"
              autoComplete="off"
              value={backup}
              onChange={(e) => setBackup(e.target.value.toUpperCase().slice(0, 11))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && backup.length >= 10 && !pending) onBackupSubmit();
              }}
              placeholder="ABC23-XYZ45"
              disabled={pending}
              className="w-full rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-center font-mono text-lg tracking-widest text-zinc-100 focus:border-emerald-500 focus:outline-none disabled:opacity-60"
            />
            {error && (
              <div className="rounded-md border border-red-900/50 bg-red-950/40 p-2.5 text-[12px] text-red-300">
                {error}
              </div>
            )}
            <RememberDevice checked={remember} onChange={setRemember} disabled={pending} />
            <button
              type="button"
              onClick={onBackupSubmit}
              disabled={pending || backup.length < 10}
              className="w-full rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-emerald-500 disabled:opacity-60"
            >
              {pending ? "Verifying…" : "Use backup code →"}
            </button>
            <p className="text-center text-[11px]">
              <button
                type="button"
                onClick={() => { setMode("totp"); setError(null); }}
                disabled={pending}
                className="text-zinc-400 hover:text-emerald-400 disabled:opacity-60"
              >
                ← Back to authenticator code
              </button>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function RememberDevice({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label className="flex items-start gap-2 text-xs text-zinc-400">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        className="mt-0.5 h-4 w-4 rounded border-zinc-700 bg-zinc-900"
      />
      <span>
        <span className="font-medium text-zinc-200">Remember this device for 30 days</span>
        <span className="mt-0.5 block text-[11px] text-zinc-500">
          No code on this browser until then, for sign-in and admin actions. Don&apos;t tick
          this on a shared computer. Manage remembered devices on /account/security.
        </span>
      </span>
    </label>
  );
}
