/**
 * chicago-clerk.mjs — pure mappers for the Chicago City Clerk's public API
 * (https://api.chicityclerkelms.chicago.gov, keyless, documented at that URL).
 *
 * Chicago left Legistar: the clerk's eLMS is the record now. Field names are
 * mapped to the Legistar webapi's, so one detector reads both.
 */
export const CHICAGO_API = "https://api.chicityclerkelms.chicago.gov";
export const CHICAGO_SITE = "https://chicityclerkelms.chicago.gov";

/** Clerk files that list business to be taken up. Notices and summaries are not agendas. */
const AGENDA_FILE = /^(agenda|unfinished business)$/i;

/** /meeting-agenda list row → webapi-shaped event. `date` is true UTC. */
export function chicagoEvent(m) {
  const files = (m.files ?? []).filter((f) => AGENDA_FILE.test(f.attachmentType ?? "") && /^https:\/\//.test(f.path ?? ""));
  return {
    EventId: m.meetingId,
    EventBodyName: m.body || null,
    EventDate: m.date ?? null,
    EventUtc: m.date ?? null,
    EventLocation: m.location || null,
    EventAgendaFile: files.find((f) => /^agenda$/i.test(f.attachmentType))?.path ?? null,
    EventAgendaFiles: files.map((f) => f.path),
    EventInSiteURL: `${CHICAGO_SITE}/Meeting/?meetingId=${m.meetingId}`,
    EventOff: /\b(cancell?ed|deferred|postponed)\b/i.exec(m.status ?? "")?.[1].toLowerCase() ?? null,
  };
}

/** /meeting-agenda/{id} → agenda items. Often empty until after the meeting; the PDF is the agenda before that. */
export function chicagoItems(detail) {
  return (detail?.agenda?.groups ?? []).flatMap((g) => g.items ?? [])
    .map((i) => ({
      EventItemTitle: i.matterTitle || i.agendaItemDescription || "",
      EventItemMatterFile: i.recordNumber || null,
      EventItemAgendaNote: i.comment || null,
    }))
    .filter((i) => i.EventItemTitle || i.EventItemAgendaNote);
}

/** /person records → the sitting mayor, whom the clerk files under ward "Mayor". Null unless exactly one is active. */
export function chicagoMayor(people) {
  const sitting = (people ?? []).filter((p) => p.ward === "Mayor" && p.isActive === true);
  if (sitting.length !== 1) return null;
  const [p] = sitting;
  return {
    name: p.displayName,
    email: /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((p.email ?? "").trim()) ? p.email.trim() : null,
    phone: (p.phone || p.phone2 || "").trim() || null,
    website: /^https?:\/\/[^\s@]+$/i.test(p.site ?? "") ? p.site : null,
  };
}

/** /body "City Council" record → sitting alderpersons. */
export function chicagoMembers(body, today) {
  const day = (d) => (d ? String(d).slice(0, 10) : null);
  return (body?.members ?? [])
    .filter((m) => m.isActive === true && /^\d+$/.test(m.ward ?? "")
      && (!m.startDate || day(m.startDate) <= today) && (!m.endDate || day(m.endDate) >= today))
    .map((m) => ({
      name: m.displayName,
      district: String(Number(m.ward)),
      title: !m.memberType || m.memberType === "Member" ? "Alderperson" : m.memberType,
      end: day(m.endDate),
      email: /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test((m.email ?? "").trim()) ? m.email.trim() : null,
      phone: (m.phone || m.phone2 || "").trim() || null,
      website: /^https?:\/\/[^\s@]+$/i.test(m.site ?? "") ? m.site : null,
    }));
}
