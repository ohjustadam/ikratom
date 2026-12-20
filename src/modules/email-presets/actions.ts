"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adaptForHiddenHome, buildVars, renderSenderOnly } from "@/modules/campaigns/templates";
import { getSafeMode } from "@/modules/campaigns/safe-mode";
import { wordingText, type SavedWording } from "./wording";

export type EmailPreset = {
  id: string;
  user_id: string;
  name: string;
  body: string;
  signature: string | null;
  created_at: string;
  updated_at: string;
};

// The table also has `tone` and `is_default`. Nothing ever read them, so the page
// stopped asking for them (PJ, 2026-12-19); the columns keep their defaults.
const COLUMNS = "id, user_id, name, body, signature, created_at, updated_at";

export async function listMyEmailPresets(): Promise<EmailPreset[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data } = await supabase
    .from("user_email_presets")
    .select(COLUMNS)
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  return ((data ?? []) as EmailPreset[]);
}

/**
 * The member's saved wording, ready to drop into the letter they have open:
 * their own name, city and state are filled in, the official's fields are left
 * for the letter. In banned-state safe mode, a letter to officials who don't
 * represent them leaves their home out, the same as the campaign page does.
 */
export async function listMySavedWording(letter: { letterState: string | null; outOfArea: boolean }): Promise<SavedWording[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const [{ data: saved, error }, { data: profile }] = await Promise.all([
    supabase.from("user_email_presets").select("id, name, body, signature").eq("user_id", user.id).order("created_at", { ascending: false }),
    supabase.from("profiles").select("full_name, username, city, state, zip, banned_state_safe_mode").eq("id", user.id).single(),
  ]);
  // "Didn't load" must not read as "nothing saved yet".
  if (error) throw new Error("saved wording did not load");
  if (!saved?.length) return [];
  const away = !!letter.outOfArea || (!!letter.letterState && !!profile?.state && letter.letterState !== profile.state);
  const hideHome = away && !!(await getSafeMode(supabase, profile?.state, profile?.banned_state_safe_mode))?.active;
  const vars = buildVars(profile ? { ...profile, street: null } : null, null, []);
  return saved.map((p) => {
    const text = wordingText(p);
    return { id: p.id, name: p.name, text: renderSenderOnly(hideHome ? adaptForHiddenHome(text) : text, vars) };
  });
}

export async function createEmailPreset(input: {
  name: string;
  body: string;
  signature?: string;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };

  const name = (input.name ?? "").trim();
  const body = (input.body ?? "").trim();
  if (name.length < 1 || name.length > 60) return { error: "Give it a name, up to 60 characters." };
  if (body.length < 1 || body.length > 4000) return { error: "Write some wording, up to 4,000 characters." };

  const { data, error } = await supabase
    .from("user_email_presets")
    .insert({
      user_id: user.id,
      name,
      body,
      signature: input.signature?.trim() || null,
    })
    .select(COLUMNS)
    .single();
  if (error) return { error: /limit reached/i.test(error.message) ? "You can save 5. Delete one to make room." : error.message };
  revalidatePath("/account/email-presets");
  return { ok: true, preset: data as EmailPreset };
}

export async function updateEmailPreset(input: {
  id: string;
  name?: string;
  body?: string;
  signature?: string;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };
  if (!/^[0-9a-f-]{36}$/i.test(input.id)) return { error: "Invalid id." };

  const update: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const v = input.name.trim();
    if (v.length < 1 || v.length > 60) return { error: "Give it a name, up to 60 characters." };
    update.name = v;
  }
  if (input.body !== undefined) {
    const v = input.body.trim();
    if (v.length < 1 || v.length > 4000) return { error: "Write some wording, up to 4,000 characters." };
    update.body = v;
  }
  if (input.signature !== undefined) update.signature = input.signature.trim() || null;

  const { error } = await supabase
    .from("user_email_presets")
    .update(update)
    .eq("id", input.id)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  revalidatePath("/account/email-presets");
  return { ok: true };
}

export async function deleteEmailPreset(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Sign in." };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: "Invalid id." };
  const { error } = await supabase
    .from("user_email_presets")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  revalidatePath("/account/email-presets");
  return { ok: true };
}
