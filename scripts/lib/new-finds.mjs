/**
 * new-finds.mjs — tell the owner when a town's OWN document names kratom and
 * nothing else on the site knows about it.
 *
 * The readers (scan-open-agendas.mjs) file upcoming meetings for review. A
 * document of a meeting that already happened is only noted on agenda_sources,
 * and nobody saw that note: North Chicago IL had a ban on whole-leaf kratom on
 * its 2026-12-21 agenda, Northlake IL an ordinance on 12-07, and neither town
 * was in our news. Such a find is not filed as an alert, because the review
 * queue can approve one on its own and members would hear of a vote that is
 * over. The owner gets one note per run instead.
 */
const cityOf = (place) => place.replace(/, [A-Z]{2}$/, "");
const literal = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * A document newer than the last one we noted there, and not filed as a meeting.
 * @param {{ before?: string | null, on?: string | null, filed?: boolean }} f
 */
export const isNewFind = ({ before = null, on = null, filed = false }) => !!on && !filed && !(before >= on);

/** Do we already follow this place: a vote watched, a meeting on file, a story? */
export async function alreadyFollowed(sb, place) {
  const city = literal(cityOf(place)), state = place.slice(-2);
  const found = await Promise.all([
    sb.from("local_vote_watches").select("id").eq("state", state).ilike("place", `${city}%`).limit(1),
    sb.from("municipal_meetings").select("id").eq("state", state).ilike("locality", `${city}%`).neq("moderation_status", "rejected").limit(1),
    sb.from("policy_alerts").select("id").eq("locality", state).eq("moderation_status", "approved").ilike("title", `%${city}%`).limit(1),
  ]);
  // An unanswered question is not a yes: better one note too many than a town nobody hears about.
  return found.some((r) => !r.error && r.data?.length > 0);
}

/** @param {{ place: string, on: string, url: string, quote?: string, followed?: boolean }[]} finds */
export function findsNote(finds) {
  const fresh = finds.filter((f) => !f.followed).sort((a, b) => b.on.localeCompare(a.on)), known = finds.filter((f) => f.followed);
  if (!fresh.length) return null;
  const shown = fresh.slice(0, 10);
  return {
    title: fresh.length === 1 ? `Kratom in a town document: ${fresh[0].place}` : `Kratom in the documents of ${fresh.length} towns we don't follow yet`,
    body: [
      "Our reader found kratom in documents on these towns' own websites, and nothing on iKratom covers them yet. Nothing was published and no member was told.",
      ...shown.map((f) => `${f.place}, document dated ${f.on}\n${f.quote ? `"${f.quote}"\n` : ""}${f.url}`),
      ...(fresh.length > shown.length ? [`And ${fresh.length - shown.length} more: ${fresh.slice(shown.length).map((f) => f.place).join("; ")}`] : []),
      ...(known.length ? [`Also seen, already followed: ${known.map((f) => f.place).join("; ")}`] : []),
    ].join("\n\n"),
  };
}
