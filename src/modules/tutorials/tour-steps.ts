/**
 * The guided tour: what it says, to whom, and who still has to see it.
 * Pure data and rules, so tests can check them without a browser. SiteTour.tsx
 * runs it on the dashboard.
 *
 * SITE_TOUR is the version. It is stored per member in profiles.tour_seen, so
 * changing it shows the tour once more to everyone, with no database rewrite.
 * Change it only when the tour itself has changed enough to be worth it.
 */
export const SITE_TOUR = "site-tour-2026-12";

/** Set on this device when the tour ends, in case saving to the account failed. */
export const SITE_TOUR_DEVICE_KEY = "ik:site-tour:done";

/** Has this member still to see the current tour? Unknown means no. */
export function tourDue(tourSeen: unknown): boolean {
  if (!tourSeen || typeof tourSeen !== "object") return false;
  return !(tourSeen as Record<string, unknown>)[SITE_TOUR];
}

export type TourViewer = {
  isShopOwner: boolean;
  isMedical: boolean;
  isLeader: boolean;
  isAdmin: boolean;
  emailConnected: boolean;
};

export type TourStep = {
  id: string;
  title: string;
  /** HTML, written here only. Never put member-written text in it. */
  body: string;
  /** CSS selectors, best first. The first one on screen is used; none means the box sits in the middle. */
  targets?: string[];
  side?: "top" | "bottom" | "left" | "right";
  /** Shows the color buttons inside the box, so a member can pick right there. */
  colors?: boolean;
};

const tour = (name: string) => `[data-tour="${name}"]`;

export function siteTourSteps(v: TourViewer): TourStep[] {
  const steps: TourStep[] = [
    {
      id: "welcome",
      title: "Your two-minute tour",
      body: "See what your dashboard does, pick your colors, and find everything in your settings. Use <b>Next</b>, or the arrow keys. You can stop any time and come back later.",
    },
    {
      id: "briefing",
      title: "Start here each day",
      body: "What changed in your state: bills, open campaigns and unread alerts. Tap any line to open it.",
      targets: [tour("briefing")],
      side: "bottom",
    },
    {
      id: "share",
      title: "Seen a kratom story? Paste the link",
      body: "We tell you if we already have it, and show any letter you can send about it. If it's new, a moderator checks it.",
      targets: [tour("share-link")],
      side: "bottom",
    },
    v.emailConnected
      ? {
          id: "letters",
          title: "Your letters send in one tap",
          body: "Your email is connected. Open a campaign, tap <b>✨ Personalize with my story</b>, read every line, then send. One tap reaches every office on the list.",
          targets: [tour("campaigns")],
          side: "top",
        }
      : {
          id: "letters",
          title: "Send to every office in one tap",
          body: 'Connect your email once in <a href="/account#integrations">Settings → Integrations</a>. After that, one tap sends your letter to every office on a campaign, from your own address.',
          targets: [tour("campaigns")],
          side: "top",
        },
    {
      id: "reps",
      title: "Your officials",
      body: "The people who represent your address, from Congress down to your city council. Email or call from here.",
      targets: [tour("my-reps")],
      side: "top",
    },
    {
      id: "customize",
      title: "Arrange your dashboard",
      body: "Pick a ready-made layout, hide what you don't use, and move the rest up or down with the arrows. Press <b>Save</b> when you like it.",
      targets: ["[data-cockpit-customize-button]"],
      side: "bottom",
    },
    {
      id: "colors",
      title: "Pick your colors",
      body: "Try one now. This button is on every page, and your choice follows you to your other devices. For any color you like, open the full theme studio in Settings → Appearance.",
      targets: [tour("appearance")],
      side: "bottom",
      colors: true,
    },
    {
      id: "alerts",
      title: "Alerts",
      body: 'New campaigns, bill changes and hearings near you land here. Choose what reaches you, and how often, in <a href="/account#notifications">Settings → Notifications</a>.',
      targets: [tour("alerts"), tour("menu")],
      side: "bottom",
    },
    {
      id: "people",
      title: "People to do this with",
      body: "The forum, live chat in the Lounge, local groups, and private messages nobody else can read, not even us. Others only ever see your @username.",
      targets: [tour("tabs"), tour("messages")],
      side: "bottom",
    },
    {
      id: "settings",
      title: "Everything in your settings",
      body: "Your details, profile and privacy, alerts, colors, your email connection, your story for letters, saved searches, your invite link and badges, and a copy of your data.",
      targets: [tour("account"), tour("menu")],
      side: "bottom",
    },
  ];

  if (v.isShopOwner) {
    steps.push({
      id: "shop",
      title: "For your shop",
      body: 'Print the free <a href="/spread">counter card</a>: customers scan it and write to their legislators in about 30 seconds. Say you run a shop in the first line of your letters. It counts.',
    });
  } else if (v.isMedical) {
    steps.push({
      id: "medical",
      title: "Your profession carries weight",
      body: 'Say what you do in the first line of your letters, and add it to <a href="/account/character">your story</a> so Personalize can use it.',
    });
  }
  if (v.isAdmin) {
    steps.push({
      id: "admin",
      title: "Your admin tools",
      body: 'The <b>Admin</b> button holds the review queues and the console. The <a href="/admin/checklist">admin checklist</a> walks through a normal day.',
      targets: [tour("role-tools"), tour("menu")],
      side: "bottom",
    });
  } else if (v.isLeader) {
    steps.push({
      id: "leader",
      title: "Your leader tools",
      body: "The <b>Leader</b> button opens your workshop: campaigns, the forum queue, local officials and field signup. The leader walkthrough is in the Tutorials card.",
      targets: [tour("role-tools"), tour("menu")],
      side: "bottom",
    });
  }

  steps.push({
    id: "help",
    title: "Stuck? Ask",
    body: "The <b>Help</b> tab is on the edge of every page. Ask in your own words, or say <b>remind me Monday at 9 to send a letter</b>. It also shows what you haven't set up yet.",
    targets: [tour("help")],
    side: "left",
  });
  steps.push({
    id: "end",
    title: "Come back any time",
    body: "This <b>Tutorials</b> card stays at the bottom of your dashboard, and in Settings → Tutorials. Take the tour again, open the picture guides, or press <b>Reset all tutorials</b> to see every tip from the start.",
    targets: [tour("tutorials")],
    side: "top",
  });
  return steps;
}
