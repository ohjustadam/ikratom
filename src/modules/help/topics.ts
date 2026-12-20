/**
 * What the help assistant knows. Every answer it gives comes from one of these
 * notes, and every button it shows opens one of these links, so it can't send
 * anyone to a page that doesn't exist (tests/help-assistant.test.ts).
 *
 * Writing one: say where to tap, in plain words, in under 45 words. `words`
 * are other ways people ask for it. `guide` is the picture guide that shows it.
 */
export type HelpTopic = {
  id: string;
  title: string;
  answer: string;
  href: string;
  /** The button's text. */
  label: string;
  words: string;
  guide?: string;
  /** Something the assistant can do on the spot instead of sending you away. */
  does?: "colors" | "phone-alerts" | "person";
};

export const HELP_TOPICS: HelpTopic[] = [
  // ── Sending letters ─────────────────────────────────────────
  { id: "connect-email", title: "Connect your email", href: "/account#integrations", label: "Connect my email", guide: "connect-email",
    answer: "Open Settings, then Integrations. Press Connect for Gmail, or pick Yahoo, AOL or iCloud. After that, one tap sends your letter to every office from your own address. We can send for you. We can't read your inbox. Alerts come to your email either way.",
    words: "gmail yahoo aol icloud outlook link account one click tap send automatically opens mail app setup sync integration mailbox" },
  { id: "app-password", title: "App passwords for Yahoo, AOL and iCloud", href: "/account#integrations", label: "Open Integrations", guide: "connect-email",
    answer: "An app password is a spare password you make just for iKratom. We only use it to send, and you can cancel it any time. In Settings, Integrations, follow the link to your email provider, make one, then paste it in and press Connect. Never use your normal password there.",
    words: "app password yahoo aol icloud apple wrong rejected not working connect fail error login" },
  { id: "google-warning", title: "Google says it hasn't verified this app", href: "/account#integrations", label: "Open Integrations", guide: "connect-email",
    answer: "That's expected. Google shows it for any app it hasn't reviewed, and it hasn't reviewed ours. To go on, press Advanced, then the link at the bottom that starts with Go to. We can only send email for you. Rather not? Letters can open in your own email app.",
    words: "google warning unsafe unverified verified verify scary blocked advanced back to safety hasn't reviewed danger trust permission access" },
  { id: "send-limit", title: "Why did my letters pause?", href: "/campaigns", label: "Back to the letters", guide: "send-letters",
    answer: "Every email company limits how much you can send in a day. We stop before that limit to protect your account, and the rest goes out the next day by itself. You don't need to do anything.",
    words: "pause paused limit daily amount stopped tomorrow spam flagged too many letters cap maximum" },
  { id: "send-letters", title: "Send a letter to your officials", href: "/campaigns", label: "See the letters", guide: "send-letters",
    answer: "Open Campaigns and press Your state. Pick a letter, read it, then press Send. Every office gets its own copy with its own name on it.",
    words: "email write letter campaign senator representative legislator lawmaker congress council contact message officials send" },
  { id: "letter-sent", title: "Did my letter go out?", href: "/campaigns", label: "Back to the letters", guide: "send-letters",
    answer: "Look in your own email's Sent folder. Each office shows up as a separate email. Sending is spaced out to protect your account, so a long list can take a while. You can close the page and it keeps going.",
    words: "did it go sent check stuck sending slow pending queue batch failed bounced delivered proof" },
  { id: "after-letter", title: "What to do after your letter", href: "/calls", label: "Make a call", guide: "calls",
    answer: "Call the same office: a short call after a letter gets noticed. Then share the letter with a friend, and set a reminder to write again before the vote. When an official replies, it comes to your own email inbox.",
    words: "after sent next else more follow up followup reply replied response answer back wrote again another step" },
  { id: "personalize", title: "Put your own story in a letter", href: "/campaigns", label: "Open a letter", guide: "personalize",
    answer: "Open a letter and press Personalize with my story. It rewrites the letter around what you've told us. Press it again for a different version, and read every line before you send.",
    words: "personalize ai rewrite own words custom change edit letter voice different version" },
  { id: "story", title: "Write your story once", href: "/account/character", label: "Write my story", guide: "personalize",
    answer: "Open Settings, then Your character. A few true sentences about what kratom has meant to you are plenty. Personalize uses them in every letter.",
    words: "story character about me experience testimonial years lose banned background" },
  { id: "tone-presets", title: "Save your best lines", href: "/account/email-presets", label: "Save my wording", guide: "power-user",
    answer: "My saved wording holds up to five pieces of your own writing. Press Use my saved wording above any letter to add one. Changing one never changes a letter you've already sent.",
    words: "my saved wording tone preset template save paragraph reuse signature" },
  // ── Setting up ──────────────────────────────────────────────
  { id: "address", title: "Add or change your address", href: "/account#identity", label: "Open my details", guide: "get-started",
    answer: "Open Settings, then Identity. Your address stays private. We use it only to find the people who represent you, from Congress down to your city council.",
    words: "address moved street zip city state change update location wrong district home county" },
  { id: "name", title: "Change your @name", href: "/account#identity", label: "Open my details", guide: "get-started",
    answer: "Open Settings, then Identity, and change your username there. Other members only ever see your @name. Your real name signs your letters and is never shown to them.",
    words: "username handle name change display nickname profile real name" },
  { id: "picture", title: "Add a profile picture", href: "/account/photos", label: "Open my photos",
    answer: "Open your photos page and press Change profile photo. You can add a cover photo and an album there too, and choose who sees them.",
    words: "picture photo avatar image cover album upload profile face" },
  { id: "dashboard", title: "Arrange your dashboard", href: "/dashboard", label: "Open my dashboard", guide: "dashboard",
    answer: "Press Customize cockpit at the top right of your dashboard. Pick a ready-made layout, hide what you don't use, and move the rest with the arrows. Then press Save.",
    words: "dashboard cockpit customize layout widget box hide move order arrange home strike intel lounge mode clutter" },
  { id: "colors", title: "Colors, light mode and dark mode", href: "/account/appearance", label: "Open the theme studio", guide: "colors", does: "colors",
    answer: "Pick one right here, or press the sun at the top of any page. For any color you like, open the theme studio. Your choice follows you to your other devices.",
    words: "color colour theme dark darker light lighter mode bright brighter background appearance look accent pink blue green eyes" },
  { id: "text-size", title: "Make the chat easier to read", href: "/forum", label: "Open the Lounge", guide: "colors",
    answer: "In the Lounge, press the Aa button at the top of the chat. You can change the text size, the font and the contrast. For the rest of the site, use your browser's zoom.",
    words: "text size font bigger small read see vision contrast dyslexia chat zoom large" },
  { id: "install", title: "Put iKratom on your phone", href: "/install", label: "Show me how", guide: "phone",
    answer: "Add it to your home screen and it opens like an app. It takes almost no space and there's no app store. The install page has steps for iPhone, Android and Windows.",
    words: "install app phone iphone android download home screen store windows computer pwa" },
  // ── Alerts and reminders ────────────────────────────────────
  { id: "alerts", title: "Choose your alerts", href: "/account#notifications", label: "Choose my alerts", guide: "alerts",
    answer: "Open Settings, then Notifications. Untick the topics you don't want, and choose between right away and one summary a day.",
    words: "alerts notifications too many stop turn off emails unsubscribe topics annoying spam less digest summary daily" },
  { id: "quiet-hours", title: "Quiet hours", href: "/account#notifications", label: "Set quiet hours", guide: "alerts",
    answer: "Open Settings, then Notifications, and set a start and end time under Quiet hours. Nothing buzzes your phone in between.",
    words: "quiet hours night sleep do not disturb dnd silence buzz late time" },
  { id: "phone-alerts", title: "Alerts on your phone", href: "/account#notifications", label: "Open alert settings", guide: "alerts", does: "phone-alerts",
    answer: "Turn them on right here, or in Settings under Notifications. They pop up on your phone like an app's alerts. We don't send text messages. On an iPhone, put iKratom on your home screen first.",
    words: "push notification phone alert text sms message buzz enable turn on browser allow blocked lock screen" },
  { id: "reminders", title: "Set a reminder", href: "/reminders", label: "See my reminders", guide: "get-help",
    answer: "Ask me here, like \"remind me Monday at 9 to call my senator\". Bills, hearings and letters also have a Remind me button. Reminders go off once and show up in your alerts.",
    words: "reminder remind schedule later calendar nudge alarm set date time" },
  { id: "saved-searches", title: "Get told about new bills", href: "/account/saved-searches", label: "Make a saved search", guide: "power-user",
    answer: "Make a saved search once, like your state plus 7-OH. We tell you when a new bill matches it.",
    words: "saved search watch track new bill alert match keyword automatically" },
  { id: "follow-bill", title: "Follow one bill", href: "/bills", label: "Find a bill", guide: "officials-and-bills",
    answer: "Open the bill and press Notify me about updates. You'll hear when it moves, gets a hearing or comes to a vote.",
    words: "follow bill updates notify watch subscribe track hearing vote status" },
  // ── Officials, bills, law ───────────────────────────────────
  { id: "my-officials", title: "Find who represents you", href: "/my-district", label: "Open my district", guide: "officials-and-bills",
    answer: "My District lists everyone who speaks for your address, with a phone number and an email or contact form for each. They're on your dashboard too.",
    words: "who represents me officials senator representative reps district council mayor contact phone find legislators" },
  { id: "wrong-officials", title: "Officials missing or wrong?", href: "/account#identity", label: "Check my address", does: "person",
    answer: "Check your full street address in Settings first, because that's how we find them. If it's right and someone is still missing or wrong, tell our team below and we'll fix it.",
    words: "wrong missing official incorrect outdated not my representative old former council mistake district" },
  { id: "bills", title: "Look up a bill", href: "/bills", label: "Open the bill tracker", guide: "officials-and-bills",
    answer: "The bill tracker has every kratom and 7-OH bill in Congress and all 50 states, in plain English, with its votes and what comes next.",
    words: "bill law legislation look up find status vote hb sb number tracker congress state" },
  { id: "state-law", title: "Is kratom legal where I live?", href: "/states", label: "Find my state", guide: "officials-and-bills",
    answer: "Your state's page has the law as we read it, plus live bills, hearings and city or county rules. Rules can change by town, so check your local ones too. This isn't legal advice.",
    words: "legal illegal law ban banned allowed state city county travel possess age 21 schedule" },
  { id: "hearings", title: "Hearings and meetings", href: "/calendar", label: "Open the calendar", guide: "officials-and-bills",
    answer: "The calendar lists public hearings, council meetings, elections and bill deadlines. Open one to get the details or set a reminder.",
    words: "hearing meeting calendar council when date event election testify speak town hall deadline vote" },
  { id: "live", title: "Watch a hearing live", href: "/live", label: "Open Live",
    answer: "The Live page shows hearings as they happen, with comments next to the video. Past ones stay there to replay.",
    words: "live watch stream video hearing senate replay comment party" },
  { id: "calls", title: "Call an official", href: "/calls", label: "Open Calls", guide: "calls",
    answer: "Open Calls, tap a name, then Call now. There's a short script to read from. A staff member or a voicemail will answer, and both count.",
    words: "call phone script voicemail talk number say dial nervous" },
  { id: "do-now", title: "What should I do first?", href: "/now", label: "Do this now", guide: "power-user",
    answer: "Do this now picks the single most useful thing you can do today. If you only have a minute, start there.",
    words: "start first what should i do help now today quick important minute new begin where" },
  // ── News and learning ───────────────────────────────────────
  { id: "share-link", title: "Share a news story with us", href: "/dashboard", label: "Open the share box", guide: "press",
    answer: "Paste the link in the share box at the top of your dashboard. We tell you if we already have it, and a moderator checks new ones.",
    words: "share link news story article tip submit paste found post intel" },
  { id: "press", title: "Write to a reporter", href: "/media", label: "Open the Media page", guide: "press",
    answer: "The Media page lists recent stories whose writer printed an email address. Thank them, correct a mistake, or offer to talk.",
    words: "reporter journalist media press article wrong correct reply newspaper editor" },
  { id: "research", title: "Studies and documents", href: "/research", label: "Open the research", guide: "health-professionals",
    answer: "The Research page has published studies on kratom and 7-OH, each with a plain summary. The Library has papers and court filings you can cite.",
    words: "study research science evidence paper library facts cite safe source document pdf" },
  { id: "medical", title: "Health questions", href: "/research", label: "Open the research",
    answer: "We can't give medical advice. Please ask a doctor or pharmacist, especially about other medicines. You can read the published studies on our Research page.",
    words: "health medical dose dosage safe side effects interaction medicine pills pregnant withdrawal addiction doctor pain blood pressure" },
  { id: "academy", title: "The Academy", href: "/academy", label: "Open the Academy",
    answer: "A free course on the facts about kratom. Pass the exam at the end and you earn a certificate and a checkmark on your profile.",
    words: "academy course learn class exam test certificate checkmark verified badge" },
  // ── People ──────────────────────────────────────────────────
  { id: "lounge", title: "Live chat in the Lounge", href: "/forum", label: "Open the Lounge", guide: "community",
    answer: "Press the green Lounge button at the bottom of any page. It's live chat for every member.",
    words: "chat lounge talk live message people room" },
  { id: "forum", title: "Post in the forum", href: "/forum", label: "Open the forum", guide: "community",
    answer: "Open Community, then Forum, and pick your state. Use it for anything you want people to find later. You can edit or delete your own posts.",
    words: "forum post thread discussion topic reply edit delete comment question" },
  { id: "groups", title: "Join or start a group", href: "/coalitions", label: "See the groups", guide: "community",
    answer: "Open Community, then Groups. A group has its own chat, events and weekly letter. Join one near you, or start one and share its link.",
    words: "group coalition join start create local team friends organize city leader event" },
  { id: "messages", title: "Private messages", href: "/messages", label: "Open Messages", guide: "community",
    answer: "Messages are between members, not with officials. Open Messages and search for someone's @name. They're locked on your device before they're sent, so not even we can read them.",
    words: "message dm private direct encrypted inbox friend send someone" },
  { id: "privacy", title: "Who can see what", href: "/account/privacy", label: "Open privacy settings", guide: "settings",
    answer: "Your real name, email, address and phone are never shown to other members. In Privacy settings you choose who sees each part of your profile: only you, friends, members or everyone.",
    words: "privacy private see profile anonymous hidden real name public safe who block hide" },
  { id: "security", title: "Password and sign-in safety", href: "/account/security", label: "Open security", guide: "settings",
    answer: "Open Settings, then Two-factor authentication. You can change your password there, add an authenticator app, and sign out other devices.",
    words: "password change two factor 2fa authenticator security login sign in hacked device session backup code" },
  { id: "forgot-password", title: "Forgot your password", href: "/forgot", label: "Reset my password",
    answer: "Press Reset my password and type your email. We send you a link to pick a new one. Check your spam folder if it isn't there in a few minutes.",
    words: "forgot lost password reset cant log in locked out sign in" },
  { id: "my-data", title: "Download or delete your data", href: "/account#data", label: "Open your data", guide: "settings",
    answer: "Open Settings, then Your data. You can download a copy of everything we hold about you, or delete your account for good.",
    words: "delete account remove data download export copy close leave gdpr" },
  { id: "invite", title: "Invite someone", href: "/account/invite", label: "Get my invite link", guide: "shops",
    answer: "Your invite link and QR code are in Settings, under Invite friends. You can see how many people joined through it.",
    words: "invite friend share link qr code refer recruit bring" },
  { id: "badges", title: "Badges and points", href: "/account/badges", label: "See my badges",
    answer: "You earn badges for letters, calls, posts and helping others. They're in Settings under Mission patches.",
    words: "badge points patch streak award earn level score" },
  // ── Roles ───────────────────────────────────────────────────
  { id: "shops", title: "For shop owners", href: "/spread", label: "Make my counter card", guide: "shops",
    answer: "Tick the shop box in Settings under Identity, then print the free counter card. Customers scan it and write to their own legislators in about 30 seconds, with no account.",
    words: "shop store owner business counter card qr print customers vendor kit poster" },
  { id: "health-pros", title: "For health professionals", href: "/account#identity", label: "Open my details", guide: "health-professionals",
    answer: "Tick the medical professional box in Settings under Identity. Then say what you do in the first line of your letters. Officials hear from few clinicians.",
    words: "doctor nurse pharmacist medical professional clinician license therapist" },
  { id: "leaders", title: "For advocate leaders", href: "/how-it-works/for-leaders", label: "Read the leader guide", guide: "leaders",
    answer: "Leaders write campaigns, approve forum posts and sign people up in person, all from the Leader button at the top of the page. To become one, write to our team below.",
    words: "leader become volunteer help more organizer moderator campaign write workshop" },
  // ── The site itself ─────────────────────────────────────────
  { id: "tour", title: "Tutorials and the guided tour", href: "/tutorials", label: "Open the tutorials", guide: "get-started",
    answer: "Every picture guide is on the Tutorials page. You can take the two-minute tour again there too, or press Reset all tutorials to see every tip from the start.",
    words: "tutorial tour guide how to show learn walkthrough again replay reset pictures screenshots" },
  { id: "language", title: "Change the language", href: "/", label: "Open the home page",
    answer: "Scroll to the bottom of any page and use the menu next to the globe. You can pick English, Indonesian, Thai, Malay or Vietnamese.",
    words: "language spanish translate translation foreign globe" },
  { id: "donate", title: "Support iKratom", href: "/support", label: "Open Support",
    answer: "iKratom is free and run by volunteers. If you'd like to chip in, the Support page shows how.",
    words: "donate money support pay cost free contribute tip fund" },
  { id: "no-sales", title: "Buying kratom", href: "/states", label: "Check your state's rules",
    answer: "iKratom doesn't sell kratom or recommend sellers. We help people speak up about the law. Your state's page has the rules where you live.",
    words: "buy purchase sell order vendor brand price recommend product coupon shipping" },
  { id: "person", title: "Talk to a person", href: "/feedback", label: "See replies to me", does: "person",
    answer: "Send your question to our team below. A real person reads it, and the reply shows up in your alerts.",
    words: "person human contact bug broken error problem report support team email admin feedback idea complaint" },
];

const BY_ID = new Map(HELP_TOPICS.map((t) => [t.id, t]));
export const topicById = (id: string) => BY_ID.get(id);

/** Questions worth offering on each page, best page first. */
const ON_PAGE: [RegExp, string[]][] = [
  [/^\/campaigns\/.+/, ["personalize", "connect-email", "letter-sent"]],
  [/^\/campaigns/, ["send-letters", "connect-email", "letter-sent"]],
  [/^\/dashboard/, ["do-now", "dashboard", "my-officials"]],
  [/^\/account\/(?:security|privacy)/, ["security", "privacy", "my-data"]],
  [/^\/account\/character/, ["story", "personalize"]],
  [/^\/account/, ["connect-email", "alerts", "name"]],
  [/^\/notifications|^\/reminders/, ["reminders", "alerts", "quiet-hours"]],
  [/^\/calls/, ["calls", "my-officials", "reminders"]],
  [/^\/(?:bills|topics)/, ["follow-bill", "saved-searches", "send-letters"]],
  [/^\/(?:states|banned|takeback|my-district|legislators)/, ["state-law", "my-officials", "wrong-officials"]],
  [/^\/(?:calendar|meetings|deadlines|live)/, ["hearings", "live", "reminders"]],
  [/^\/(?:forum|community|messages)/, ["lounge", "messages", "text-size"]],
  [/^\/coalitions/, ["groups", "invite", "messages"]],
  [/^\/(?:news|media|research|library)/, ["share-link", "press", "research"]],
  [/^\/(?:spread|partners)/, ["shops", "invite"]],
  [/^\/(?:login|signup|forgot)/, ["forgot-password", "privacy", "person"]],
];
const ANYWHERE = ["do-now", "connect-email", "colors"];

export function topicsForPage(path: string): HelpTopic[] {
  const ids = ON_PAGE.find(([re]) => re.test(path))?.[1] ?? ANYWHERE;
  return ids.map((id) => BY_ID.get(id)!);
}
