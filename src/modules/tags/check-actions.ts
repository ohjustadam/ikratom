"use server";

import { createClient } from "@/lib/supabase/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { checkRateLimit } from "@/lib/rate-limit";
import {
  addedTags, closestHandle, parseTags,
  MAX_GROUP_TAGS, MAX_MENTIONS_PER_MESSAGE, MAX_MENTIONS_PER_POST, TAG_WORDS,
} from "@/lib/mentions";
import { crowdIds, crowdWho, groupTagState, isSiteOwner } from "./audience";
import { EMPTY_CHECK, EMPTY_CONTEXT, type TagCheck, type TagContext, type TagPlace } from "./types";

/**
 * What a text box asks the server about tags: who to suggest, and whether a
 * post's tags will reach anyone. Nothing here lists or searches members.
 *
 *   - Outside groups the box suggests only people already on the page, as the
 *     Lounge always has. This file never sends a list of names for it.
 *   - Inside a group it sends that group's usernames, to its members only.
 *     They can already read the same list on the group's page.
 *   - A tagged name is looked up exactly. When nobody has it, at most ONE
 *     near-identical public name comes back (closest_member_handle, 0372),
 *     and the whole check is rate limited.
 */

const MAX_TEXT = 20_500;

type GroupRow = { id: string; slug: string; name: string; is_public: boolean };

async function viewer() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return { supabase, user };
}

/** The group, only if the caller is in it (RLS and the member row both say so). */
async function myGroup(supabase: Awaited<ReturnType<typeof createClient>>, userId: string, slug: string): Promise<GroupRow | null> {
  const { data: g } = await supabase.from("coalitions").select("id, slug, name, is_public").eq("slug", String(slug)).maybeSingle();
  if (!g) return null;
  const { data: m } = await supabase.from("coalition_members").select("user_id")
    .eq("coalition_id", g.id).eq("user_id", userId).maybeSingle();
  return m ? (g as GroupRow) : null;
}

async function memberHandles(supabase: Awaited<ReturnType<typeof createClient>>, groupId: string): Promise<string[]> {
  const { data: rows } = await supabase.from("coalition_members").select("user_id").eq("coalition_id", groupId).limit(1000);
  const ids = (rows ?? []).map((r) => r.user_id as string);
  if (ids.length === 0) return [];
  const { data } = await supabase.rpc("get_public_profiles", { p_ids: ids });
  return ((data ?? []) as { username: string | null }[]).map((p) => p.username?.toLowerCase()).filter((u): u is string => !!u);
}

export async function getTagContext(place: TagPlace): Promise<TagContext> {
  const { supabase, user } = await viewer();
  if (!user || !(await checkRateLimit(`tags:context:${user.id}`, 120, 3600))) return EMPTY_CONTEXT;
  const here = place.kind === "group" ? await myGroup(supabase, user.id, place.slug) : null;
  if (place.kind === "group" && !here) return EMPTY_CONTEXT;

  const [{ data: me }, { data: mine }, people] = await Promise.all([
    supabase.from("profiles").select("is_owner").eq("id", user.id).maybeSingle(),
    supabase.from("coalition_members").select("coalition_id").eq("user_id", user.id).limit(100),
    here ? memberHandles(supabase, here.id) : [],
  ]);
  const ids = (mine ?? []).map((m) => m.coalition_id as string);
  const { data: groups } = ids.length
    ? await supabase.from("coalitions").select("id, slug, name, is_public").in("id", ids)
    : { data: [] };
  return {
    words: me?.is_owner ? [...TAG_WORDS] : [],
    // A private group is offered only inside itself; anywhere else the tag would give it away.
    groups: ((groups ?? []) as GroupRow[])
      .filter((g) => g.is_public || g.id === here?.id)
      .sort((a, b) => Number(b.id === here?.id) - Number(a.id === here?.id) || a.name.localeCompare(b.name))
      .map((g) => ({ slug: g.slug, name: g.name })),
    people,
  };
}

/**
 * Will these tags reach the people the writer means? Asked before posting.
 * Someone who blocked the writer (or the other way round) is not reported:
 * the answer would tell the writer about the block.
 */
export async function checkTags(place: TagPlace, text: string, previousText?: string): Promise<TagCheck> {
  const { supabase, user } = await viewer();
  if (!user) return EMPTY_CHECK;
  const body = String(text ?? "").slice(0, MAX_TEXT);
  const tags = previousText === undefined ? parseTags(body) : addedTags(String(previousText).slice(0, MAX_TEXT), body);
  if (tags.handles.length + tags.words.length + tags.groups.length === 0) return EMPTY_CHECK;
  if (!(await checkRateLimit(`tags:check:${user.id}`, 60, 600))) return EMPTY_CHECK;

  const here = place.kind === "group" ? await myGroup(supabase, user.id, place.slug) : null;
  if (place.kind === "group" && !here) return EMPTY_CHECK;
  const admin = createServiceRoleClient();

  // A chat line holds fewer names than a post.
  const chat = place.kind === "lounge" || (place.kind === "group" && place.chat === true);
  const cap = chat ? MAX_MENTIONS_PER_MESSAGE : MAX_MENTIONS_PER_POST;
  const names = tags.handles.slice(0, cap);
  const unknown: TagCheck["unknown"] = [];
  if (names.length > 0) {
    if (here) {
      const people = await memberHandles(supabase, here.id);
      for (const name of names) if (!people.includes(name)) unknown.push({ name, closest: closestHandle(name, people) });
    } else {
      const { data } = await admin.from("profiles").select("username").in("username", names);
      const real = new Set((data ?? []).map((p) => p.username as string));
      for (const name of names.filter((n) => !real.has(n))) {
        const { data: near } = await admin.rpc("closest_member_handle", { p_viewer: user.id, p_name: name });
        unknown.push({ name, closest: typeof near === "string" ? near : null });
      }
    }
  }

  const groups: TagCheck["groups"] = [];
  for (const slug of tags.groups.slice(0, MAX_GROUP_TAGS)) {
    const { state, group } = await groupTagState(admin, slug, { userId: user.id, placeGroupId: here?.id ?? null });
    if (state === "used" || state === "unknown" || state === "private") groups.push({ slug, name: group?.name ?? null, state });
  }

  const crowds: TagCheck["crowds"] = [];
  if (tags.words.length > 0 && (await isSiteOwner(admin, user.id))) {
    for (const word of tags.words) {
      const ids = await crowdIds(admin, word, { senderId: user.id, group: here });
      crowds.push({ word, people: ids.length, who: crowdWho(word, here) });
    }
  }
  return { unknown, groups, crowds, overLimit: tags.handles.length > cap ? cap : null };
}
