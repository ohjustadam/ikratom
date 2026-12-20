import shotData from "./shots.json";

/**
 * The picture guides at /tutorials. Words live here; pictures come from
 * scripts/tutorial-shots (shots.mjs names the screen and what each number
 * points at, shoot.mjs takes them). tests/tutorials.test.ts checks that every
 * picture and link used here exists.
 */
export type Mark = { label: string; ring: { x: number; y: number; w: number; h: number; r: number }; badge: { x: number; y: number }; arrow: string; head: string };
export type Shot = { title: string; w: number; h: number; alt: string; marks: Mark[] };
export type ShotId = keyof typeof shotData;
export const SHOTS = shotData as Record<ShotId, Shot>;

export type GuideStep = {
  title: string;
  body: string;
  /** Short points under the text. */
  list?: string[];
  shot?: ShotId;
  link?: { href: string; label: string };
};
export type Guide = {
  slug: string;
  icon: string;
  title: string;
  summary: string;
  minutes: number;
  group: GroupId;
  steps: GuideStep[];
  /** One of the three "do these in order" guides. */
  part?: 1 | 2 | 3;
  /** Card picture, when the first one in the guide makes a poor card. */
  cover?: ShotId;
  /** The guide to read after this one. */
  next: string;
};

export const GROUPS = [
  { id: "start", title: "Start here", intro: "Do these three in order and you go from a new account to a sent letter in about fifteen minutes." },
  { id: "yours", title: "Make it yours", intro: "Your layout, your colors, your alerts, your privacy." },
  { id: "more", title: "Do more", intro: "For when you have a few extra minutes." },
  { id: "together", title: "With other people", intro: "Chat, groups and iKratom on your phone." },
  { id: "roles", title: "For your role", intro: "Extra tools for shops, health professionals and leaders." },
] as const;
export type GroupId = (typeof GROUPS)[number]["id"];

export const GUIDES: Guide[] = [
  {
    slug: "get-started", icon: "👋", title: "Set up your profile", minutes: 5, group: "start", next: "connect-email", part: 1,
    summary: "Make your account, add your address, and write the story your letters are built from.",
    steps: [
      { title: "Create your account", body: "It's free. Pick an @name you're happy for others to see, because that's all they will ever see.", shot: "start-signup", link: { href: "/signup", label: "Create an account" } },
      { title: "Add your address", body: "The welcome questions ask for it once. It stays private. We use it to find the people who represent you, from Congress down to your city council." },
      { title: "Open your settings", body: "On a phone, they're in the menu. On a computer, your picture is at the top of every page.", shot: "start-menu", link: { href: "/account", label: "Open your settings" } },
      { title: "Find Your character", body: "Don't skip this one. It's what Personalize, our AI helper, reads before it writes a letter for you. Scroll down past your name and address to find it.", shot: "profile-character" },
      { title: "Say what kind of advocate you are", body: "Pick one, then put in how long you've used kratom. Never used it? Leave the years empty.", shot: "profile-kind", link: { href: "/account/character", label: "Open Your character" } },
      { title: "Write your story", body: "Write it the way you'd tell a friend. The more true detail you give, the more your letters sound like you. Other members never see these two boxes.", shot: "personalize-story" },
      { title: "Save it", body: "You can add a link to a video of yourself too, if you have one. Then choose who can find your profile, and save.", shot: "profile-save" },
      { title: "Add a picture and a few words", body: "This part is optional. Put up a photo or a drawing, say a little about yourself, and choose who sees each part.", shot: "profile-page", link: { href: "/account/profile", label: "Edit your profile" } },
      { title: "Own a shop, or work in health care?", body: "Tick the box for it in Settings. You get a few extra tools, and your letters can say so.", shot: "role-tick", link: { href: "/account#identity", label: "Open your details" } },
    ],
  },
  {
    slug: "connect-email", icon: "✉️", title: "Set up your email", minutes: 5, group: "start", next: "send-letters", part: 2, cover: "email-connect",
    summary: "Do this once, and every letter after it takes one tap. Google's warning screens, explained.",
    steps: [
      { title: "Open Settings, then Integrations", body: "Letters go out from your own address and land in your own Sent folder. We can send for you. We can't read your inbox.", shot: "email-integrations", link: { href: "/account#integrations", label: "Connect your email" } },
      {
        title: "Using Gmail? Press Connect Gmail", body: "Google's own sign-in opens next, so we never see your password.",
        list: ["We stop before your email company's daily limit. If there are more letters, they go out the next day by themselves.", "Nobody gets the same letter from you twice.", "You can disconnect any time, right here."],
        shot: "email-connect",
      },
      { title: "Pick your account", body: "These next pictures are drawings, because Google's real screens show people's private addresses. Yours may look a little different, and Google shows our web address where the drawings say iKratom.", shot: "google-account" },
      { title: "Google will warn you", body: "It shows this for any app it hasn't reviewed, and it hasn't reviewed ours. So the warning is real, and it's your choice. To go on, press Advanced. If you'd rather not, press Back to safety. You can still send every letter from your own email app.", shot: "google-warning" },
      { title: "Press the link at the bottom", body: "More text opens under the button. \"Unsafe\" is the word Google uses for every app it hasn't reviewed.", shot: "google-advanced" },
      { title: "Press Continue", body: "Google asks one last time. Scroll past the notes to find the button, and you'll land back in your settings.", shot: "google-allow" },
      { title: "See what you allowed", body: "Your Google Account lists it, under the apps you've connected. We can send, and that's all. You can take it back there any time.", shot: "google-details" },
      { title: "Google may check that it was you", body: "You might get a notice on your phone or by email. If you just connected, say yes. If one ever shows up that you didn't expect, say no and change your password.", shot: "google-notice" },
      {
        title: "Yahoo, AOL or iCloud instead?", body: "There are no Google screens for these. You make an app password: a spare password just for iKratom. We only use it to send, your real password stays with you, and you can cancel the spare one any time.",
        list: ["Pick yours, then follow the link to make the app password.", "Copy it, come back, and paste it in.", "Press Connect."],
        shot: "email-app-password",
      },
      { title: "Send yourself a test", body: "You'll get the same letter an office would get. If it looks right to you, it'll look right to them.", shot: "email-test" },
      { title: "Don't want to connect?", body: "That's fine. Every letter can also open in your own email app, one office at a time. Look for the words \"Or open it in your own email app instead\" under the letter." },
    ],
  },
  {
    slug: "send-letters", icon: "🎯", title: "Campaign time: send a letter", minutes: 4, group: "start", next: "personalize", part: 3,
    summary: "Pick a letter, make it yours, and send it to all your officials with one tap. Or call them.",
    steps: [
      { title: "Find a letter", body: "Each card on the Campaigns page is a letter that's ready to go. The buttons above them narrow the list, and it stays that way when you come back from a letter.", shot: "send-list", link: { href: "/campaigns", label: "See the letters" } },
      { title: "Read it and make it yours", body: "Personalize takes a few seconds. Then read every line, because it's your name at the bottom. Leave the {{double brackets}} alone: they turn into each official's name. Can't see the letter? Press Edit message.", shot: "send-campaign" },
      { title: "Add your voice, if you like", body: "This is optional, and it takes half a minute. We put a link to your clip at the end of the letter.", shot: "send-clip" },
      { title: "Send", body: "Each office gets its own letter with its own name on it.", shot: "send-batch" },
      { title: "Watch them go", body: "We space the letters out to protect your account. More than your daily amount? The rest goes out tomorrow by itself. Open your own Sent folder to see every one.", shot: "send-progress" },
      { title: "Or call instead", body: "Keep scrolling under the letter. Two minutes is enough, and a voicemail counts too.", shot: "send-call" },
      { title: "Pass it on", body: "The share buttons are near the bottom of the page. One friend who sends it too doubles what you just did.", shot: "send-share" },
    ],
  },
  {
    slug: "personalize", icon: "✨", title: "Personalize, then proofread", minutes: 4, group: "start", next: "get-help",
    summary: "Put your own story in a letter, and check it in under a minute.",
    steps: [
      { title: "Write your story once", body: "A few true sentences are plenty. Personalize uses them in every letter, so you never start from nothing.", shot: "personalize-story", link: { href: "/account/character", label: "Write your story" } },
      { title: "Press Personalize on any letter", body: "It rewrites the letter around your story. Not what you wanted? Press it again for a different version, or type over it. Have lines you use a lot? Use my saved wording, right above the letter, drops them in. Do that last, because Personalize can reword everything in the box.", shot: "send-campaign", link: { href: "/campaigns", label: "Open a letter" } },
      {
        title: "Proofread in under a minute", body: "It's your name at the bottom, so read it before you send.",
        list: [
          "Read it out loud. Your ear catches what your eye skips.",
          "Is everything in it true for you? Delete anything that isn't, even if it sounds good.",
          "Does it say what you want, like \"please vote no on this bill\"?",
          "Is your town in there? Officials look for that first.",
          "Anything too private? Take it out. Letters to officials can become public records.",
          "Leave the {{double brackets}} alone. They turn into each official's name.",
        ],
      },
    ],
  },
  {
    slug: "get-help", icon: "💬", title: "Ask for help, and set reminders", minutes: 2, group: "yours", next: "dashboard", cover: "help-panel",
    summary: "Ask in your own words, see what you haven't set up, and get nudged on the right day.",
    steps: [
      { title: "Press the Help tab", body: "It's on the right edge of every page. It shows up to three things you could set up next, and the questions people ask on the page you're looking at.", shot: "help-panel" },
      { title: "Ask in your own words", body: "Type it the way you'd say it, like \"my letters keep opening my mail app\". You get a short answer and a button that takes you there. Some things, like colors, you can change right in the panel. On a computer it stays open while you follow along.", shot: "help-answer" },
      {
        title: "Ask it to remind you", body: "Say what and when. Check the day and time it filled in, then save it.",
        list: ["\"Remind me Monday at 9 to call my senator\"", "\"Remind me in two weeks to send another letter\"", "\"Remind me tonight to write my story\""],
        shot: "help-reminder", link: { href: "/reminders", label: "See your reminders" },
      },
      { title: "Still stuck? Ask a person", body: "Press Ask a person under any answer. Your question goes to our team, and the reply shows up in your alerts." },
    ],
  },
  {
    slug: "dashboard", icon: "🧭", title: "Set up your dashboard", minutes: 2, group: "yours", next: "colors",
    summary: "Keep what you use, hide the rest, and put it in your order.",
    steps: [
      {
        title: "Press Customize cockpit", body: "It's at the top right of your dashboard. Start from a ready-made layout if you like, then adjust it.",
        list: ["Strike Mode puts sending letters first.", "Intel Mode puts bills and alerts first.", "Lounge Mode is lighter and puts people first."],
        shot: "dashboard-arrange", link: { href: "/dashboard", label: "Open your dashboard" },
      },
      { title: "Nothing is lost", body: "Hiding a box only hides it. Tick it again any time to bring it back." },
      { title: "Find the tutorials again", body: "The Tutorials card is always at the bottom of your dashboard, and in Settings under Tutorials.", shot: "dashboard-tutorials" },
    ],
  },
  {
    slug: "colors", icon: "🎨", title: "Colors, light mode and text size", minutes: 2, group: "yours", next: "settings",
    summary: "Change the whole site's look in two taps, or mix your own color.",
    steps: [
      { title: "Press the sun", body: "It's at the top of every page. Your pick follows you to your phone and your other devices.", shot: "colors-quick" },
      { title: "Want your own color?", body: "The full theme studio has sliders and a live preview.", shot: "colors-studio", link: { href: "/account/appearance", label: "Open the theme studio" } },
      { title: "See how different it can look", body: "This is the dashboard in light mode with blue.", shot: "colors-light" },
      { title: "Make the chat easier to read", body: "The Lounge has its own settings, under the Aa button at the top of the chat window.", shot: "colors-lounge" },
    ],
  },
  {
    slug: "settings", icon: "⚙️", title: "Everything in your settings", minutes: 4, group: "yours", next: "alerts",
    summary: "What each section does, and which ones are safe to play with.",
    steps: [
      {
        title: "Find your way around", body: "Press your picture at the top of any page. The menu on the left jumps to each section.",
        list: [
          "Identity: your details, your profile page, friends and your story.",
          "Notifications: what we tell you about, and when.",
          "Security & privacy: who sees what, two-factor sign-in, blocked people.",
          "Appearance: light, dark and colors.",
          "Integrations: your email connection, the test letter and Discord.",
          "Advocacy tools: letter previews, your saved wording, saved searches.",
          "Recognition & growth: your invite link and your badges.",
          "Your data: download a copy of everything, or delete your account.",
        ],
        shot: "settings-menu", link: { href: "/account", label: "Open your settings" },
      },
      {
        title: "Advocacy tools won't mess up your emails", body: "These three are extras. Nothing you do here changes a letter you've already sent.",
        list: [
          "My templates shows you each letter with your details filled in. It's only for looking.",
          "My saved wording keeps up to five pieces of your own writing. Press Use my saved wording above any letter to drop one in.",
          "Saved searches tell you when a new bill matches what you care about.",
        ],
        shot: "settings-tools",
      },
      { title: "Decide who sees your profile", body: "Your real name, email, address and phone are never shown, whatever you choose here.", shot: "settings-privacy", link: { href: "/account/profile", label: "Edit your profile" } },
    ],
  },
  {
    slug: "alerts", icon: "🔔", title: "Alerts that don't annoy you", minutes: 2, group: "yours", next: "power-user",
    summary: "Hear about the things that matter to you, at hours that suit you.",
    steps: [
      { title: "Read them in one place", body: "The bell at the top shows how many are new. On a phone, open the menu first.", shot: "alerts-list", link: { href: "/notifications", label: "See your alerts" } },
      { title: "Choose what and when", body: "Untick the topics you don't want. Then set quiet hours, and choose between right away and one summary a day.", shot: "alerts-prefs", link: { href: "/account#notifications", label: "Choose your alerts" } },
      { title: "Get them on your phone", body: "Put iKratom on your home screen first, then turn on push notifications in the same place. On an iPhone, it only works in that order.", link: { href: "/install", label: "Put it on your phone" } },
    ],
  },
  {
    slug: "power-user", icon: "⚡", title: "Be a power user", minutes: 3, group: "more", next: "officials-and-bills",
    summary: "A five-minute routine that keeps you ahead of nearly everyone.",
    steps: [
      { title: "Start with the one thing", body: "Do this now picks the most useful thing you can do today. If you only have a minute, that's your minute.", shot: "daily-now", link: { href: "/now", label: "Do this now" } },
      {
        title: "The five-minute routine", body: "Do these in order, and stop when you run out of time.",
        list: ["Read today's briefing on your dashboard.", "Send any new letter for your state.", "Make one call, even if it's a voicemail.", "Paste one kratom story you saw into the share box.", "Pass one letter on to a friend."],
      },
      { title: "Let the site watch for you", body: "Save a search once, and we tell you when a new bill matches it.", shot: "daily-search", link: { href: "/account/saved-searches", label: "Make a saved search" } },
      {
        title: "Use it like an expert", body: "Small habits that add up:",
        list: ["Save your best lines once, then press Use my saved wording above any letter.", "Change the first sentence of every letter. Offices notice when they all match.", "Press Remind me on a letter you can't send right now."],
        link: { href: "/account/email-presets", label: "Save your best lines" },
      },
    ],
  },
  {
    slug: "officials-and-bills", icon: "🏛️", title: "Your officials and their bills", minutes: 2, group: "more", next: "calls",
    summary: "Who speaks for you, what they've done, and what's coming up.",
    steps: [
      { title: "See who represents you", body: "They're on your dashboard, with a phone number and an email or contact form for each.", shot: "reps-dashboard", link: { href: "/my-district", label: "Open your district" } },
      { title: "Look up a bill", body: "Every kratom and 7-OH bill in Congress and all 50 states, in plain English.", shot: "bills-find", link: { href: "/bills", label: "Open the bill tracker" } },
      { title: "Open your state's page", body: "One page with the law, live bills, hearings, local rules and everyone who represents you.", link: { href: "/states", label: "Find your state" } },
    ],
  },
  {
    slug: "calls", icon: "📞", title: "Make a call", minutes: 2, group: "more", next: "press",
    summary: "A short call from a voter is hard to ignore. Here's how to make one.",
    steps: [
      { title: "Pick someone and call", body: "Tap a name, then Call now. A staff member will answer, or a voicemail will. Both count.", shot: "calls-make", link: { href: "/calls", label: "Open Calls" } },
      {
        title: "What to say", body: "Thirty seconds is enough:",
        list: ["\"Hi, my name is ___ and I live in ___.\"", "\"I'm calling about ___. I'd like them to vote ___.\"", "One sentence about why it matters to you.", "\"Thank you. Could you pass that on?\""],
      },
      { title: "Say how it went", body: "Press Reached, Voicemail, Busy or No answer. That builds your record and earns badges." },
    ],
  },
  {
    slug: "press", icon: "📰", title: "Share news and answer the press", minutes: 2, group: "more", next: "community", cover: "start-dashboard",
    summary: "Send us a story you found, and write back to the person who wrote it.",
    steps: [
      { title: "Seen a story? Paste the link", body: "Use the share box at the top of your dashboard. We tell you if we already have it, and show any letter that goes with it. New ones are checked by a moderator.", shot: "start-dashboard", link: { href: "/dashboard", label: "Share a link" } },
      {
        title: "Write to the reporter", body: "The Media page lists recent stories whose writer printed an email address. Thank them, correct a mistake, or offer to talk.",
        list: ["Be polite, even if the story wasn't fair.", "Fix one fact, and link to where you got it.", "Offer your own experience in two sentences."],
        link: { href: "/media", label: "Open the Media page" },
      },
    ],
  },
  {
    slug: "community", icon: "💬", title: "Chat, forum, groups and messages", minutes: 3, group: "together", next: "phone",
    summary: "Meet the people doing this with you. They only ever see your @name.",
    steps: [
      { title: "Say hi in the Lounge", body: "It's live chat for everyone. The green Lounge button opens it on any page.", shot: "community-lounge", link: { href: "/forum", label: "Open the Lounge" } },
      { title: "Post in your state's forum", body: "Better than chat for anything you want people to find later. You can edit or delete your own posts.", shot: "community-forum" },
      { title: "Join a group, or start one", body: "A group has its own chat, events and weekly letter. You get one invite link and a QR code to bring people in.", shot: "community-groups", link: { href: "/coalitions", label: "See the groups" } },
      { title: "Send a private message", body: "Messages are locked on your device before they're sent. Nobody else can read them, not even us.", link: { href: "/messages", label: "Open Messages" } },
    ],
  },
  {
    slug: "phone", icon: "📲", title: "iKratom on your phone", minutes: 1, group: "together", next: "get-started",
    summary: "Put it on your home screen and find everything with one thumb.",
    steps: [
      { title: "Get around", body: "The five buttons at the bottom cover most days. Everything else is in the menu at the top right.", shot: "phone-nav" },
      { title: "Put it on your home screen", body: "It opens like an app and takes almost no space. No app store needed.", link: { href: "/install", label: "Show me how" } },
    ],
  },
  {
    slug: "shops", icon: "🏪", title: "For shop owners", minutes: 2, group: "roles", next: "send-letters", cover: "shop-kit",
    summary: "Turn your counter into letters from your customers.",
    steps: [
      { title: "Tell us you run a shop", body: "Tick the box in Settings so your dashboard shows the shop tools. Then say it in the first line of every letter. A local business owner carries weight.", shot: "role-tick", link: { href: "/account#identity", label: "Open your settings" } },
      { title: "Print your counter card", body: "Customers scan it and write to their own legislators in about 30 seconds. They don't need an account.", shot: "shop-kit", link: { href: "/spread", label: "Make your card" } },
      { title: "Invite your regulars", body: "Your invite link and QR code are in Settings. You can see how many people joined through it.", link: { href: "/account/invite", label: "Get your invite link" } },
    ],
  },
  {
    slug: "health-professionals", icon: "🩺", title: "For health professionals", minutes: 2, group: "roles", next: "personalize", cover: "send-campaign",
    summary: "Your license gives your letter extra weight. Use it in the first line.",
    steps: [
      { title: "Tell us what you do", body: "Tick the box in Settings, then add your field to your story so Personalize can use it.", shot: "role-tick", link: { href: "/account#identity", label: "Open your settings" } },
      {
        title: "Lead with your profession", body: "Officials hear from few clinicians, so say it first.",
        list: ["Start with your role and your town.", "Say what you've seen in practice, and leave out anything that could identify a patient.", "Speak for yourself, not for your employer."],
        link: { href: "/campaigns", label: "Open a letter" },
      },
      { title: "Bring the research", body: "The library has studies and court filings you can cite. The deadlines page lists open public comments, where your experience counts most.", link: { href: "/library", label: "Open the library" } },
    ],
  },
  {
    slug: "leaders", icon: "🎖️", title: "For advocate leaders", minutes: 4, group: "roles", next: "community",
    summary: "Your workshop: campaigns, the forum queue, and signing people up in person.",
    steps: [
      { title: "Open your workshop", body: "Press Leader at the top of any page. Everything you can do is on this one screen.", shot: "leader-workshop", link: { href: "/leader", label: "Open the workshop" } },
      { title: "Write a campaign", body: "Three short steps: what it's about, who gets it, and the letter. An admin checks it before it goes live.", shot: "leader-campaign" },
      { title: "Take the full walkthrough", body: "It goes through each leader tool in turn. Start it from the Tutorials card on your dashboard.", link: { href: "/how-it-works/for-leaders", label: "Read the leader guide" } },
    ],
  },
];

export const guideBySlug = (slug: string) => GUIDES.find((g) => g.slug === slug);
/** The picture on a guide's card and in its link preview. */
export const coverOf = (g: Guide): ShotId => g.cover ?? g.steps.find((s) => s.shot)!.shot!;
