/**
 * locality-intel.mjs — compose + upsert the per-locality intelligence record
 * (locality_intel, migration 0192) from a ban-verify result plus derived
 * links into legislators and municipal_meetings.
 *
 * The ban TRUTH stays in bills (0190 two-source gate). This is the intel
 * layer: the locality's legal framework, measures being pushed, who governs
 * it, and when its council meets next — one pass, one record.
 *
 * Degrades gracefully: if the table doesn't exist yet (0192 not applied) or
 * any lookup fails, callers get { ok:false, error } and nothing throws.
 */

/**
 * ONE canonical locality key everywhere: the bare place name, WITHOUT a
 * ", ST" suffix (state lives in its own column). bills.locality sometimes
 * carries the suffix and news extraction doesn't — without this, the same
 * place splits into two contradictory public rows.
 */
export function canonicalLocality(locality) {
  return String(locality ?? "").replace(/,\s*[A-Z]{2}$/i, "").trim();
}

/** Map a ban-verify outcome to a defensible intel legal_status. */
export function legalStatusFrom(result) {
  if (!result?.ok) return "uncertain";
  if (result.outcome === "confirmed") return "banned";
  if (result.outcome === "repealed") return "repealed";
  // held: single-source suspicion stays uncertain; pending evidence is its
  // own state; a clean sweep that found nothing local is no_local_law only
  // when we actually read pages (>=2) — never from an empty search.
  const sources = result.sources ?? [];
  if ((result.pending ?? []).length > 0) return "pending_measure";
  if (sources.length > 0) return "uncertain";
  return (result.pagesChecked ?? 0) >= 2 ? "no_local_law" : "uncertain";
}

/** True when an existing hand-read 'regulated' status must survive a sweep result. */
export function keepsLegalStatus(current, incoming) {
  return current === "regulated" && !["banned", "repealed", "regulated"].includes(incoming);
}

export function composeSourcesMd(sources) {
  return (sources ?? [])
    .map((s) => `- [${s.tier}] ${s.url}${s.what ? ` — ${s.what}` : ""}`)
    .join("\n") || null;
}

export function composePendingMd(pending) {
  return (pending ?? [])
    .map((p) => `- ${p.note} (${p.url})`)
    .join("\n") || null;
}

export function composeFrameworkMd({ state, locality, result }) {
  if (!result?.ok) return null;
  const lines = [];
  if (result.outcome === "confirmed") {
    lines.push(`**${locality}, ${state}** has a confirmed local kratom ban in force${result.enacted_date ? ` (enacted ${result.enacted_date})` : ""}${result.ordinance_citation ? ` — ${result.ordinance_citation}` : ""}.`);
  } else if (result.outcome === "repealed") {
    lines.push(`**${locality}, ${state}** repealed its local kratom ban${result.repeal_date ? ` on ${result.repeal_date}` : ""}${result.ordinance_citation ? ` (${result.ordinance_citation})` : ""}.`);
  } else if ((result.sources ?? []).length > 0) {
    lines.push(`A local kratom ban in **${locality}, ${state}** is reported but not yet corroborated by two independent sources — held, not published.`);
  } else {
    lines.push(`No local kratom ordinance found for **${locality}, ${state}** (${result.pagesChecked ?? 0} page(s) checked).`);
  }
  if ((result.pending ?? []).length > 0) {
    lines.push(`Pending activity: ${result.pending.length} measure note(s) — see pending measures.`);
  }
  return lines.join("\n\n");
}

/**
 * Upsert the intelligence record for one locality.
 * @returns { ok:true, status } | { ok:false, error }
 */
export async function upsertLocalityIntel({ sb, state, locality: rawLocality, scope, result, sweepNote, dry = false }) {
  const st = String(state).toUpperCase();
  const locality = canonicalLocality(rawLocality);
  const lvl = scope ?? (/\b(county|parish|borough)\b/i.test(locality) ? "county" : "municipal");

  // Derived links — best-effort, never fatal.
  let officialsCount = 0;
  try {
    const { count } = await sb.from("legislators")
      .select("id", { count: "exact", head: true })
      .eq("state", st).eq("active", true)
      .in("level", ["municipal", "county"])
      .ilike("locality", `${locality}%`);
    officialsCount = count ?? 0;
  } catch { /* best-effort */ }

  let nextMeetingAt = null;
  try {
    const { data } = await sb.from("municipal_meetings")
      .select("meeting_at")
      .eq("state", st).eq("moderation_status", "approved")
      .gte("meeting_at", new Date().toISOString())
      .ilike("locality", `${locality}%`)
      .order("meeting_at", { ascending: true })
      .limit(1);
    nextMeetingAt = data?.[0]?.meeting_at ?? null;
  } catch { /* best-effort */ }

  const row = {
    state: st,
    locality,
    scope: lvl,
    legal_status: legalStatusFrom(result),
    legal_framework_md: composeFrameworkMd({ state: st, locality, result }),
    ordinance_citation: result?.ordinance_citation ?? null,
    ordinance_url: (result?.sources ?? []).find((s) => s.tier === "authoritative")?.url ?? null,
    pending_measures_md: composePendingMd(result?.pending),
    pending_count: (result?.pending ?? []).length,
    officials_count: officialsCount,
    next_meeting_at: nextMeetingAt,
    sources_md: composeSourcesMd(result?.sources),
    sweep_status: result?.ok ? "swept" : "failed",
    sweep_note: sweepNote ?? (result?.ok ? result.reason ?? null : result?.reason ?? "verify failed"),
    swept_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (dry) return { ok: true, status: "dry", row };
  try {
    // A 'regulated' status is read by hand from the ordinance (the sweep can't
    // produce it). Only a ban or a repeal outranks it; a weaker result keeps
    // the legal fields and refreshes the rest.
    const { data: cur } = await sb.from("locality_intel").select("legal_status").eq("state", st).eq("locality", locality).maybeSingle();
    if (keepsLegalStatus(cur?.legal_status, row.legal_status)) {
      for (const k of ["legal_status", "legal_framework_md", "ordinance_citation", "ordinance_url", "sources_md"]) delete row[k];
    }
    const { error } = await sb.from("locality_intel").upsert(row, { onConflict: "state,locality" });
    if (error) return { ok: false, error: error.message };
    return { ok: true, status: row.sweep_status };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * Scheduled re-check (owner ask 2026-11-03: "if nothing is found then set a
 * scheduled run for an appropriate time to check again later"). Local action
 * appears with no warning, so finding nothing is never final:
 *   - a failed sweep is tried again 60 days after its last attempt;
 *   - a "no local law" or "uncertain" result is re-swept after 90 days.
 * A row whose note starts "not a place" is never re-checked: it came from a
 * wrong-state match (Spokane, DE; Eupora, HI) and no search will help it.
 */
export const RECHECK = { failedDays: 60, quietDays: 90, retries: 2 };
const DAY = 86_400_000;

export function recheckDue(row, now = Date.now()) {
  if (/^not a place/i.test(row.sweep_note ?? "")) return false;
  const age = (iso) => (iso ? now - Date.parse(iso) : Infinity);
  if (row.sweep_status === "failed") return age(row.last_attempt_at) > RECHECK.failedDays * DAY;
  if (row.sweep_status === "swept" && ["no_local_law", "uncertain"].includes(row.legal_status)) {
    return age(row.swept_at ?? row.last_attempt_at) > RECHECK.quietDays * DAY;
  }
  return false;
}

/** Queue a locality for the nightly sweep (no-op if a row already exists). */
export async function queueLocalityIntel({ sb, state, locality, scope }) {
  try {
    const { error } = await sb.from("locality_intel").upsert(
      { state: String(state).toUpperCase(), locality: canonicalLocality(locality), scope: scope ?? "municipal" },
      { onConflict: "state,locality", ignoreDuplicates: true },
    );
    return { ok: !error, error: error?.message };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
