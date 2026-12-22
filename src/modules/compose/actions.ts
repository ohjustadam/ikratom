"use server";

import { createClient } from "@/lib/supabase/server";
import { completeStructured } from "@/lib/ai";
import { checkRateLimit } from "@/lib/rate-limit";
import { cleanRecordNonce } from "@/lib/send-record";
import { getSafeMode } from "@/modules/campaigns/safe-mode";
import {
  buildDefaultLetter,
  type LetterContext,
  type OfficialLite,
} from "./default-letter";
import { inventsAboutMember, tidyDraft } from "./draft-check";
import { letterSafety, safeDraft, safetyPrompt } from "./letter-safety";
import { productPosition, type ProductPrefs } from "./product-position";

/**
 * Server actions behind the shared email composer (EmailOfficialButton /
 * ComposeModal). One backend for every email surface — briefing, bill pages,
 * directories, dashboard — so drafting behaves identically platform-wide.
 *
 * PRIVACY: the AI prompt gets name + city/state + story fields only — never
 * street or ZIP (same rule as actions-personalize.ts). Signatures are
 * name + city/state.
 *
 * BANNED STATES: a member whose state bans kratom gets letter-safety.ts, unless
 * they turned safe mode off: no line says they use it now, and a letter to
 * another state's official doesn't say where they live.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sanitize client-supplied strings before they touch an AI prompt or the DB. */
function clean(s: string | null | undefined, max: number): string | null {
  if (!s) return null;
  const t = s.replace(/[\r\n]+/g, " ").trim().slice(0, max);
  return t || null;
}

type OfficialInput = {
  /** legislators.id when the recipient is a tracked official (enables logging + server-side lookup) */
  officialId?: string | null;
  /** Display name — used only when officialId is absent (e.g. bill stakeholders) */
  officialName?: string | null;
  role?: string | null;
  title?: string | null;
  state?: string | null;
};

async function resolveOfficial(
  sb: Awaited<ReturnType<typeof createClient>>,
  input: OfficialInput,
): Promise<OfficialLite & { id: string | null }> {
  if (input.officialId && UUID_RE.test(input.officialId)) {
    const { data } = await sb
      .from("legislators")
      .select("id, full_name, role, title, state")
      .eq("id", input.officialId)
      .maybeSingle();
    if (data) return data;
  }
  return {
    id: null,
    full_name: clean(input.officialName, 80) ?? "the official",
    role: clean(input.role, 40),
    title: clean(input.title, 60),
    state: clean(input.state, 2),
  };
}

async function resolveBill(
  sb: Awaited<ReturnType<typeof createClient>>,
  billId: string | null | undefined,
): Promise<{ bill_number: string; title: string | null } | null> {
  if (!billId || !UUID_RE.test(billId)) return null;
  const { data } = await sb
    .from("bills")
    .select("bill_number, title")
    .eq("id", billId)
    .maybeSingle();
  return data ?? null;
}

/**
 * Instant, deterministic prefill for the compose modal — no AI. Returns the
 * default letter merged with the viewer's profile (or a generic letter when
 * signed out).
 */
export async function getComposePrefill(input: {
  official: OfficialInput;
  billId?: string | null;
  kind?: LetterContext["kind"];
  stance?: LetterContext["stance"];
  ask?: string | null;
}): Promise<{
  subject: string;
  body: string;
  signedIn: boolean;
  hasStory: boolean;
  /** The viewer's own details, for filling template {{placeholders}} client-side.
   *  Private to the viewer (it is their own profile); never rendered to others. */
  sender: {
    name: string | null; city: string | null; state: string | null;
    /** Banned-state safe mode: this letter must not say, or ask, where they live. */
    hideHome: boolean;
  };
}> {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();

    let sender: { fullName?: string | null; city?: string | null; state?: string | null } & ProductPrefs = {};
    let hasStory = false;
    let safeModePref: boolean | null = null;
    if (user) {
      const { data: p } = await sb
        .from("profiles")
        .select("full_name, city, state, kratom_story, banned_state_safe_mode, seven_oh_stance, kratom_focus")
        .eq("id", user.id)
        .single();
      sender = {
        fullName: p?.full_name, city: p?.city, state: p?.state,
        sevenOhStance: p?.seven_oh_stance, kratomFocus: p?.kratom_focus,
      };
      hasStory = !!p?.kratom_story && p.kratom_story.trim().length >= 80;
      safeModePref = p?.banned_state_safe_mode ?? null;
    }

    const [official, bill, safeMode] = await Promise.all([
      resolveOfficial(sb, input.official),
      resolveBill(sb, input.billId),
      getSafeMode(sb, sender.state, safeModePref),
    ]);
    const hideHome = !!letterSafety(safeMode, sender, official.state)?.hideHome;
    if (hideHome) sender = { ...sender, city: null, state: null };

    const letter = buildDefaultLetter({
      official,
      sender,
      context: {
        kind: input.kind ?? (bill ? "bill" : "legislator"),
        billNumber: bill?.bill_number ?? null,
        billTitle: bill?.title ?? null,
        stance: input.stance ?? null,
        ask: clean(input.ask, 300),
      },
    });
    return {
      ...letter, signedIn: !!user, hasStory,
      sender: { name: sender.fullName ?? null, city: sender.city ?? null, state: sender.state ?? null, hideHome },
    };
  } catch {
    // Never throw to the route error boundary — hand back a generic letter,
    // preserving the recipient's role/title/state so the greeting stays
    // correct ("Dear Governor Landry," not "Dear Landry,").
    const letter = buildDefaultLetter({
      official: {
        full_name: clean(input.official.officialName, 80) ?? "the official",
        role: input.official.role ?? null,
        title: input.official.title ?? null,
        state: input.official.state ?? null,
      },
      sender: {},
      context: input.kind
        ? { kind: input.kind, stance: input.stance ?? null, ask: clean(input.ask, 300) }
        : null,
    });
    return { ...letter, signedIn: false, hasStory: false, sender: { name: null, city: null, state: null, hideHome: false } };
  }
}

const DRAFT_SYSTEM_PROMPT = `You draft advocacy emails from kratom advocates to public officials.

You ARE the advocate writing. First person, 90-200 words; short is fine. Sound
like a real person, not a form letter. Weave in ONE concrete personal detail
when one is given (their kratom story, years of use, advocate type).

Hard rules:
  1. "Kratom" is the leaf of a tree. Concentrated or lab-made 7-OH is a
     different product, even when it is sold as kratom. Say so in one plain
     sentence. If POSITION is given, ask for that and nothing beyond it. If it
     isn't, but their own story asks for something (such as keeping leaf,
     extracts or 7-OH available), ask for that. Otherwise stay neutral: don't
     say or hint that leaf, extracts or 7-OH should be allowed, protected or
     restricted, or that one is safer than another. Ask only for a clear,
     evidence-based law.
  2. Respectful but direct. NO inflammatory language.
  3. Only claim to be the official's constituent if CONSTITUENT=true in the
     input. Otherwise write as an advocate following the issue.
  4. End with ONE specific, answerable ask (share where they stand, make sure
     a measure says which products it covers, show the evidence behind it).
  5. NEVER include claims about kratom curing, treating or helping with any
     condition, pain, mood, sleep or energy.
  6. Sign off exactly: 'Sincerely,\\n{NAME}\\n{CITY_STATE}' using the values
     given — never invent an address, never include a street address.
  7. This goes to an official under a real person's name, so it must be TRUE.
     Use only the facts in the input. Never invent use or non-use of kratom,
     years, a job, family, health, an event, a statistic, or a bill or proposal.
     If no bill is given, don't write as if one is pending.
     With no personal details given, say nothing about the writer beyond their
     name and where they live.

Return STRICT JSON:
{ "subject": "single-line subject under 80 chars", "body": "the email body in plain text" }`;

/**
 * AI-drafted email to a specific official — the uniform "✨ Draft with AI"
 * behind every compose surface. Free-tier router only (Groq → Ollama; the
 * prompt holds the member's name and story, so never Gemini). Falls back to the
 * deterministic letter so the button always produces something.
 */
export async function draftOfficialEmail(input: {
  official: OfficialInput;
  billId?: string | null;
  kind?: LetterContext["kind"];
  stance?: LetterContext["stance"];
  ask?: string | null;
  tone?: "personal" | "formal" | "urgent";
}): Promise<
  | { ok: true; subject: string; body: string; provider: string }
  | { ok: false; error: string }
> {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return { ok: false, error: "Sign in to use AI drafting." };

    // Shared hourly budget across compose surfaces (mirrors personalize's 8/hr).
    const allowed = await checkRateLimit(`ai-draft-official:user:${user.id}`, 8, 3_600);
    if (!allowed) {
      return { ok: false, error: "AI drafting is limited to 8 per hour. Edit the prefilled letter, or try again later." };
    }

    const [{ data: p }, official, bill] = await Promise.all([
      sb.from("profiles")
        .select("full_name, city, state, advocate_type, kratom_story, kratom_years, lose_if_banned, banned_state_safe_mode, seven_oh_stance, kratom_focus")
        .eq("id", user.id)
        .single(),
      resolveOfficial(sb, input.official),
      resolveBill(sb, input.billId),
    ]);

    const safety = letterSafety(
      await getSafeMode(sb, p?.state, p?.banned_state_safe_mode), { city: p?.city, state: p?.state }, official.state,
    );
    const sender = {
      fullName: p?.full_name,
      city: safety?.hideHome ? null : p?.city,
      state: safety?.hideHome ? null : p?.state,
      sevenOhStance: p?.seven_oh_stance, kratomFocus: p?.kratom_focus,
    };
    const askHint = clean(input.ask, 300);
    const context: LetterContext = {
      kind: input.kind ?? (bill ? "bill" : "legislator"),
      billNumber: bill?.bill_number ?? null,
      billTitle: bill?.title ?? null,
      stance: input.stance ?? null,
      ask: askHint,
    };
    const fallback = () => buildDefaultLetter({ official, sender, context });

    const isConstituent = !!p?.state && !!official.state && p.state === official.state;
    const tone = input.tone ?? "personal";
    const cityState = [sender.city, sender.state].filter(Boolean).join(", ");
    const personal: string[] = [];
    // "consumer" and "other" say nothing usable, and the model pads them out
    // ("a long-time consumer of kratom leaf"), so only the telling ones go in.
    if (p?.advocate_type && !["consumer", "other"].includes(p.advocate_type)) {
      personal.push(`Advocate type: ${p.advocate_type}`);
    }
    if (p?.kratom_years) personal.push(`${safety ? "Years they used kratom (in the past)" : "Years using kratom"}: ${p.kratom_years}`);
    if (p?.lose_if_banned) personal.push(`What's at stake if banned: ${String(p.lose_if_banned).slice(0, 300)}`);
    if (p?.kratom_story) personal.push(`Personal story (use ONE sentence if relevant): "${p.kratom_story.slice(0, 400)}"`);

    // Their own words only, without our labels, for checking the draft against.
    const told = [p?.kratom_story, p?.lose_if_banned, p?.kratom_years ? `${p.kratom_years} years using kratom` : null]
      .filter((v): v is string => !!v);
    // Nothing personal to weave in: the model would make something up, and the
    // plain letter already carries their name, place and position.
    if (personal.length === 0) return { ok: true, ...fallback(), provider: "no_story" };

    const userPrompt = `RECIPIENT:
  Name: ${official.full_name}
  Role: ${official.title ?? official.role ?? "public official"}
  State: ${official.state ?? "(unknown)"}
${bill ? `  Regarding bill: ${bill.bill_number}${bill.title ? ` — ${bill.title.slice(0, 120)}` : ""}` : ""}
${input.stance ? `  ASK POSTURE: the advocate wants to ${input.stance} this bill — make that the central, explicit request.` : ""}
${askHint ? `  SPECIFIC ASK: ${askHint}` : ""}

THE ADVOCATE writing:
  Name: ${p?.full_name ?? "(not set — sign as 'A concerned advocate')"}
  CITY_STATE: ${cityState || "(unset — omit the locality line)"}
  CONSTITUENT=${isConstituent}
  POSITION: ${productPosition(sender) ?? "(none given)"}
  ${personal.join("\n  ")}

TONE: ${tone}
${safetyPrompt(safety)}
Write the email now.`;

    const schema = {
      type: "object" as const,
      properties: {
        subject: { type: "string" as const },
        body: { type: "string" as const },
      },
      required: ["subject", "body"],
    };

    try {
      const r = await completeStructured<{ subject: string; body: string }>(
        "general",
        [
          { role: "system", content: DRAFT_SYSTEM_PROMPT },
          { role: "user", content: userPrompt },
        ],
        schema,
        { preferSpeed: true },
        // Low effort: at 900 tokens the model often spent them all thinking.
        { maxTokens: 900, temperature: 0.5, extra: { reasoning_effort: "low" } },
      );
      const subject = tidyDraft(r.data?.subject ?? "").slice(0, 200);
      const body = tidyDraft(r.data?.body ?? "").slice(0, 4000);
      const letter = safeDraft({ subject, body }, safety);
      // Checked as written and as reworded: either way they have to have told us.
      const invented = inventsAboutMember(`${subject}\n${body}`, told)
        || (!!letter && inventsAboutMember(`${letter.subject}\n${letter.body}`, told));
      if (!letter?.subject || letter.body.length < 80 || invented) {
        const fb = fallback();
        return { ok: true, ...fb, provider: "template" };
      }
      return { ok: true, ...letter, provider: r.provider };
    } catch {
      const fb = fallback();
      return { ok: true, ...fb, provider: "template" };
    }
  } catch {
    return { ok: false, error: "Couldn't draft right now. Please try again in a moment." };
  }
}

/**
 * Best-effort log of a direct (non-campaign) send. Called fire-and-forget
 * when the user opens a compose window / copies the message — same convention
 * as CampaignAction (external sends log as method 'mailto').
 */
export async function logOfficialContact(input: {
  officialId?: string | null;
  source: string;
  subject: string;
  body: string;
  /** B9: the BCC record address's nonce, so the copy can confirm this click. */
  recordNonce?: string;
}): Promise<{ ok: boolean }> {
  try {
    const sb = await createClient();
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return { ok: false };

    // Light anti-junk cap — direct sends are one-offs, not batches.
    const allowed = await checkRateLimit(`direct-log:user:${user.id}`, 60, 3_600);
    if (!allowed) return { ok: false };

    const officialId =
      input.officialId && UUID_RE.test(input.officialId) ? input.officialId : null;
    const source = clean(input.source, 40) ?? "compose";

    const { error } = await sb.from("campaign_actions").insert({
      user_id: user.id,
      campaign_id: null,
      legislator_id: officialId,
      method: "mailto",
      subject: input.subject.slice(0, 500),
      body: input.body.slice(0, 8000),
      source,
      record_nonce: cleanRecordNonce(input.recordNonce),
    });
    // Achievement points accrue via the campaign_actions insert trigger
    // (Academy P1, mig 0236) — one award per contacted official, skipped when
    // there's no tracked official id, so ad-hoc/stakeholder sends can't farm.
    return { ok: !error };
  } catch {
    return { ok: false };
  }
}
