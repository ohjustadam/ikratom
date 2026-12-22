import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { getCachedAuthProfile } from "@/lib/supabase/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { readLocale } from "@/modules/auth/actions-locale";
import { hasSupabaseAuthCookie, localeFromCookie } from "@/lib/chrome-cookies";
import { MAX_CLOSED_NOTICES } from "@/lib/closed-notices";
import { tourDue } from "@/modules/tutorials/tour-steps";

/**
 * /api/me — the ONE per-user read the site chrome needs.
 *
 * WHY THIS EXISTS (2026-07-22 outage): the root layout used to await
 * `getCachedAuthProfile()` + `readLocale()`. A cookie read in the ROOT layout
 * opts EVERY route out of static generation, so all 215 pages server-rendered
 * on every hit — 688K function invocations and 12h of Fluid CPU against a 4h
 * allowance, while PostHog recorded 43 human pageviews in the same month.
 * ~16,000 machine requests per human, all of it rendering pages for crawlers.
 *
 * Moving this read here inverts the economics: **crawlers don't execute
 * JavaScript, so they never call this route.** Public pages become static
 * files served from the CDN at zero compute, and per-user work happens once
 * per real browser. Compute now scales with humans, not bots.
 *
 * This route SHOULD be dynamic — it is the one place per-viewer work belongs.
 * Never cache it, never prerender it, and never move these reads back up into
 * a layout. See `private/STATIC_CHROME_PLAN.md`.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export type ChromeMe = {
  userId: string | null;
  username: string | null;
  avatarUrl: string | null;
  fullName: string | null;
  state: string | null;
  // False only when the member has never answered the state question (0259).
  // Undefined column (pre-migration) or a set state both count as answered,
  // so the required prompt can never appear before the database supports it.
  stateAnswered: boolean;
  emailConnected: boolean;
  locale: string;
  isAdmin: boolean;
  isLeader: boolean;
  leaderTourPending: boolean;
  leaderAcknowledged: boolean;
  unreadNotifications: number;
  unreadDms: number;
  // Lounge messages since the member last opened it (0298), capped at 99.
  unreadLounge: number;
  inviteCode: string | null;
  // Has a guided tour they haven't seen yet (src/modules/tutorials/tour-steps.ts).
  tourDue: boolean;
  // Site-wide notices closed on any of their devices (hidden_items, 0369).
  closedNotices: string[];
  ui: {
    theme: string | null;
    accent: string | null;
    accentHex: string | null;
    mode: string | null;
  };
};

const ANON: ChromeMe = {
  userId: null,
  username: null,
  avatarUrl: null,
  fullName: null,
  state: null,
  // Anonymous visitors are never prompted for a state.
  stateAnswered: true,
  emailConnected: false,
  locale: "en",
  isAdmin: false,
  isLeader: false,
  leaderTourPending: false,
  // `true` so a non-leader never flashes the leader-tour banner.
  leaderAcknowledged: true,
  unreadNotifications: 0,
  unreadDms: 0,
  unreadLounge: 0,
  inviteCode: null,
  tourDue: false,
  closedNotices: [],
  ui: { theme: null, accent: null, accentHex: null, mode: null },
};

export async function GET() {
  try {
    // Cookie-less fast path (2026-11-16 credit cut). No Supabase auth cookie
    // means the answer is the anonymous shape whatever else runs, so answer it
    // without touching the database. Before this, every signed-out call first
    // wrote a rate-limit row over the network. The daily residential-proxy
    // crawler (~1,000 IPs at ~13:00 UTC, 11-05..11-16) calls this route
    // directly, and on 11-11 it took 3,228 of the burst's 5,086 origin-seconds
    // at ~6.6 s a call. Real browsers without the cookie never get here
    // (ChromeProvider builds this shape itself, #1149). The rate limit protects
    // the DB reads below, and this path does none. A request carrying any auth
    // cookie, even a forged one, still takes the full rate-limited path.
    // Same rule as the browser: src/lib/chrome-cookies.ts.
    const cookie = (await headers()).get("cookie");
    if (!hasSupabaseAuthCookie(cookie)) {
      return NextResponse.json({ ...ANON, locale: localeFromCookie(cookie) }, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    // This is the one endpoint every real browser hits on every page load, and
    // it does a profile read plus three counts. The cap is deliberately high —
    // normal browsing never approaches 300/min, and shared NAT egress means a
    // tight limit would punish an office or campus before it stopped anyone.
    // Returns the ANON shape rather than an error so the site chrome still
    // renders; a rate-limited reader sees a signed-out header, not a broken page.
    // Independent reads run together (2026-10-04): this route averaged ~3 s
    // at the origin, the header skeleton for every signed-in page view.
    const ip = await getClientIp();
    const [allowed, locale, { userId, profile }] = await Promise.all([
      checkRateLimit(`chrome-me:${ip}`, 300, 60),
      // Locale is resolved for EVERYONE: an anonymous reader can still have a
      // language cookie, and this route is the only place the site reads it
      // (see components/TranslatedText.tsx).
      readLocale().catch(() => "en"),
      getCachedAuthProfile(),
    ]);
    if (!allowed) {
      return NextResponse.json(ANON, {
        status: 429,
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (!userId || !profile) {
      return NextResponse.json({ ...ANON, locale }, {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const isAdmin = !!(profile.is_admin || profile.is_owner);
    const isLeader = isAdmin || !!profile.is_advocate_leader;

    // Counts + invite code are best-effort: the chrome must render even if one
    // of these fails. A failed badge is a cosmetic loss; a thrown route would
    // blank the header on every page.
    // email_integrations is a light self-read (RLS allows own row) that drives
    // the "sync your email" nudge. It lives here rather than on /campaigns so
    // that page can be a cached static file — see src/app/campaigns/page.tsx.
    //
    // These read with the id from the VERIFIED JWT (getCachedAuthProfile) on
    // the cookie-bound client, so RLS still pins every row to this user. The
    // server actions they replace (getUnreadNotificationCount etc.) each made
    // their own auth.getUser() network round trip first; they keep doing so,
    // because a server action is callable from the browser and must not take
    // a user id as an argument.
    const sb = await (await import("@/lib/supabase/server")).createClient();
    const [notifications, dms, invite, integ, lounge, closed] = await Promise.all([
      Promise.resolve(
        sb.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", userId).is("read_at", null),
      ).then((r) => r.count ?? 0).catch(() => 0),
      unreadDmCount(sb, userId).catch(() => 0),
      Promise.resolve(sb.rpc("get_my_invite_summary"))
        .then((r) => ((Array.isArray(r.data) ? r.data[0] : r.data) as { invite_code?: string } | null) ?? null)
        .catch(() => null),
      Promise.resolve(
        // An expired connection keeps its row with a blank token: that is not connected.
        sb.from("email_integrations").select("account_email").eq("user_id", userId).neq("refresh_token", "").maybeSingle(),
      ).then((r) => r.data).catch(() => null),
      // Before 0298 is applied the RPC is missing and this reads 0.
      Promise.resolve(sb.rpc("lounge_unread_count"))
        .then((r) => (typeof r.data === "number" ? r.data : 0))
        .catch(() => 0),
      Promise.resolve(
        sb.from("hidden_items").select("item_key").eq("user_id", userId).like("item_key", "notice:%")
          .order("hidden_at", { ascending: false }).limit(MAX_CLOSED_NOTICES),
      ).then((r) => (r.data ?? []).map((n) => n.item_key as string).reverse()).catch(() => []),
    ]);

    const me: ChromeMe = {
      userId,
      username: profile.username ?? null,
      avatarUrl: profile.avatar_url ?? null,
      fullName: profile.full_name ?? null,
      state: profile.state ?? null,
      // `!== null` on purpose: undefined (column not migrated yet) counts as
      // answered, so the prompt can never fire before 0259 is applied.
      stateAnswered: !!profile.state || profile.state_answered_at !== null,
      emailConnected: !!integ?.account_email,
      locale,
      isAdmin,
      isLeader,
      leaderTourPending: isLeader && !!profile.leader_tour_pending,
      leaderAcknowledged: !isLeader || !!profile.leader_acknowledged_at,
      unreadNotifications: typeof notifications === "number" ? notifications : 0,
      unreadDms: typeof dms === "number" ? dms : 0,
      unreadLounge: lounge,
      inviteCode: invite?.invite_code ?? null,
      tourDue: tourDue(profile.tour_seen),
      closedNotices: closed,
      ui: {
        theme: profile.ui_theme ?? null,
        accent: profile.ui_accent ?? null,
        accentHex: profile.ui_accent_hex ?? null,
        mode: profile.ui_mode ?? null,
      },
    };

    return NextResponse.json(me, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Fail as anonymous rather than 500 — a broken chrome read must never take
    // down the page it renders on.
    return NextResponse.json(ANON, { headers: { "Cache-Control": "no-store" } });
  }
}

type ServerClient = Awaited<ReturnType<typeof import("@/lib/supabase/server").createClient>>;

/** Same count as getUnreadDmCount() in modules/dm/actions, minus its auth round trip. */
async function unreadDmCount(sb: ServerClient, userId: string): Promise<number> {
  const { data: parts } = await sb
    .from("dm_participants")
    .select("conversation_id, last_read_at")
    .eq("user_id", userId);
  if (!parts || parts.length === 0) return 0;
  const counts = await Promise.all(
    parts.map(async (p) => {
      const { count } = await sb
        .from("dm_messages")
        .select("id", { count: "exact", head: true })
        .eq("conversation_id", p.conversation_id)
        .neq("sender_id", userId)
        .gt("created_at", p.last_read_at ?? "1970-01-01");
      return count ?? 0;
    }),
  );
  return counts.reduce((a, b) => a + b, 0);
}
