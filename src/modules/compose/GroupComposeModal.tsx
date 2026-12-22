"use client";

import { useEffect, useRef, useState } from "react";
import { draftOfficialEmail, getComposePrefill, logOfficialContact } from "./actions";
import { buildDefaultLetter } from "./default-letter";
import {
  buildGmailComposeUrl,
  preferGmailAppOnAndroid,
  buildMailtoUrl,
  buildOutlookComposeUrl,
  mailtoWithinLimit,
} from "./send-links";
import { EmailOfficialButton } from "./EmailOfficialButton";
import { RecipientPicker } from "./RecipientPicker";
import { TemplateFiller } from "./TemplateFiller";
import type { ComposeGroup } from "./types";
import { withLetterFooter } from "@/modules/campaigns/letter-extras";
import { SendRecordNotice } from "@/modules/campaigns/components/SendRecordNotice";
import { bccCopyLine, nonceForClick, withRecordBcc } from "@/lib/send-record";
import { SavedWordingPicker } from "@/modules/email-presets/SavedWordingPicker";
import { fillForGroup } from "@/modules/email-presets/wording";

/**
 * Group email composer — one AI-assisted letter addressed to a whole group of
 * officials (all Representatives / all Senators / the executive trio) for a
 * bill. Reuses the exact same drafting backend as the single-official
 * ComposeModal (getComposePrefill / draftOfficialEmail), so the "✨ Draft with
 * AI + your story" experience is identical everywhere.
 *
 * Delivery: the batchable inboxes go into one compose — first in `to`, the rest
 * BCC'd (privacy + no reply-all storm). Gmail/Outlook web are the primary
 * buttons (they handle long recipient lists); the default-app mailto is offered
 * only when the URL stays under the ~2000-char client limit, else we steer to
 * copy. Officials with only a webform are listed separately, each contacted via
 * the shared single-official contact-form flow. The email paths BCC a
 * send-record copy (B9) unless the member opts out.
 */
export function GroupComposeModal({
  open,
  onClose,
  group,
  billId = null,
  stance,
  source,
  kind = "bill",
  ask = null,
  templateContext = {},
}: {
  open: boolean;
  onClose: () => void;
  group: ComposeGroup;
  /** Required for bill sends; null for a council/board (kind="local"). */
  billId?: string | null;
  stance?: "oppose" | "support" | "improve" | "neutral" | null;
  source: string;
  kind?: "bill" | "local";
  /** One-line instruction woven into the default letter and the AI prompt. */
  ask?: string | null;
  /** Known values for template placeholders, e.g. body_name, locality, meeting_date. */
  templateContext?: Record<string, string>;
}) {
  const [sender, setSender] = useState({ name: null, city: null, state: null, hideHome: false } as Awaited<ReturnType<typeof getComposePrefill>>["sender"]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(group.emailable.map((o) => o.email!).filter(Boolean)));
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [hasStory, setHasStory] = useState(false);
  const [tone, setTone] = useState<"personal" | "formal" | "urgent">("personal");
  const [drafting, setDrafting] = useState(false);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentVia, setSentVia] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const loggedRef = useRef(false);
  // B9: the nonce the one logged row holds (null = it carries none).
  const loggedNonceRef = useRef<string | null>(null);
  const [keepCopy, setKeepCopy] = useState(true);

  // A synthetic "official" standing in for the whole group so the shared
  // drafting backend produces a group-addressed letter ("Dear Members of the
  // Michigan House of Representatives,") with no code fork.
  const groupOfficial = {
    officialId: null,
    officialName: group.greeting,
    role: null,
    title: null,
    state: group.emailable[0]?.state ?? group.formOnly[0]?.state ?? null,
  };

  // Only the people the sender chose, in the group's own order.
  const emails = group.emailable.map((o) => o.email!).filter((e) => e && selected.has(e));
  const to = emails[0] ?? "";
  const bcc = emails.slice(1).join(",");
  // The record copy needs a logged click to match, which only a signed-in member
  // has, and a recipient list to ride along with.
  const recordOn = keepCopy && signedIn && emails.length > 0;
  const clickNonce = () =>
    nonceForClick({ keepCopy: recordOn, logged: loggedRef.current, loggedNonce: loggedNonceRef.current });

  useEffect(() => {
    if (!open || loaded) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await getComposePrefill({
          official: groupOfficial,
          billId,
          kind,
          stance: stance ?? null,
          ask,
        });
        if (cancelled) return;
        setSubject(r.subject);
        setBody(r.body);
        setSignedIn(r.signedIn);
        setHasStory(r.hasStory);
        setSender(r.sender);
      } catch {
        if (cancelled) return;
        const fb = buildDefaultLetter({
          official: { full_name: group.greeting, role: null, title: null, state: groupOfficial.state },
          sender: {},
          context: { kind, stance: stance ?? null, ask },
        });
        setSubject(fb.subject);
        setBody(fb.body);
        setSignedIn(false);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  function aiDraft() {
    setError(null); setDraftNote(null); setDrafting(true);
    (async () => {
      try {
        const r = await draftOfficialEmail({
          official: groupOfficial, billId, kind, stance: stance ?? null, ask, tone,
        });
        if (!r.ok) setError(r.error);
        else {
          setSubject(r.subject); setBody(r.body);
          setDraftNote(
            r.provider === "no_story"
              ? "Add your kratom story and this can write in your own voice. For now, here's the plain letter."
              : r.provider === "template"
              ? "That draft didn't work out, so here's the plain letter. Edit away."
              : `✨ Drafted in your voice (${r.provider}). Review + tweak before sending.`,
          );
        }
      } catch {
        setError("Drafting failed — check your connection and try again.");
      } finally { setDrafting(false); }
    })();
  }

  // What actually leaves: the letter plus the plain "Sent via iKratom — <link>" line (lib/email/letter-footer.ts).
  const letter = withLetterFooter(body);

  // The nonce is minted at click time, not render time: the href is rewritten
  // before the browser follows it, so server render and hydration agree.
  function openWithRecord(
    e: React.MouseEvent<HTMLAnchorElement>,
    via: string,
    build: (bcc: string) => string,
  ) {
    const nonce = clickNonce();
    e.currentTarget.href = build(withRecordBcc(bcc, nonce));
    logSend(via, nonce);
  }

  function logSend(via: string, recordNonce: string | null = null) {
    setSentVia(via);
    if (loggedRef.current) return;
    loggedRef.current = true;
    loggedNonceRef.current = recordNonce;
    // One summary row per group send (legislator_id null → no per-member point
    // farming; a group click counts as a single action). Best-effort.
    logOfficialContact({ officialId: null, source, subject, body: letter, recordNonce: recordNonce ?? undefined }).catch(() => {});
  }

  async function copyAll() {
    try {
      const nonce = clickNonce();
      const header = emails.length ? `To: ${emails.join(", ")}\n${bccCopyLine(nonce)}` : "";
      await navigator.clipboard.writeText(`${header}Subject: ${subject}\n\n${letter}`);
      setCopied(true);
      logSend("copy", nonce);
      setTimeout(() => setCopied(false), 4000);
    } catch { setCopied(false); }
  }

  const mailtoUrl = buildMailtoUrl(to, subject, letter, bcc);
  // Judged with a stand-in record address so the real one can't push it past the cap.
  const mailtoOk = mailtoWithinLimit(
    buildMailtoUrl(to, subject, letter, withRecordBcc(bcc, recordOn ? "a".repeat(16) : null)),
  );
  const total = group.emailable.length + group.formOnly.length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center whitespace-normal bg-black/70 p-0 sm:items-center sm:p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      role="dialog"
      aria-modal="true"
      aria-label={`Email ${group.label}`}
    >
      <div className="max-h-[92vh] w-full overflow-y-auto rounded-t-xl border border-zinc-800 bg-zinc-950 p-5 sm:max-w-lg sm:rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-zinc-100">{group.label}</h2>
            <p className="mt-0.5 text-[11px] text-zinc-400">
              {group.emailable.length > 0 ? (
                <>Emailing <span className="text-emerald-300">{selected.size}</span> of {total}
                {group.formOnly.length > 0 && <> — {group.formOnly.length} take web forms only (below)</>}.</>
              ) : (
                <>These {total} office{total === 1 ? "" : "s"} only take web messages — send individually below.</>
              )}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded px-2 py-1 text-zinc-400 hover:text-zinc-200">✕</button>
        </div>

        {!loaded ? (
          <p className="mt-6 text-sm text-zinc-400">Preparing your letter…</p>
        ) : (
          <>
            {/* AI draft row — identical to the single-official composer */}
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value as typeof tone)}
                className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-xs text-zinc-200"
                aria-label="Tone"
              >
                <option value="personal">Personal tone</option>
                <option value="formal">Formal / policy tone</option>
                <option value="urgent">Urgent / action tone</option>
              </select>
              <button
                type="button"
                onClick={aiDraft}
                disabled={drafting || !signedIn}
                title={signedIn ? "Drafts this in your voice using your kratom story (from /account/character)" : "Sign in to use AI drafting"}
                className="rounded-md border border-emerald-700/40 bg-emerald-950/20 px-2.5 py-1.5 text-xs text-emerald-300 hover:border-emerald-500 disabled:opacity-50"
              >
                {drafting ? "✨ Drafting…" : "✨ Draft with AI"}
              </button>
              {!signedIn && (
                <a href="/login" className="text-[11px] text-emerald-400 hover:underline">Sign in to auto-fill your name + use AI →</a>
              )}
              {signedIn && !hasStory && (
                <a href="/account/character" className="text-[11px] text-zinc-400 hover:text-emerald-300 hover:underline">Add your kratom story to personalize AI drafts →</a>
              )}
            </div>
            {draftNote && <p className="mt-2 rounded-md border border-emerald-700/40 bg-emerald-950/10 p-2 text-xs text-emerald-300">{draftNote}</p>}
            {error && <p className="mt-2 rounded-md border border-amber-700/40 bg-amber-950/10 p-2 text-xs text-amber-300">{error}</p>}

            {/* The letter itself is ALWAYS shown. Until 2026-10-03 it was hidden
                when a group had no public inboxes, while the web-form panel below
                told people to "draft above, copy" — with nothing above. */}
            <TemplateFiller
              kind={kind}
              hideHome={sender.hideHome}
              known={{
                my_name: sender.name, my_city: sender.city, my_state: sender.state, my_position: sender.position,
                official_greeting: group.greeting, ...templateContext,
              }}
              onApply={(s, b) => { setSubject(s); setBody(b); setDraftNote("Template filled in. Edit anything before sending."); }}
            />
            <>
                <div className="mt-3 space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-zinc-400">Subject</label>
                    <input
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      maxLength={200}
                      className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-zinc-400">Message</label>
                    {signedIn && (
                      <SavedWordingPicker letter={body} onChange={setBody} letterState={groupOfficial.state} max={4000}
                        fill={(t) => fillForGroup(t, group.greeting)} />
                    )}
                    <textarea
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      rows={10}
                      maxLength={4000}
                      className="mt-1 w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
                    />
                    <p className="mt-1 text-xs text-zinc-500">
                      A sentence about why this matters to you doubles your impact. Your street address is never included.
                    </p>
                  </div>
                </div>
            </>

            {group.emailable.length === 0 && (
              <button
                onClick={copyAll}
                className="mt-3 w-full rounded-md border border-zinc-800 bg-zinc-950/60 px-4 py-2 text-sm text-zinc-300 hover:border-emerald-500 hover:text-emerald-300"
              >
                {copied ? "✓ Copied — now paste it into each office's form below" : "Copy the message for the web forms below"}
              </button>
            )}

            {group.emailable.length > 0 && (
              <>
                <RecipientPicker officials={group.emailable} selected={selected} onChange={setSelected} />
                {selected.size === 0 && (
                  <p className="mt-2 text-center text-[11px] text-amber-300">Pick at least one recipient above.</p>
                )}

                {/* Delivery — Gmail/Outlook primary (handle long recipient lists) */}
                <div className={`mt-4 ${selected.size === 0 ? "pointer-events-none opacity-40" : ""}`}>
                  {signedIn && <SendRecordNotice keepCopy={keepCopy} onChange={setKeepCopy} />}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <SendLink href={buildGmailComposeUrl(to, subject, letter, bcc)} label="Open in Gmail" sub="Web compose" onClick={(e) => { openWithRecord(e, "gmail", (b) => buildGmailComposeUrl(to, subject, letter, b)); preferGmailAppOnAndroid(e.currentTarget); }} done={sentVia === "gmail"} />
                    <SendLink href={buildOutlookComposeUrl(to, subject, letter, bcc)} label="Open in Outlook" sub="Web compose" onClick={(e) => openWithRecord(e, "outlook", (b) => buildOutlookComposeUrl(to, subject, letter, b))} done={sentVia === "outlook"} />
                  </div>
                  {mailtoOk ? (
                    <a
                      href={mailtoUrl}
                      onClick={(e) => openWithRecord(e, "mailto", (b) => buildMailtoUrl(to, subject, letter, b))}
                      className={`mt-2 block w-full rounded-md border px-4 py-2 text-center text-sm ${sentVia === "mailto" ? "border-emerald-600 bg-emerald-700 text-zinc-950" : "border-zinc-700 text-zinc-200 hover:border-emerald-500"}`}
                    >
                      {sentVia === "mailto" ? "✓ " : ""}Open in default email app
                    </a>
                  ) : (
                    <p className="mt-2 rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-2 text-center text-[11px] text-zinc-500">
                      Too many recipients for the default mail app — use Gmail/Outlook above, or copy below.
                    </p>
                  )}
                  <button
                    onClick={copyAll}
                    className="mt-2 w-full rounded-md border border-zinc-800 bg-zinc-950/60 px-4 py-2 text-sm text-zinc-300 hover:border-emerald-500 hover:text-emerald-300"
                  >
                    {copied ? "✓ Copied — all addresses + message" : "Or copy all addresses + the message"}
                  </button>
                </div>
                {sentVia && sentVia !== "copy" && (
                  <p className="mt-3 rounded-md border border-emerald-900/40 bg-emerald-950/30 px-3 py-2 text-center text-sm text-emerald-300">
                    ✓ Compose window opened. Hit Send there to deliver it — from <em>your</em> address.
                  </p>
                )}
                <p className="mt-2 text-center text-[11px] text-zinc-500">
                  First recipient is in To, the rest BCC&apos;d — no reply-all storm, and the email comes from your address.
                </p>
              </>
            )}

            {/* Web-form / no-inbox officials — contacted one at a time */}
            {group.formOnly.length > 0 && (
              <div className="mt-5 rounded-lg border border-amber-800/40 bg-amber-950/10 p-3">
                <p className="text-[11px] font-bold uppercase tracking-widest text-amber-300">
                  {group.formOnly.length} take web contact only
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  No public inbox — draft above, copy, then open each office&apos;s form.
                </p>
                <ul className="mt-2 space-y-1.5">
                  {group.formOnly.map((o) => (
                    <li key={o.id ?? o.name} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-zinc-800 bg-zinc-950/60 px-3 py-1.5">
                      <span className="text-xs text-zinc-200">{o.name}{o.title ? <span className="text-zinc-500"> · {o.title}</span> : null}</span>
                      <EmailOfficialButton
                        official={o}
                        context={{ kind, billId, stance: stance ?? null, ask }}
                        source={`${source}_form`}
                        variant="inline"
                      />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function SendLink({ href, label, sub, onClick, done }: { href: string; label: string; sub: string; onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void; done?: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onClick}
      className={`group flex flex-col items-center gap-0.5 rounded-md px-3 py-3 text-center transition ${done ? "bg-emerald-700 text-zinc-950" : "border border-zinc-700 text-zinc-200 hover:border-emerald-500 hover:bg-zinc-950"}`}
    >
      <span className="text-sm font-semibold">{done ? "✓ " : ""}{label}</span>
      <span className={`text-[11px] ${done ? "text-zinc-900/70" : "text-zinc-500"}`}>{sub}</span>
    </a>
  );
}
