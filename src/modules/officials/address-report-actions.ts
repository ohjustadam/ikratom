"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit } from "@/lib/rate-limit";
import { getAdminContext } from "@/modules/admin/actions";
import { requireMfaForMutation } from "@/modules/admin/mfa";
import { recordAdminAction } from "@/lib/audit";
import { addressReportInput, correctionNote } from "./address-report";

/**
 * "This official asked to be written at another address" (PJ round 5, bug 11:
 * CO Sen. Rod Pelton's auto-reply says his official inbox isn't read and
 * names another). A member reports it; an admin applies or dismisses it on
 * /admin/address-reports. Never auto-swapped (migration 0347).
 */
export async function reportOfficialAddress(input: {
  legislatorId: string;
  email: string;
  note?: string;
}): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in to report an address." };
  const v = addressReportInput(input);
  if ("error" in v) return v;
  if (!(await checkRateLimit(`official-address-report:${user.id}`, 10, 86_400))) {
    return { error: "You've sent a lot of reports today. Try again tomorrow." };
  }

  const svc = createServiceRoleClient();
  const { data: leg } = await svc.from("legislators").select("id, email").eq("id", v.legislatorId).maybeSingle();
  if (!leg) return { error: "We couldn't find that official." };
  if (String(leg.email ?? "").trim().toLowerCase() === v.email) {
    return { error: "That's already the address we use for this official." };
  }
  const { error } = await svc.from("official_address_corrections").insert({
    user_id: user.id,
    legislator_id: v.legislatorId,
    reported_email: v.email,
    note: v.note,
  });
  if (error) {
    if (error.code === "23505") return { error: "You already reported this address. An admin will review it." };
    console.error("[address-report] insert failed:", error.message);
    return { error: "We couldn't save that. Please try again." };
  }
  return { ok: true };
}

/** Apply (switch the official's address) or dismiss one report. Admins only. */
export async function resolveAddressReport(
  id: string,
  decision: "applied" | "dismissed",
): Promise<{ ok: true } | { error: string }> {
  const ctx = await getAdminContext({ require: "edit_legislators" });
  if (!ctx.ok) return { error: "Not authorized." };
  const mfaErr = requireMfaForMutation(ctx);
  if (mfaErr) return { error: mfaErr };
  if (!/^[0-9a-f-]{36}$/i.test(String(id ?? "")) || (decision !== "applied" && decision !== "dismissed")) {
    return { error: "Bad request." };
  }

  const svc = createServiceRoleClient();
  const { data: report } = await svc
    .from("official_address_corrections")
    .select("id, legislator_id, reported_email, status")
    .eq("id", id)
    .maybeSingle();
  if (!report) return { error: "Report not found." };
  if (report.status !== "open") return { error: "Someone already handled this report." };

  let oldEmail: string | null = null;
  if (decision === "applied") {
    const { data: leg } = await svc
      .from("legislators")
      .select("id, email, verified_sources_md")
      .eq("id", report.legislator_id)
      .maybeSingle();
    if (!leg) return { error: "That official is gone." };
    oldEmail = leg.email ?? null;
    const today = new Date().toISOString().slice(0, 10);
    // The note keeps the contact refresh and the roster checker from putting
    // the old address back (rejectedEmails in scripts/lib/legislator-contacts.mjs).
    // The email change stamps email_changed_at, which reopens the resend lock
    // for members whose letters went to the unread inbox.
    const md = [leg.verified_sources_md, correctionNote(oldEmail, report.reported_email, today)].filter(Boolean).join("\n");
    const { error } = await svc
      .from("legislators")
      .update({ email: report.reported_email, verified_sources_md: md })
      .eq("id", leg.id);
    if (error) return { error: "Could not update the official's address." };
  }

  // Every open report of the same address for this official is settled at once.
  const { error } = await svc
    .from("official_address_corrections")
    .update({ status: decision, reviewed_by: ctx.userId, reviewed_at: new Date().toISOString() })
    .eq("legislator_id", report.legislator_id)
    .eq("reported_email", report.reported_email)
    .eq("status", "open");
  if (error) return { error: "Could not update the report." };

  await recordAdminAction({
    action: decision === "applied" ? "official_address_applied" : "official_address_dismissed",
    targetType: "legislator",
    targetId: report.legislator_id,
    details: { report_id: id, reported_email: report.reported_email, previous_email: oldEmail },
  });
  revalidatePath("/admin/address-reports");
  return { ok: true };
}
