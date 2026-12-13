"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { recordAdminAction } from "@/lib/audit";
import { getCreatorContext } from "./actions";
import { requireMfaForMutation, requireMfaEnrolled } from "./mfa";
import { checkRateLimit } from "@/lib/rate-limit";
import { screenCampaignTemplate } from "@/modules/campaigns/screen-content";
import { canEditCampaign, campaignsSkipReview } from "./permissions";
import { readEndDate } from "./campaign-lifetime";

const ROLE_OPTIONS = ["us_senate", "us_house", "state_senate", "state_house"] as const;

export type CampaignFormResult =
  | { ok: true; slug: string }
  | { error: string };

function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function readForm(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim().slice(0, 200);
  const blurb = String(formData.get("blurb") ?? "").trim().slice(0, 500) || null;
  const bodyMd = String(formData.get("body_md") ?? "").trim().slice(0, 20000) || null;
  const stateRaw = String(formData.get("state") ?? "").trim().toUpperCase();
  const state = stateRaw === "" || stateRaw === "FEDERAL" ? null : stateRaw;
  const subjectTemplate = String(formData.get("subject_template") ?? "").trim().slice(0, 200);
  const bodyTemplate = String(formData.get("body_template") ?? "").trim().slice(0, 20000);
  const active = formData.get("active") === "on";
  const is_standing = formData.get("is_standing") === "on";
  // undefined = the End date field was not changed: the column is left alone.
  const ends_at = readEndDate(formData);
  const slugRaw = String(formData.get("slug") ?? "").trim().toLowerCase();

  const targetRoles = ROLE_OPTIONS.filter((r) => formData.get(`role_${r}`) === "on");

  const targetLocalityRaw = String(formData.get("target_locality") ?? "").trim().slice(0, 120);
  const targetLocality = targetLocalityRaw || null;

  const allowNonResidents = formData.get("allow_non_residents") === "on";

  // Explicit recipient list — comma-separated UUIDs from the wizard.
  const idsRaw = String(formData.get("target_legislator_ids") ?? "").trim();
  const target_legislator_ids = idsRaw
    ? idsRaw.split(",").map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s))
    : null;

  return {
    title,
    blurb,
    body_md: bodyMd,
    state,
    subject_template: subjectTemplate,
    body_template: bodyTemplate,
    active,
    is_standing,
    ...(ends_at !== undefined ? { ends_at } : {}),
    slug: slugRaw || slugify(title),
    target_roles: targetRoles,
    target_locality: targetLocality,
    target_legislator_ids,
    allow_non_residents: allowNonResidents,
  };
}

function validate(d: ReturnType<typeof readForm>): string | null {
  if (!d.title) return "Title is required.";
  if (!d.subject_template) return "Subject template is required.";
  if (!d.body_template) return "Body template is required.";
  // Either explicit legislator IDs OR target roles must be set
  if ((!d.target_legislator_ids || d.target_legislator_ids.length === 0) && d.target_roles.length === 0) {
    return "Pick at least one target role or specific officials.";
  }
  if (d.state && !/^[A-Z]{2}$/.test(d.state)) return "State must be a 2-letter code.";
  if (d.slug && !/^[a-z0-9-]+$/.test(d.slug)) return "Slug must be lowercase letters/numbers/hyphens only.";
  return null;
}

/**
 * Review gate. Admins, the owner and anyone granted approve_campaigns publish
 * as submitted. Everyone else (Advocate Leaders, and any member granted
 * author_campaigns alone) lands in the review queue with active=false, so an
 * admin checks every leader campaign before members are notified. The stance
 * screen (anti-weaponization PR3) still runs and its verdict is attached to
 * help the reviewer.
 *
 * Decided 2026-11-17 (docs/DECISIONS.md): the tour, the permission catalog
 * and the leader notice all promised review; the code published anything the
 * screen passed. It never mattered in practice, because leaders could not save
 * a campaign at all from 2026-07-26 (#847) until this fix.
 */
async function screenForReview(
  ctx: { isAdmin: boolean; isOwner: boolean; permissions: readonly string[] },
  data: { title: string; subject_template: string; body_template: string },
): Promise<{ active?: boolean; review_state?: string; review_reason?: string }> {
  if (campaignsSkipReview(ctx, ctx.permissions)) return {};
  const screen = await screenCampaignTemplate({
    title: data.title,
    subject: data.subject_template,
    body: data.body_template,
  });
  return {
    active: false,
    review_state: "pending_review",
    review_reason: (
      `Leader campaign, waiting for an admin. AI stance screen: ${screen.pass ? "passed" : "FLAGGED"}, ` +
      `${screen.verdict.stance} (${screen.verdict.confidence.toFixed(2)})` +
      `${screen.errored ? " [screener unavailable]" : ""}. ${screen.verdict.reason}`
    ).slice(0, 500),
  };
}

export async function createCampaign(formData: FormData): Promise<CampaignFormResult> {
  const ctx = await getCreatorContext({ require: "author_campaigns" });
  if (!ctx.ok) return { error: "Sign in as an admin or advocate leader to manage campaigns." };
  // MFA mandatory for leader authoring (PR4); admins/owner keep the soft gate.
  const mfaErr = ctx.isLeader && !ctx.isAdmin && !ctx.isOwner
    ? requireMfaEnrolled(ctx)
    : requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  // Defense-in-depth: bound campaign creation even for a (compromised) leader.
  if (!(await checkRateLimit(`campaign:create:${ctx.userId}`, 30, 3600))) {
    return { error: "Too many campaigns created this hour — slow down." };
  }

  const data = readForm(formData);
  const err = validate(data);
  if (err) return { error: err };

  // Stance screen (PR3): never publish a leader-authored campaign whose
  // message undermines kratom — a flagged template lands in the review queue
  // (active=false) instead of going live.
  const review = await screenForReview(ctx, data);

  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("campaigns")
    .insert({ ...data, ...review, created_by: ctx.userId })
    .select("id, slug")
    .single();

  if (error) return { error: error.message };

  // Append-only template provenance (mig 0204): record the initial template
  // so a later swap-then-revert is reconstructable — the audit log alone
  // never captured the template text. Best-effort; don't block creation.
  await supabase.from("campaign_template_versions").insert({
    campaign_id: row.id,
    subject_template: data.subject_template,
    body_template: data.body_template,
    edited_by: ctx.userId,
  });

  await recordAdminAction({
    action: "campaign_created",
    targetType: "campaign",
    targetId: row.id,
    details: { slug: row.slug, title: data.title, state: data.state, active: data.active },
  });

  redirect(`/campaigns/${row.slug}`);
}

export async function updateCampaign(
  id: string,
  formData: FormData
): Promise<CampaignFormResult> {
  const ctx = await getCreatorContext({ require: "author_campaigns" });
  if (!ctx.ok) return { error: "Sign in as an admin or advocate leader to manage campaigns." };
  // MFA mandatory for leader authoring (PR4); admins/owner keep the soft gate.
  const mfaErr = ctx.isLeader && !ctx.isAdmin && !ctx.isOwner
    ? requireMfaEnrolled(ctx)
    : requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  if (!id) return { error: "Missing id." };

  const data = readForm(formData);
  const err = validate(data);
  if (err) return { error: err };

  // Stance screen (PR3): a leader editing into off-mission / anti-kratom text
  // is bounced to the review queue rather than published live.
  const review = await screenForReview(ctx, data);

  const supabase = await createClient();

  // Snapshot the prior template so we can tell whether this edit actually
  // changed the message (and record the new state in append-only history).
  const { data: prev } = await supabase
    .from("campaigns")
    .select("subject_template, body_template, created_by")
    .eq("id", id)
    .maybeSingle();
  if (!prev) return { error: "Campaign not found." };
  if (!canEditCampaign(ctx.permissions, ctx.userId, prev.created_by as string | null)) {
    return { error: "You can change only the campaigns you wrote. Ask an admin to change this one." };
  }

  const { data: row, error } = await supabase
    .from("campaigns")
    .update({ ...data, ...review })
    .eq("id", id)
    .select("slug")
    .single();

  if (error) return { error: error.message };

  const templateChanged =
    !prev ||
    prev.subject_template !== data.subject_template ||
    prev.body_template !== data.body_template;
  if (templateChanged) {
    await supabase.from("campaign_template_versions").insert({
      campaign_id: id,
      subject_template: data.subject_template,
      body_template: data.body_template,
      edited_by: ctx.userId,
    });
  }

  await recordAdminAction({
    action: "campaign_updated",
    targetType: "campaign",
    targetId: id,
    details: {
      slug: row.slug,
      title: data.title,
      state: data.state,
      active: data.active,
      template_changed: templateChanged,
    },
  });

  redirect(`/campaigns/${row.slug}`);
}

export async function setCampaignActive(id: string, active: boolean) {
  const ctx = await getCreatorContext({ require: "edit_campaigns" });
  if (!ctx.ok) return { error: "Sign in as an admin or advocate leader to manage campaigns." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  const supabase = await createClient();
  const { error } = await supabase.from("campaigns").update({ active }).eq("id", id);
  if (error) return { error: error.message };

  await recordAdminAction({
    action: active ? "campaign_activated" : "campaign_archived",
    targetType: "campaign",
    targetId: id,
  });

  return { ok: true };
}

/**
 * "Start a new round" (PJ round 5, idea 6): every member who already sent this
 * campaign can send it again. Sends from before now stop counting toward the
 * "already sent" lock (src/modules/campaigns/resend-cooldown.ts). For a fresh
 * push, such as a federal campaign after a new DEA order. Admins on any
 * campaign, leaders on their own, like editing it.
 */
export async function startCampaignRound(id: string): Promise<{ ok: true; startedAt: string } | { error: string }> {
  const ctx = await getCreatorContext({ require: "author_campaigns" });
  if (!ctx.ok) return { error: "Sign in as an admin or advocate leader to manage campaigns." };
  const mfaErr = ctx.isLeader && !ctx.isAdmin && !ctx.isOwner
    ? requireMfaEnrolled(ctx)
    : requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  if (!/^[0-9a-f-]{36}$/i.test(String(id ?? ""))) return { error: "Missing id." };
  if (!(await checkRateLimit(`campaign:new-round:${ctx.userId}`, 10, 86_400))) {
    return { error: "Too many new rounds today. Try again tomorrow." };
  }

  const supabase = await createClient();
  const { data: prev } = await supabase
    .from("campaigns")
    .select("slug, created_by, round_started_at")
    .eq("id", id)
    .maybeSingle();
  if (!prev) return { error: "Campaign not found." };
  if (!canEditCampaign(ctx.permissions, ctx.userId, prev.created_by as string | null)) {
    return { error: "You can start a new round only on campaigns you wrote. Ask an admin for this one." };
  }

  const startedAt = new Date().toISOString();
  const { data: row, error } = await supabase
    .from("campaigns")
    .update({ round_started_at: startedAt })
    .eq("id", id)
    .select("id")
    .maybeSingle();
  if (error) return { error: error.message };
  // RLS that refuses an update returns no row and no error.
  if (!row) return { error: "You can't change this campaign." };

  await recordAdminAction({
    action: "campaign_new_round",
    targetType: "campaign",
    targetId: id,
    details: { slug: prev.slug, previous_round_started_at: prev.round_started_at ?? null },
  });
  return { ok: true, startedAt };
}
