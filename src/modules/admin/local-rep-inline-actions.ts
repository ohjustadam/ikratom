"use server";

/**
 * Inline-suggest server actions for the /admin/local-rep-requests page.
 *
 * Owner directive 2026-05-16: "make the 'ai suggest' button actually
 * pull their officials right there on the same page without rerouting
 * pages, showing the added officials in a dropdown connected to the
 * location we queried in the same line and making it collapsible
 * and expandable."
 *
 * Two endpoints:
 *   - previewSuggestions  — runs AI suggest + source verification for
 *                            one locality; returns officials with tier
 *                            info. NO DB writes. UI shows them inline.
 *   - acceptSelectedOfficials — admin checked specific officials in
 *                                the panel; insert just those into the
 *                                legislators table.
 *
 * Mirrors but DOESN'T replace the older `suggestOfficialsAction` +
 * `acceptSuggestions` flow — that one is still wired into the bulk
 * /admin/locals/suggest page.
 */

import { createClient as createServiceClient } from "@supabase/supabase-js";
import { getCreatorContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "./mfa";
import { suggestLocalOfficials, type SuggestedOfficial } from "@/lib/ai/suggest-officials";
import { friendlyGroundingError } from "@/lib/ai/grounding-errors";
import { verifyOfficialAgainstSource } from "@/lib/local-reps-verify";
import { normalizeLocality } from "@/lib/locality";
import { recordAdminAction } from "@/lib/audit";
import { hasSameOfficial } from "@/lib/official-names";
import { readOfficialsFromPage } from "@/lib/local-reps-from-page";
import { checkRateLimit } from "@/lib/rate-limit";
import { revalidatePath } from "next/cache";

function admin() {
  return createServiceClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } },
  );
}

export type SuggestionWithTier = SuggestedOfficial & {
  tier: "verified" | "tentative" | "rejected";
  verifier_note: string;
  /** True if a legislator with this exact name already exists for the
   *  locality. UI greys out the checkbox to avoid duplicates. */
  already_exists: boolean;
};

export type PreviewSuggestionsResult =
  | {
      ok: true;
      locality: string;
      officials: SuggestionWithTier[];
      sources: string[];
    }
  /** info = an explanation, not a failure (rendered as a neutral note). */
  | { ok: false; error: string; info?: boolean };

export async function previewSuggestions(input: {
  state: string;
  locality: string;
  level: "municipal" | "county";
}): Promise<PreviewSuggestionsResult> {
  const ctx = await getCreatorContext({ require: "add_local_officials" });
  if (!ctx.ok) return { ok: false, error: "Sign in as an admin or advocate leader." };

  const stateRaw = input.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(stateRaw)) return { ok: false, error: "Invalid state." };
  const localityNorm = normalizeLocality(input.locality, stateRaw) ?? input.locality;
  const city = localityNorm.replace(/,\s*[A-Z]{2}$/, "");

  const suggestion = await suggestLocalOfficials({ city, state: stateRaw, level: input.level, caller: "admin-inline-suggest" });
  if ("error" in suggestion) {
    // An unincorporated place (CDP) has NO city government — this can never
    // resolve as municipal. Tell the truth (and where the reps actually are)
    // instead of "check back shortly", which would loop forever.
    if (suggestion.unincorporated) {
      return {
        ok: false,
        error: suggestion.parentAdmin
          ? `📍 ${localityNorm} is an unincorporated community — no city government of its own. Its local government is ${suggestion.parentAdmin}. Reject this municipal request; residents are covered at the county level.`
          : `📍 ${localityNorm} is an unincorporated community (CDP) with no municipal government. Reject this municipal request.`,
      };
    }
    // De-Gemini'd: a Legistar miss returns a transient "queued for batch"
    // result. Surface it as an informational note, not a red error box. The
    // row's LastAttemptNote says what the batch's last try actually hit — this
    // used to promise "check back shortly" even for sites no retry can read.
    if (suggestion.transient) {
      return {
        ok: false,
        info: true,
        error: "🕒 This city isn't on Legistar, so there's no instant lookup. The cloud batch (web search + free AI) works it every ~6 hours — see its last try above. If it says retrying won't help, use “Add by hand”.",
      };
    }
    return { ok: false, error: friendlyGroundingError(suggestion.error) };
  }

  const db = admin();
  const { data: existing } = await db
    .from("legislators")
    .select("full_name")
    .eq("level", input.level)
    .eq("locality", localityNorm)
    .eq("active", true);

  const results: SuggestionWithTier[] = [];
  for (const o of suggestion.officials) {
    // Legistar officials are authoritative clerk data — skip the page fetch.
    const v = o.source_kind === "legistar"
      ? { ok: true as const, tier: "verified" as const, matchedAt: o.source_url ?? "", pageSnippet: o.source_note ?? "Official clerk roster" }
      : await verifyOfficialAgainstSource({
          fullName: o.full_name,
          sourceUrl: o.source_url,
          localityHint: localityNorm,
        });
    const exists = hasSameOfficial(existing, o.full_name);
    if (v.ok) {
      results.push({
        ...o,
        tier: v.tier,
        verifier_note: v.pageSnippet,
        already_exists: exists,
      });
    } else {
      results.push({
        ...o,
        tier: "rejected",
        verifier_note: `${v.reason}${v.detail ? ` (${v.detail})` : ""}`,
        already_exists: exists,
      });
    }
  }

  return {
    ok: true,
    locality: localityNorm,
    officials: results,
    sources: suggestion.sources,
  };
}

export type AcceptSelectedResult =
  | { ok: true; inserted: number; alreadyExisted: number }
  | { ok: false; error: string };

/**
 * Accept a subset of suggested officials inline. Inserts them into
 * legislators + marks the matching local_rep_requests fulfilled.
 */
export async function acceptSelectedOfficials(input: {
  state: string;
  locality: string;
  level: "municipal" | "county";
  officials: Array<SuggestedOfficial & { tier: "verified" | "tentative" | "rejected"; verifier_note?: string }>;
  sources: string[];
}): Promise<AcceptSelectedResult> {
  const ctx = await getCreatorContext({ require: "add_local_officials" });
  if (!ctx.ok) return { ok: false, error: "Sign in as an admin or advocate leader." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { ok: false, error: mfaErr };

  const stateRaw = input.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(stateRaw)) return { ok: false, error: "Invalid state." };
  const localityNorm = normalizeLocality(input.locality, stateRaw) ?? input.locality;

  const db = admin();
  const cap = (s: string | null | undefined, n: number) =>
    s ? s.slice(0, n).trim() || null : null;

  const { data: existing } = await db
    .from("legislators")
    .select("full_name")
    .eq("level", input.level)
    .eq("locality", localityNorm)
    .eq("active", true);

  const sourcesLine = input.sources.length > 0 ? `- AI-cited: ${input.sources.join(", ")}` : null;
  const rows: Record<string, unknown>[] = [];
  let alreadyExisted = 0;
  for (const o of input.officials) {
    if (hasSameOfficial(existing, o.full_name)) {
      alreadyExisted++;
      continue;
    }
    rows.push({
      full_name: cap(o.full_name, 120) ?? "Unknown",
      state: stateRaw,
      role: o.role,
      locality: localityNorm,
      title: cap(o.title, 120),
      district: cap(o.district, 30),
      email: cap(o.email, 254),
      phone: cap(o.phone, 30),
      website: cap(o.website, 500),
      party: cap(o.party, 60),
      level: input.level,
      body: input.level === "municipal" ? "city_council" : "county_commission",
      active: true,
      term_end_date: o.term_end_date,
      verified_sources_md: [
        `- Tier: **${o.tier}**${o.tier === "tentative" ? " (admin spot-check recommended)" : ""}`,
        `- Accepted by ${ctx.email ?? ctx.userId} on ${new Date().toISOString().slice(0, 10)}`,
        o.source_url ? `- Source: ${o.source_url}` : null,
        o.verifier_note ? `- Verifier: "${o.verifier_note.slice(0, 240)}"` : null,
        sourcesLine,
      ]
        .filter(Boolean)
        .join("\n"),
      last_synced_at: new Date().toISOString(),
    });
  }

  if (rows.length === 0 && alreadyExisted === 0) {
    return { ok: false, error: "No officials selected." };
  }

  // One at a time: a name the fuzzy check missed but the unique index knows
  // (ux_legislators_local_unique) is already there, not a failure, and must
  // not throw away the rest of the selection.
  let inserted = 0;
  for (const row of rows) {
    const { error } = await db.from("legislators").insert(row);
    if (!error) { inserted++; continue; }
    if (error.code === "23505") { alreadyExisted++; continue; }
    return { ok: false, error: `Couldn't save ${row.full_name}: ${error.message}${inserted ? ` (${inserted} saved before it)` : ""}` };
  }

  // Mark matching pending requests fulfilled
  await db
    .from("local_rep_requests")
    .update({
      status: "fulfilled",
      resolved_at: new Date().toISOString(),
      resolved_by: ctx.userId,
    })
    .eq("state", stateRaw)
    .eq("locality", localityNorm)
    .eq("level", input.level)
    .eq("status", "pending");

  // Notify requesters + residents via the shared RPC (0193) — best-effort.
  // Once status flips to fulfilled the batch/cron queues skip this locality
  // forever, so missing the notify here would never be retried.
  {
    const { error: notifyErr } = await db.rpc("notify_locality_residents", {
      p_state: stateRaw,
      p_locality: localityNorm,
      p_official_names: rows.map((r) => r.full_name),
    });
    if (notifyErr) console.warn("[inline-accept] notify RPC failed:", notifyErr.message);
  }

  try {
    await recordAdminAction({
      action: "local_reps.inline_accept",
      details: {
        locality: localityNorm,
        level: input.level,
        inserted,
        already_existed: alreadyExisted,
      },
    });
  } catch { /* non-fatal */ }

  revalidatePath("/admin/local-rep-requests");
  return { ok: true, inserted, alreadyExisted };
}

/**
 * Read the officials off a page the admin pasted (src/lib/local-reps-from-page.ts),
 * for the same pick-and-accept panel as AI suggest. No writes.
 */
export async function previewFromPage(input: {
  state: string;
  locality: string;
  level: "municipal" | "county";
  url: string;
}): Promise<PreviewSuggestionsResult> {
  const ctx = await getCreatorContext({ require: "add_local_officials" });
  if (!ctx.ok) return { ok: false, error: "Sign in as an admin or advocate leader." };
  const stateRaw = input.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(stateRaw)) return { ok: false, error: "Invalid state." };
  if (input.level !== "municipal" && input.level !== "county") return { ok: false, error: "Invalid level." };
  if (!/^https?:\/\//i.test(input.url.trim())) return { ok: false, error: "Paste the full link, starting with https://" };
  if (!(await checkRateLimit(`localrep-page:${ctx.userId}`, 40, 3600))) return { ok: false, error: "Rate limit reached — try again in a bit." };

  const localityNorm = normalizeLocality(input.locality, stateRaw) ?? input.locality;
  const read = await readOfficialsFromPage({ url: input.url, locality: localityNorm, state: stateRaw, level: input.level });
  if (!read.ok) return { ok: false, error: read.error };

  const { data: existing } = await admin()
    .from("legislators")
    .select("full_name")
    .eq("level", input.level)
    .eq("locality", localityNorm)
    .eq("active", true);
  return {
    ok: true,
    locality: localityNorm,
    // Every name was found on the page itself, so the page is the verification.
    officials: read.officials.map((o) => ({
      ...o, tier: "verified" as const, verifier_note: `Named on ${read.host}`, already_exists: hasSameOfficial(existing, o.full_name),
    })),
    sources: [read.url],
  };
}

/**
 * Close a roster check whose officials are already right: the request is
 * fulfilled with nothing added. For "roster_refresh" rows, which the turnover
 * engine files when it can't confirm a roster by itself.
 */
export async function closeRequestAsCurrent(input: {
  state: string;
  locality: string;
  level: "municipal" | "county";
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const ctx = await getCreatorContext({ require: "add_local_officials" });
  if (!ctx.ok) return { ok: false, error: "Sign in as an admin or advocate leader." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { ok: false, error: mfaErr };
  const stateRaw = input.state.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(stateRaw)) return { ok: false, error: "Invalid state." };
  const { data, error } = await admin()
    .from("local_rep_requests")
    .update({ status: "fulfilled", resolved_at: new Date().toISOString(), resolved_by: ctx.userId, reject_reason: "roster checked: already current" })
    .eq("state", stateRaw)
    .eq("locality", input.locality)
    .eq("level", input.level)
    .eq("status", "pending")
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "Nothing pending for that place (someone may have closed it already)." };
  await recordAdminAction({
    action: "local_rep_request.close_current",
    details: { state: stateRaw, locality: input.locality, level: input.level, closed: data.length },
  });
  revalidatePath("/admin/local-rep-requests");
  return { ok: true };
}
