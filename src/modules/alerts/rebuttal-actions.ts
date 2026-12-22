"use server";

import { createClient } from "@/lib/supabase/server";
import { completeStructured } from "@/lib/ai";
import { checkRateLimit } from "@/lib/rate-limit";
import { tidyDraft } from "@/modules/compose/draft-check";
import { inventsInLetter, toldByMember } from "@/modules/compose/letter-facts";

/**
 * Server action: draft an opposition / support / public-comment letter
 * in response to a policy_alert, personalized to the signed-in user.
 *
 * The mission lever: well-funded astroturf groups submit hundreds of
 * polished form-letter comments during BoP rule windows. Grassroots
 * advocates typically submit 12 hand-typed ones. This action equalizes
 * by generating individually-personalized letters that the advocate
 * reviews + edits before submitting — so each one reads as a real
 * advocate's voice, not bot output.
 *
 * The letter goes out under a real name, so a draft that says something about
 * the member they never told us is thrown away for the plain letter
 * (letter-facts.ts). With nothing personal on the profile the AI isn't asked.
 *
 * Returns `{ subject, body }` markdown for the UI to render + copy.
 */

const SYSTEM_PROMPT = `You draft public comment letters for kratom advocates.

You ARE the advocate writing. Use first person. Keep it 120-300 words; short is fine.
Sound like a real person, not a form letter. Include ONE concrete personal
detail when given in the input (their kratom story, advocate type, state).

Hard rules:
  1. Always distinguish NATURAL LEAF KRATOM from 7-OH-enriched / synthetic
     products. Most policymakers conflate them; the rebuttal must clarify.
  2. Be respectful but direct. NO inflammatory language.
  3. Facts about the policy come from the ALERT only. Never add a statistic,
     study, quote, agency statement or bill number from memory.
  4. End with a SPECIFIC ASK ('do not advance this proposal', 'extend the comment
     period 30 days', 'add a natural-leaf carve-out').
  5. NEVER include claims about kratom curing/treating any condition.
     Federal law treats those as drug claims.
  6. This goes to an official under a real person's name, so it must be TRUE.
     Say about the writer only what the input says. Never invent use of kratom,
     years, a job, military service, family, health or an event. An advocate
     type is just that: "veteran" means "I am a veteran" and nothing more.
  7. Don't call yourself a constituent, or a resident of the place in the
     alert, unless City/State says you live there.

Return STRICT JSON:
{
  "subject": "single-line email subject (under 80 chars)",
  "body": "the letter body in plain text. End with a signature: 'Sincerely,\\n{FIRST_NAME}\\n{CITY}, {STATE}'"
}`;

/** The lines about the member that go in the prompt. "consumer" and "other" say
 *  nothing usable, and the model pads them out into years of use. */
function personalFacts(p: { advocate_type?: string | null; kratom_years?: number | null; kratom_story?: string | null }): string[] {
  const lines: string[] = [];
  if (p.advocate_type && !["consumer", "other"].includes(p.advocate_type)) lines.push(`Advocate type: ${p.advocate_type}`);
  if (p.kratom_years) lines.push(`Has used kratom for: ${p.kratom_years} years`);
  if (p.kratom_story?.trim()) lines.push(`Personal story (use ONE sentence from this if relevant): "${p.kratom_story.slice(0, 400)}"`);
  return lines;
}

function buildUserPrompt(input: {
  alertTitle: string;
  alertBody: string | null;
  alertKind: string;
  alertLocality: string | null;
  fullName: string | null;
  state: string | null;
  city: string | null;
  personalLines: string[];
  tone: string;
}): string {
  return `ALERT being responded to:
  Title: ${input.alertTitle}
  Kind: ${input.alertKind}
  Locality: ${input.alertLocality ?? "(federal/national)"}
  ${input.alertBody ? `Details:\n${input.alertBody.slice(0, 1200)}` : ""}

THE ADVOCATE writing this letter:
  Name: ${input.fullName ?? "(name not set — use 'A Kratom Advocate')"}
  City/State: ${[input.city, input.state].filter(Boolean).join(", ") || "(unset)"}
  ${input.personalLines.join("\n  ")}

TONE: ${input.tone}

Write the letter the advocate would submit to the relevant agency/legislator.`;
}

async function draftAlertResponseInner(input: {
  alertId: string;
  tone?: "formal" | "personal" | "urgent";
}): Promise<
  | { ok: true; subject: string; body: string; provider: string }
  | { ok: false; error: string }
> {
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, error: "Sign in to draft a response." };

  // Shared hourly bucket with the compose module's AI drafting — deliberate.
  const allowed = await checkRateLimit(`ai-draft-official:user:${user.id}`, 8, 3_600);
  if (!allowed) return { ok: false, error: "AI drafting is limited to 8 per hour. Edit your last draft, or try again later." };

  // Load alert + profile in parallel
  const [alertResult, profileResult] = await Promise.all([
    sb.from("policy_alerts")
      .select("id, kind, severity, title, body, locality")
      .eq("id", input.alertId)
      .eq("moderation_status", "approved")
      .maybeSingle(),
    sb.from("profiles")
      .select("full_name, state, city, advocate_type, kratom_story, kratom_years")
      .eq("id", user.id)
      .single(),
  ]);

  if (alertResult.error || !alertResult.data) {
    return { ok: false, error: "Alert not found or not approved." };
  }
  const alert = alertResult.data;
  const profile = profileResult.data ?? {};

  const tone = input.tone ?? "personal";

  const p = profile as {
    full_name?: string | null;
    state?: string | null;
    city?: string | null;
    advocate_type?: string | null;
    kratom_story?: string | null;
    kratom_years?: number | null;
  };

  const personalLines = personalFacts(p);
  if (personalLines.length === 0) {
    return { ok: true, ...fallbackDraft(alert, p, tone), provider: "template" };
  }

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
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: buildUserPrompt({
            alertTitle: alert.title,
            alertBody: alert.body,
            alertKind: alert.kind,
            alertLocality: alert.locality,
            fullName: p.full_name ?? null,
            state: p.state ?? null,
            city: p.city ?? null,
            personalLines,
            tone,
          }),
        },
      ],
      schema,
      { preferSpeed: true },
      // Low effort: at 900 tokens the model spent them all thinking and sent
      // nothing back 2 times in 3 (2026-12-21).
      { maxTokens: 900, temperature: 0.5, extra: { reasoning_effort: "low" } },
    );

    const subject = tidyDraft(r.data?.subject ?? "").slice(0, 200)
      || `Comment re: ${alert.title.slice(0, 60)}`;
    const body = tidyDraft(r.data?.body ?? "").slice(0, 4000);
    const invented = inventsInLetter(`${subject}\n${body}`, {
      told: toldByMember(p), source: `${alert.title}\n${alert.body ?? ""}`,
    });
    if (body.length < 80 || invented) {
      const fb = fallbackDraft(alert, p, tone);
      return { ok: true, subject: fb.subject, body: fb.body, provider: "template" };
    }
    return { ok: true, subject, body, provider: r.provider };
  } catch {
    // AI router exhausted/failed — never leave the user empty-handed. Hand back
    // a ready-to-edit template so "Draft my response" always produces something.
    const fb = fallbackDraft(alert, p, tone);
    return { ok: true, subject: fb.subject, body: fb.body, provider: "template" };
  }
}

/**
 * Public entry point — a thin guard so ANY unexpected error (transport, auth,
 * etc.) becomes a clean result instead of throwing to the route error boundary
 * (the "@E352" broken page). Delegates to the inner implementation.
 */
export async function draftAlertResponse(input: {
  alertId: string;
  tone?: "formal" | "personal" | "urgent";
}): Promise<
  | { ok: true; subject: string; body: string; provider: string }
  | { ok: false; error: string }
> {
  try {
    return await draftAlertResponseInner(input);
  } catch {
    return { ok: false, error: "Couldn't draft a response right now. Please try again in a moment." };
  }
}

/**
 * Non-AI fallback letter — on-message (natural leaf vs synthetic 7-OH), merged
 * with the user's name and place. It goes out for members we know nothing else
 * about, so it says nothing else about them: until 2026-12-21 it called every
 * one of them a kratom consumer and a constituent.
 */
function fallbackDraft(
  alert: { title: string },
  p: { full_name?: string | null; state?: string | null; city?: string | null },
  tone: "formal" | "personal" | "urgent",
): { subject: string; body: string } {
  const name = (p.full_name ?? "").trim() || "A concerned advocate";
  const where = [p.city, p.state].filter(Boolean).join(", ");
  const opener =
    tone === "urgent"
      ? "I am writing with urgency to oppose this action."
      : tone === "formal"
        ? "I am writing to formally register my opposition to this action."
        : "I'm writing to share a real concern about this.";
  const subject = `Opposition: ${alert.title}`.slice(0, 200);
  const body =
`To whom it may concern,

${opener} Re: ${alert.title}.

${where ? `I live in ${where}. ` : ""}Restricting access to natural leaf kratom punishes responsible adults while doing little about the genuinely dangerous, highly concentrated synthetic 7-OH products that actually warrant scrutiny. Please distinguish between the two — regulate the synthetics, but preserve access to natural leaf.

I respectfully urge you to oppose measures that ban or over-restrict natural leaf kratom, and to favor sensible consumer protections instead: age restrictions, honest labeling, and independent lab testing.

Thank you for your time and consideration.

${name}${where ? `\n${where}` : ""}`;
  return { subject, body };
}
