/**
 * The made-up member who appears in every tutorial picture, and the made-up
 * community around them. None of these people, posts or groups are real.
 * Officials, bills and news are NOT here: those come from the public site.
 */
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const DEMO_ID = ID(1);
const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();

export const demoUser = (role) => ({
  id: DEMO_ID,
  aud: "authenticated",
  role: "authenticated",
  email: "jordan@example.com",
  email_confirmed_at: ago(2400),
  created_at: ago(2400),
  app_metadata: { provider: "email" },
  user_metadata: { demo: role },
  identities: [],
});

const PEOPLE = [
  { id: ID(2), username: "sooner_advocate", state: "OK" },
  { id: ID(3), username: "leaf_and_law", state: "TX" },
  { id: ID(4), username: "plainsmom", state: "KS" },
  { id: ID(5), username: "redriver_vet", state: "OK" },
];

export const demoProfile = (role) => ({
  id: DEMO_ID,
  full_name: "Jordan Rivera",
  email: "jordan@example.com",
  // Without this, example.com reads as a paid Google account with higher limits.
  email_provider_tier: "gmail_free",
  phone: null,
  street: "123 Main St",
  city: "Norman",
  state: "OK",
  zip: "73069",
  county: "Cleveland County",
  congressional_district: "4",
  state_senate_district: "16",
  state_house_district: "44",
  is_shop_owner: role === "shop",
  shop_name: role === "shop" ? "Prairie Tea House" : null,
  is_medical_professional: false,
  is_admin: false,
  is_owner: false,
  is_advocate_leader: role === "leader",
  leader_tour_pending: false,
  leader_acknowledged_at: role === "leader" ? ago(900) : null,
  public_key: null,
  onboarded_at: ago(2300),
  forum_post_count: 6,
  action_streak_days: 5,
  last_action_date: new Date().toISOString().slice(0, 10),
  longest_streak_days: 12,
  locale: "en",
  vendor_status: "none",
  username: "jordan_in_norman",
  username_chosen: true,
  avatar_url: null,
  kratom_story: "Kratom leaf tea helped me get back to coaching my daughter's softball team. I buy from a shop that lab-tests every batch and checks ID.",
  kratom_years: 6,
  advocate_type: role === "shop" ? "shop_owner" : "consumer",
  lose_if_banned: "The routine that lets me work full days and coach in the evening.",
  profile_visibility: "members",
  invite_code: "JORDAN7",
  seven_oh_stance: null,
  kratom_focus: null,
  ui_theme: null,
  ui_accent: null,
  ui_accent_hex: null,
  ui_mode: null,
  points_total: 240,
  tour_seen: { "pulse-news": ago(500), "campaign-personalize": ago(500), "character-fields": ago(500), "intel-submit": ago(500), "leader-tools": ago(500), "site-tour-2026-12": ago(1) },
  state_answered_at: ago(2300),
  intel_approved_count: 2,
  intel_tier: "rookie",
  lounge_seen_at: ago(1),
  last_seen_at: ago(0),
  created_at: ago(2400),
});

const publicRow = (p) => ({
  user_id: p.id, id: p.id, username: p.username, avatar_url: null, state: p.state, advocate_type: "consumer",
  is_advocate_leader: p.id === ID(2), is_admin: false, is_owner: false, power_user_at: null, forum_post_count: 14, full_name: null,
});

const thread = (n, title, body, tag, posts, who, hours) => ({
  id: ID(100 + n), state: "OK", locality: null, author_id: who, author_state: "OK", title, body, tag, residents_only: false,
  pinned: false, locked: false, post_count: posts, upvote_count: posts * 2, helpful_count: posts, last_activity_at: ago(hours),
  created_at: ago(hours + 30), updated_at: ago(hours), edited_at: null, moderation_status: "visible", community_id: null,
  system_generated: false, is_state_digest: false, edited_by_moderator: false,
});

const chat = (n, who, body, mins) => ({ id: ID(300 + n), user_id: who, room: "lounge", body, created_at: ago(mins / 60) });

const NOTIFY = {
  user_id: DEMO_ID, in_app: true, email: true, digest: "daily", daily_brief_push: true, push_min_interval_minutes: 10, last_push_at: null,
  quiet_hours_start: "21:00:00", quiet_hours_end: "08:00:00", dnd_enabled: false, timezone: "America/Chicago", updated_at: ago(500),
  ...Object.fromEntries(["state_campaigns", "local_campaigns", "federal_campaigns", "bills", "local_reps", "news", "meetings", "community", "announcements", "nonresident_campaigns", "voting_reminder", "state_briefings", "groups"].map((k) => [`notify_${k}`, true])),
};

export const demoTables = (role) => ({
  profiles: [demoProfile(role)],
  user_dashboard_layouts: [],
  lounge_prefs: [{ user_id: DEMO_ID, keep_open: false, text_size: 0, easy_font: false, high_contrast: false, theme: "forest", updated_at: ago(100) }],
  notification_preferences: [NOTIFY],
  // Never a real reporter's address in a picture.
  press_contacts: [],
  push_subscriptions: [],
  email_integrations: role === "no-email" ? [] : [{ user_id: DEMO_ID, provider: "gmail", account_email: "jordan@example.com", connected_at: ago(700), last_used_at: ago(20), last_error: null, scopes: "send", refresh_token: "demo" }],
  notifications: [
    { id: ID(401), user_id: DEMO_ID, kind: "bill_update", title: "Oklahoma bill update", body: "A kratom bill you follow has a new action.", link: "/bills", read_at: null, created_at: ago(3), pushed_at: null },
    { id: ID(402), user_id: DEMO_ID, kind: "campaign", title: "New campaign for Oklahoma", body: "A letter to your legislators is ready to send.", link: "/campaigns", read_at: null, created_at: ago(20), pushed_at: null },
    { id: ID(403), user_id: DEMO_ID, kind: "meeting", title: "Hearing in your state this week", body: "See the date, the room and how to speak.", link: "/calendar", read_at: ago(40), created_at: ago(50), pushed_at: null },
  ],
  // "sending": part of the way through a send. No campaign_id, so it matches any letter.
  campaign_send_batches: role === "sending" ? [{ id: ID(601), user_id: DEMO_ID, status: "sending", total_count: 10, sent_count: 6, failed_count: 0, pause_reason: null, provider: "gmail", provider_tier: "gmail_free", created_at: ago(0.05) }] : [],
  campaign_send_batch_items: [],
  user_notification_prefs: [],
  blocked_users: [], user_blocks: [], dm_participants: [], dm_conversations: [], dm_messages: [],
  leader_invites: [], saved_searches: [], user_badges: [], campaign_actions: [], campaign_sends: [], call_logs: [],
  user_saved_searches: [], user_custom_reminders: [],
  stories: [], content_reports: [], friendships: [], account_photos: [],
  forum_threads: [
    thread(1, "What I said at the Norman town hall (and what got a nod)", "I kept it under two minutes and led with the age check at my shop.", "strategy", 9, ID(2), 2),
    thread(2, "First letter sent! What should I do next?", "Took about a minute with Personalize. Is calling worth it too?", "question", 6, ID(5), 5),
    thread(3, "Template: thank-you note after a legislator replies", "Short, polite, and it keeps the door open. Copy it if it helps.", "strategy", 12, ID(2), 9),
  ],
  forum_posts: [],
  chat_messages: [
    chat(1, ID(2), "Morning all. The Oklahoma letter is up, took me one minute.", 34),
    chat(2, ID(3), "Sent mine from Texas to friends in Tulsa 👍", 28),
    chat(3, ID(5), "Anyone going to the hearing? I can carpool from Moore.", 17),
    chat(4, ID(4), "Welcome to the new folks! Start with Campaigns.", 6),
  ],
  chat_reactions: [], chat_prefs: [],
  coalitions: [
    { id: ID(501), slug: "norman-neighbors", name: "Norman Neighbors for Leaf", description: "Friends in Cleveland County who show up to meetings together.", state: "OK", owner_id: ID(2), is_public: true, created_at: ago(1500), updated_at: ago(20), featured_campaign_id: null, featured_note: null, featured_set_at: null, cover_theme: null, listing_requested_at: ago(1400), listing_approved_at: ago(1390) },
    { id: ID(502), slug: "ok-shop-owners", name: "Oklahoma Shop Owners", description: "Age checks, lab tests and letters to the Capitol.", state: "OK", owner_id: ID(5), is_public: true, created_at: ago(1200), updated_at: ago(30), featured_campaign_id: null, featured_note: null, featured_set_at: null, cover_theme: null, listing_requested_at: ago(1100), listing_approved_at: ago(1090) },
  ],
  coalition_members: [
    { coalition_id: ID(501), user_id: DEMO_ID, role: "member", joined_at: ago(700) },
  ],
});

/** readPublic: reads the live site's public data, for ids that have to be real. */
export const demoRpc = (role, readPublic) => ({
  // "sender": has already sent a few letters, so the "Not sent yet" filter shows.
  my_campaign_history: role !== "sender" ? [] : async () => (await readPublic("/rest/v1/campaigns?select=id&active=eq.true&order=created_at.desc&limit=12&offset=20"))
    .map((c, i) => ({ campaign_id: c.id, last_sent_at: ago(40 + i * 30), sends: 10 })),
  get_public_profiles: PEOPLE.map(publicRow),
  get_public_profile: PEOPLE.slice(0, 1).map(publicRow),
  check_rate_limit: true,
  rate_limit_hit: true,
  lounge_unread_count: 2,
  get_my_invite_summary: [{ invite_code: "JORDAN7", joined_count: 3, acted_count: 2, total_joined: 3, total_acted: 2 }],
  is_admin: false,
  is_owner: false,
});

/** RPCs that only read public data, so they may reach the real project. */
export const readOnlyRpcs = new Set(["get_public_bop_sources", "get_public_bop_findings"]);
