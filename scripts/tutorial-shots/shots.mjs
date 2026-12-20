/**
 * Every tutorial picture: which screen, which part of it, and what each
 * number points at. Taken by shoot.mjs, shown by src/modules/tutorials.
 *
 * The labels are the captions under the picture, so write them as
 * instructions. frame() is the part of the page to cut out; marks() point at
 * real elements, so a renamed button fails the run instead of leaving an
 * arrow pointing at nothing.
 */
import { DRAWN } from "./drawn.mjs";

const btn = (name, o = {}) => (p) => p.getByRole("button", { name, ...o });
const link = (name, o = {}) => (p) => p.locator("main").getByRole("link", { name, ...o });
const css = (sel) => (p) => p.locator(sel);
const card = (heading) => (p) => p.locator("main h3, main h2", { hasText: heading }).first().locator("xpath=..");

const inMenu = (sel) => (p) => p.locator(`[aria-label="Site menu"] ${sel}`).first();
/** The whole of a drawn screen. */
const screen = (p) => [p.locator("#screen")];

/** Opens the Help tab, and asks something if given. */
const help = (question) => async (p) => {
  await p.getByRole("button", { name: "Help", exact: true }).click();
  const panel = p.locator("[data-help-panel]");
  await panel.getByRole("heading", { name: "How can I help?" }).waitFor({ timeout: 60_000 });
  if (!question) return panel.getByRole("heading", { name: "Set up next" }).waitFor({ timeout: 30_000 });
  await panel.getByLabel("Ask a question").fill(question);
  await panel.getByRole("button", { name: "Ask", exact: true }).click();
  await p.waitForTimeout(2500);
};
const inHelp = (sel) => (p) => p.locator(`[data-help-panel] ${sel}`);
const helpBtn = (name) => (p) => p.locator("[data-help-panel]").getByRole("button", { name }).first();

export const SHOTS = [
  // ── Start here ───────────────────────────────────────────────
  {
    id: "start-signup", title: "Create your free account", path: "/signup", role: "visitor", size: "phone",
    alt: "The sign-up form on a phone, with an email, a username and a password.",
    frame: (p) => [p.locator("main h1"), p.locator("main form")], pad: [20, 20, 44, 20],
    marks: [
      { at: (p) => p.locator("main").getByRole("button", { name: "Create account" }).first(), label: "Pick Create account, not Sign in", from: "n", gap: 1.4 },
      { at: css('main input[name="username"]'), label: "Choose the @name other members see. Your real name stays private", from: "in" },
      { at: css('main input[name="password"]'), label: "Make up a password you don't use anywhere else", from: "in" },
      { at: (p) => p.locator('main form button[type="submit"]'), label: "Press Create account, then open the email we send you", from: "in" },
    ],
  },
  {
    id: "start-menu", title: "Open your settings", path: "/dashboard", size: "phone", keep: ["menu"],
    prep: (p) => p.getByRole("button", { name: "Open menu" }).click(),
    alt: "The menu open on a phone, with your picture near the top.",
    frame: (p) => [inMenu("button")(p), p.locator('[aria-label="Site menu"]').getByRole("link", { name: "My district" })], pad: [14, 16, 16, 340],
    marks: [
      { at: inMenu("button"), label: "Tap the three lines at the top right. They turn into an X while the menu is open", from: "w" },
      { at: inMenu('[data-tour="account"]'), label: "Tap your picture, or your initial if you haven't added one", from: "e" },
    ],
  },
  {
    id: "profile-character", title: "Find Your character", path: "/account", size: "phone",
    alt: "The card called Your character in Settings, with its Edit button.",
    frame: (p) => [card(/Your character/)(p)], pad: [40, 16, 46, 16],
    marks: [{ at: link(/Edit your character/), label: "Scroll down to this card and press Edit your character", from: "s", gap: 1.5 }],
  },
  {
    id: "profile-kind", title: "What kind of advocate are you?", path: "/account/character", size: "phone",
    alt: "Eight boxes to choose from, like Consumer and Shop owner, and a box for how many years.",
    frame: (p) => [p.getByText("What kind of advocate are you?"), p.locator('main input[name="kratom_years"]')], pad: [20, 16, 24, 16],
    marks: [
      { at: (p) => p.locator("main label", { hasText: "Consumer" }), label: "Tap the one that fits you best", from: "in" },
      { at: css('main input[name="kratom_years"]'), label: "How many years you've used kratom", from: "e" },
    ],
  },
  {
    id: "profile-save", title: "Choose who sees you, then save", path: "/account/character", size: "phone",
    alt: "The bottom of the story page, with the profile visibility menu and the Save character button.",
    frame: (p) => [p.getByText("Profile visibility", { exact: true }), btn("Save character")(p)], pad: [20, 16, 30, 16],
    marks: [
      { at: css('main select[name="profile_visibility"]'), label: "Who can find your @name. Your story stays private either way", from: "in", inset: 40 },
      { at: btn("Save character"), label: "Press Save character. If you skip this, nothing is kept", from: "e" },
    ],
  },
  {
    id: "start-dashboard", title: "Your dashboard at a glance", path: "/dashboard", keep: ["header"],
    alt: "The dashboard, with the share box and today's briefing under the main menu.",
    frame: (p) => [p.locator("body header"), p.locator('[data-tour="briefing"]')], pad: [0, 0, 20, 0],
    marks: [
      { at: (p) => p.locator('[data-tour="briefing"] li').first(), label: "What changed in your state today. Tap a line to open it", from: "se" },
      { at: css('[data-tour="share-link"] input'), label: "Found a kratom story? Paste the link here", from: "s" },
      { at: css("[data-cockpit-customize-button]"), label: "Arrange this page your way", from: "e", gap: 1.9 },
      { at: css('header [data-tour="alerts"] button'), label: "Your alerts", from: "sw" },
      { at: css('header nav [data-tour="appearance"]'), label: "Light, dark and colors", from: "sw" },
      { at: css('header [data-tour="account"]'), label: "Your settings", from: "s" },
    ],
  },
  // ── Email ────────────────────────────────────────────────────
  {
    id: "email-integrations", title: "Find Integrations", path: "/account", role: "no-email", size: "phone",
    alt: "The list of sections at the top of Settings on a phone.",
    frame: (p) => [p.locator("main h1"), p.locator('main a[href="#data"]')], pad: [20, 16, 20, 16],
    marks: [{ at: css('main a[href="#integrations"]'), label: "Tap Integrations. It jumps down to the email section", from: "e", gap: 1.1 }],
  },
  {
    id: "email-connect", title: "Connect your Gmail", path: "/account", role: "no-email", size: "phone",
    alt: "The Gmail box in Settings, with the Connect Gmail button and a table of daily limits.",
    frame: (p) => [p.locator("#integrations h3").first(), p.getByText("Your email account is protected").locator("xpath=..")], pad: [26, 24, 20, 24], maxHeight: 1250,
    marks: [
      { at: (p) => p.locator("#integrations").getByText(/Connect Gmail$|Gmail one-click is full/), label: "Press Connect Gmail. If it says Gmail is full for now, go to the Yahoo, AOL or iCloud step", from: "e" },
      { at: (p) => p.locator("#integrations table").first(), label: "We stop well before your email company's daily limit. The rest goes out the next day", from: "in" },
    ],
  },
  {
    id: "google-account", title: "Pick your Gmail account", html: DRAWN.account, size: "phone",
    alt: "A drawing of Google's Choose an account screen.",
    frame: screen, pad: [0, 0, 0, 0],
    marks: [{ at: css("#mine"), label: "Tap the Gmail address you want your letters to come from", from: "ne", gap: 1.1 }],
  },
  {
    id: "google-warning", title: "Google's warning", html: DRAWN.warning, size: "phone",
    alt: "A drawing of Google's warning that it hasn't verified this app, with a small Advanced link.",
    frame: screen, pad: [0, 0, 24, 0],
    marks: [{ at: css("#advanced"), label: "Press the small word Advanced, not the blue button", from: "s", gap: 1.6 }],
  },
  {
    id: "google-advanced", title: "Keep going", html: DRAWN.advanced, size: "phone",
    alt: "A drawing of the same warning with more text open and a link that says Go to iKratom, unsafe.",
    frame: screen, pad: [0, 0, 10, 0],
    marks: [{ at: css("#go"), label: "Press the link at the bottom that starts with Go to", from: "e" }],
  },
  {
    id: "google-allow", title: "Say yes", html: DRAWN.allow, size: "phone",
    alt: "A drawing of Google asking whether iKratom may have access, with Cancel and Continue.",
    frame: screen, pad: [0, 0, 20, 0],
    marks: [{ at: css("#continue"), label: "Scroll down and press Continue", from: "n", gap: 1.5 }],
  },
  {
    id: "google-details", title: "The only thing we can do", html: DRAWN.details, size: "phone",
    alt: "A drawing of Google's App details screen, listing one permission: Send email on your behalf.",
    frame: screen, pad: [0, 0, 0, 0],
    marks: [{ at: css("#send"), label: "This is the only permission. It lets us send, and nothing else", from: "s", gap: 1.5 }],
  },
  {
    id: "google-notice", title: "Google checks it was you", html: DRAWN.notice, size: "phone",
    alt: "A drawing of Google's notice that iKratom was granted access, with Yes, it was me.",
    frame: screen, pad: [0, 0, 0, 0],
    marks: [{ at: css("#yes"), label: "If you just connected, press Yes, it was me", from: "e" }],
  },
  {
    id: "email-app-password", title: "Connect Yahoo, AOL or iCloud", path: "/account", role: "no-email", size: "phone",
    alt: "The box for Yahoo, AOL and iCloud, with a place to paste an app password.",
    frame: (p) => [card(/Yahoo, AOL or iCloud/)(p)], pad: [20, 12, 20, 12],
    marks: [
      { at: (p) => ["Yahoo Mail", "AOL Mail", "iCloud Mail"].map((n) => p.getByRole("button", { name: n, exact: true })), label: "Pick yours", from: "e", gap: 1.6 },
      { at: link(/make an app password/), label: "Follow this link to make an app password. It is not your normal password", from: "e", gap: 1.6 },
      { at: btn(/^Connect Yahoo/), label: "Paste the app password above, then press Connect", from: "e" },
    ],
  },
  {
    id: "email-test", title: "Send yourself a test letter", path: "/account", size: "phone",
    alt: "Settings showing the test letter button.",
    frame: (p) => [card("Test letter")(p)], pad: [20, 16, 46, 16],
    marks: [{ at: (p) => card("Test letter")(p).getByRole("button"), label: "Sends one letter from you to you, so you see just what an office gets", from: "s", gap: 1.5 }],
  },
  // ── Letters ──────────────────────────────────────────────────
  {
    id: "send-list", title: "Find a letter", path: "/campaigns", role: "sender", size: "phone", keep: ["tabs"],
    after: (p) => p.evaluate(() => {
      // One letter, then the bar from the bottom of the screen right under it.
      const cards = [...document.querySelectorAll("main ul.grid > li")];
      cards.slice(1).forEach((c) => { c.style.display = "none"; });
      const t = document.querySelector('[data-tour="tabs"]');
      t.style.setProperty("position", "absolute", "important");
      t.style.bottom = "auto";
      t.style.top = `${cards[0].getBoundingClientRect().bottom + scrollY + 18}px`;
    }),
    alt: "The campaigns page on a phone, with the filters, the first letter and the buttons along the bottom.",
    frame: (p) => [p.locator("main select").first(), p.locator('[data-tour="tabs"]')], pad: [12, 0, 0, 16],
    marks: [
      { at: (p) => p.locator('[data-tour="tabs"]').getByRole("link", { name: "Campaigns" }), label: "Press Campaigns at the bottom of any page", from: "n", gap: 1.4 },
      { at: (p) => p.locator("main select").nth(1), label: "By urgency puts the ones that can't wait at the top", from: "e" },
      { at: btn(/^Your state/), label: "Only letters for your state", from: "e" },
      { at: btn(/^Not sent yet/), label: "Hides the ones you've done. You'll see this after your first letter", from: "e" },
      { at: (p) => p.locator("main ul.grid > li h2, main ul.grid > li h3").first(), label: "Tap a letter to open it", from: "ne", gap: 1.1 },
    ],
  },
  {
    id: "send-campaign", title: "Make the letter yours", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", size: "phone",
    after: (p) => p.evaluate(() => {
      // Ten names make the picture too tall to read. Show the first four.
      const names = [...document.querySelectorAll("main button")].filter((b) => /^State (Rep|Sen)\./.test(b.textContent.trim()));
      names.slice(4).forEach((b) => { (b.closest("li") ?? b).style.display = "none"; });
    }),
    alt: "A letter on a phone: the list of legislators, the Personalize button and the letter itself.",
    frame: (p) => [p.locator("main h2", { hasText: "Send to your" }), p.locator("main textarea").first()], pad: [20, 22, 26, 22],
    marks: [
      { at: btn(/Personalize with my story/), label: "Works your own story into the letter", from: "s", gap: 1.3 },
      { at: (p) => p.locator("main button", { hasText: "Rusty Cornwell" }), label: "Who gets it. Tap a name to see their record", from: "e" },
      { at: btn("Use my saved wording"), label: "Adds words you saved earlier, if you have any", from: "e", pad: 2 },
      { at: (p) => p.locator("main textarea").first(), label: "The letter. Change anything you like, or delete it and write your own", from: "in", pad: 2 },
    ],
  },
  {
    id: "send-clip", title: "Add your voice or your face", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", size: "phone",
    alt: "The Personal message box, with Record audio, Record video and an upload link.",
    frame: (p) => [p.getByText("Personal message", { exact: false }).first(), p.getByText(/or upload a clip/)], pad: [50, 70, 24, 40],
    marks: [
      { at: btn(/Record audio/), label: "Just your voice, up to 30 seconds", from: "w", gap: 1.1 },
      { at: btn(/Record video/), label: "Or a short video", from: "e", gap: 1.6 },
      { at: (p) => p.getByText(/or upload a clip/), label: "Already recorded one? Add it here", from: "e", gap: 1.6 },
    ],
  },
  {
    id: "send-batch", title: "One tap sends to every office", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", size: "phone",
    alt: "The one-click send box on a phone, with a button to send every letter.",
    frame: (p) => [p.getByText("⚡ One-click send").locator("xpath=ancestor::div[contains(@class,'border-2')]")], pad: [20, 16, 20, 16],
    marks: [
      { at: btn(/^Send \d+ personal/), label: "One separate letter to each office, from your own address", from: "ne", gap: 1.1 },
    ],
  },
  {
    id: "send-progress", title: "Watch them go", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", role: "sending", size: "phone",
    alt: "The send box part of the way through, showing 6 of 10 letters sent.",
    frame: (p) => [p.getByText("⚡ One-click send").locator("xpath=ancestor::div[contains(@class,'border-2')]")], pad: [20, 16, 20, 16],
    marks: [
      { at: (p) => p.getByText(/Sending · /).first(), label: "How many have gone. You can close the page and it keeps going", from: "e", gap: 1.6 },
      { at: btn(/Stop the remaining/), label: "Changed your mind? Stop the rest here", from: "e" },
      { at: (p) => p.getByText(/Today's safe sending/), label: "How many you can still send today", from: "s", gap: 3.2 },
    ],
  },
  {
    id: "send-call", title: "Call from the same page", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", size: "phone",
    prep: (p) => btn("Show talking points")(p).click(),
    after: (p) => p.evaluate(() => {
      const calls = [...document.querySelectorAll('main li a[href^="tel:"]')].map((a) => a.closest("li"));
      [...new Set(calls)].slice(1).forEach((li) => { li.style.display = "none"; });
    }),
    alt: "The Or call instead section, with talking points, a phone number and the Call now button.",
    frame: (p) => [p.getByText("Or call instead"), p.locator('main li a[href^="tel:"]', { hasText: "Call now" }).first()], pad: [20, 40, 18, 36],
    marks: [
      { at: btn("Hide talking points"), label: "Press Show talking points before you dial", from: "e" },
      { at: (p) => p.getByText("What to say", { exact: true }).locator("xpath=following-sibling::ol"), label: "Things to say, taken from the letter. Use your own words", from: "ne", gap: 1.1 },
      { at: (p) => p.locator('main li a[href^="tel:"]', { hasText: "Call now" }).first(), label: "Dials for you", from: "s", gap: 1.5 },
      { at: btn("I called"), label: "Press this after, so it counts", from: "s", gap: 1.5 },
    ],
  },
  {
    id: "send-share", title: "Pass it on", path: "/campaigns/ok-fund-the-kcpa-not-a-ban-2027", size: "phone",
    prep: async (p) => { const d = p.locator("main details", { hasText: "Share with your people" }).first(); if ((await d.getAttribute("open")) === null) await d.locator("summary").click(); },
    alt: "The share buttons at the bottom of a letter's page.",
    frame: (p) => [p.locator("main details", { hasText: "Share with your people" }).first()], pad: [20, 16, 40, 16],
    marks: [{ at: btn(/Copy link/), label: "Copy the link and send it to a friend", from: "s", gap: 1.5 }],
  },
  {
    id: "personalize-story", title: "Tell us your story once", path: "/account/character", size: "phone",
    alt: "The story page on a phone, with boxes for your story and what you would lose.",
    frame: (p) => [p.getByText("Your kratom story"), p.locator("main textarea").nth(1)], pad: [20, 16, 30, 16],
    marks: [
      { at: (p) => p.locator("main textarea").first(), label: "Two or three true things: your work, your family, how leaf fits your day", from: "in" },
      { at: (p) => p.locator("main textarea").nth(1), label: "What a ban would take from you. One sentence is enough", from: "in" },
    ],
  },
  // ── Every day ────────────────────────────────────────────────
  {
    id: "daily-now", title: "Only have a minute? Open Do this now", path: "/now",
    alt: "The Do this now page with one suggested action.",
    frame: (p) => [p.locator("main h1"), link(/Live pulse feed/)(p)], pad: [40, 90, 24, 90],
    marks: [
      { at: (p) => p.locator("main a").first(), label: "The one thing that helps most today", from: "e", gap: 1.6 },
      { at: link(/full brief/), label: "Got five minutes? Read the full brief", from: "e", gap: 1.6 },
    ],
  },
  {
    id: "daily-search", title: "Let bills come to you", path: "/account/saved-searches",
    alt: "The form for a new saved search.",
    frame: (p) => [p.getByRole("heading", { name: "New saved search" }), btn("Save search")(p)], pad: [24, 40, 34, 90],
    marks: [
      { at: (p) => p.locator("main input").first(), label: "Name it, like Oklahoma bans", from: "w" },
      { at: (p) => p.locator("main select").first(), label: "Pick a state, or leave it on any", from: "w" },
      { at: (p) => p.locator("main select").nth(3), label: "Choose how we tell you", from: "w" },
      { at: btn("Save search"), label: "Save. We watch from then on", from: "w" },
    ],
  },
  // ── Colors ───────────────────────────────────────────────────
  {
    id: "colors-quick", title: "Change colors from any page", path: "/dashboard", keep: ["header"],
    prep: (p) => p.locator('header nav [data-tour="appearance"]').click(),
    alt: "The color menu open under the sun button, with light, dark and five colors.",
    frame: (p) => [p.locator('header nav [data-tour="appearance"]'), p.getByRole("link", { name: /Full theme studio/ })], pad: [16, 300, 34, 330],
    marks: [
      { at: css('header nav [data-tour="appearance"]'), label: "Press the sun at the top of any page", from: "w", gap: 3 },
      { at: (p) => [/Light/, /Dark/].map((n) => p.locator("header").getByRole("button", { name: n })), label: "Light or dark", from: "e", gap: 3.2 },
      { at: (p) => [/Emerald/, /Rose/].map((n) => p.locator("header").getByRole("button", { name: n })), label: "Five ready-made colors", from: "w", gap: 3.2 },
      { at: (p) => p.getByRole("link", { name: /Full theme studio/ }), label: "Any color you like", from: "e", gap: 3.4 },
    ],
  },
  {
    id: "colors-studio", title: "Make your own color", path: "/account/appearance",
    alt: "The theme studio, with color buttons, three sliders and a live preview.",
    frame: (p) => [p.getByRole("heading", { name: "Brand color" }), btn("Reset to Emerald")(p)], pad: [24, 70, 34, 70],
    marks: [
      { at: btn("Blue"), label: "Tap a ready-made color and the site changes right away", from: "s", gap: 1.5 },
      { at: (p) => p.getByRole("slider").first(), label: "Or slide to any color. Hue picks the color itself", from: "e" },
      { at: btn("Apply color"), label: "Press Apply to keep the one you made", from: "s" },
      { at: btn("Reset to Emerald"), label: "Back to iKratom green", from: "e" },
    ],
  },
  {
    id: "colors-light", title: "Light mode in blue", path: "/dashboard", keep: ["header"],
    prefs: { "ikratom-theme": "light", "ikratom-accent": "blue" },
    alt: "The same dashboard in light mode with blue buttons.",
    frame: (p) => [p.locator("body header"), p.locator('[data-tour="briefing"]')], pad: [0, 0, 20, 0],
    marks: [{ at: css('header nav [data-tour="appearance"]'), label: "The same page, two taps later", from: "sw" }],
  },
  {
    id: "colors-lounge", title: "Make the Lounge easier to read", path: "/campaigns", keep: ["chat"],
    prep: async (p) => {
      await p.getByRole("button", { name: /Open the Lounge/ }).first().click();
      await p.getByRole("button", { name: "Text size, font and colors" }).first().click();
      await p.locator('[aria-label="Lounge live chat"]').evaluate((e) => Object.assign(e.style, { top: "20px", height: "740px" }));
    },
    alt: "The Lounge chat settings, with text size, easy-read letters, high contrast and colors.",
    frame: (p) => [p.locator('[aria-label="Lounge live chat"]')], pad: [20, 80, 20, 80],
    marks: [
      { at: (p) => p.getByRole("button", { name: "Bigger text" }), label: "Bigger or smaller text", from: "w" },
      { at: (p) => p.getByText("Easy-read letters"), label: "A font where I, l and 1 never look alike", from: "e" },
      { at: (p) => p.getByText("High contrast"), label: "Black background with white and yellow text", from: "e" },
      { at: (p) => p.locator('[aria-label="Lounge live chat"] fieldset button').nth(1), label: "The chat has its own colors", from: "s" },
    ],
  },
  // ── Dashboard ────────────────────────────────────────────────
  {
    id: "dashboard-arrange", title: "Arrange your dashboard", path: "/dashboard",
    prep: async (p) => {
      await p.locator("[data-cockpit-customize-button]").click();
      // The whole list makes a picture too tall to read. Show the first few.
      await p.evaluate(() => document.querySelectorAll('[data-tour="customizer"] li').forEach((li, i) => { if (i > 5) li.style.display = "none"; }));
    },
    alt: "The Customize panel, with ready-made layouts, show and hide boxes, arrows and colors.",
    frame: (p) => [p.locator('[data-tour="customizer"]')], pad: [20, 30, 20, 90],
    marks: [
      { at: (p) => p.locator('[data-tour="customizer"] button').nth(1), label: "Start from a ready-made layout", from: "w" },
      { at: (p) => p.locator('[data-tour="customizer"] input[type="checkbox"]').nth(1), label: "Untick anything you don't use", from: "w" },
      { at: (p) => p.locator('[data-tour="customizer"]').getByRole("button", { name: "Move up" }).nth(2), label: "Move a section up or down", from: "w" },
      { at: (p) => p.locator('[data-tour="customizer"]').getByRole("button", { name: "violet" }), label: "Change the site's color here too", from: "n", gap: 1.6 },
      { at: (p) => p.locator('[data-tour="customizer"]').getByRole("button", { name: /^Save/ }), label: "Press Save", from: "w" },
    ],
  },
  {
    id: "dashboard-tutorials", title: "Find the tutorials again", path: "/dashboard",
    alt: "The Tutorials card at the bottom of the dashboard.",
    frame: (p) => [p.locator('[data-tour="tutorials"]')], pad: [40, 24, 24, 100],
    marks: [
      { at: link(/Take the tour/), label: "See the two-minute tour again", from: "w" },
      { at: link(/Picture guides/), label: "Open these guides", from: "s", gap: 1.9 },
      { at: btn(/Reset all tutorials/), label: "Start every tip over, as if you were new", from: "w" },
    ],
  },
  // ── Settings ─────────────────────────────────────────────────
  {
    id: "settings-menu", title: "Your settings, top to bottom", path: "/account",
    alt: "The settings page, with its menu on the left and your details on the right.",
    frame: (p) => [p.locator('main a[href="#identity"]'), p.locator('main a[href="#data"]'), p.locator('main input[name="phone"]')], pad: [24, 26, 26, 90],
    marks: [
      { at: (p) => p.locator('main a[href="#identity"]'), label: "Jump to any section from this menu", from: "w" },
      { at: (p) => p.locator('main a[href="#integrations"]'), label: "Connect your email here", from: "w" },
      { at: css('main input[name="username"]'), label: "Your @name: the only name other members see", from: "n", gap: 1.5 },
      { at: css('main input[name="full_name"]'), label: "Your real name. It signs your letters, and other members never see it", from: "s", gap: 1.5 },
    ],
  },
  {
    id: "settings-tools", title: "The three Advocacy tools", path: "/account", size: "phone",
    alt: "The Advocacy tools section: My templates, My saved wording and Saved searches.",
    frame: (p) => [p.locator("#advocacy h2").first(), card("Saved searches")(p)], pad: [20, 26, 26, 26],
    marks: [
      { at: link("Preview templates →"), label: "Only a preview. It can't change or send anything", from: "e" },
      { at: link("Open my saved wording →"), label: "Save your own wording and drop it into any letter", from: "e" },
      { at: link("Manage saved searches →"), label: "Get told when a matching bill appears", from: "e" },
    ],
  },
  {
    id: "settings-privacy", title: "Choose who sees what", path: "/account/profile",
    alt: "The Who can see what list on your profile page.",
    frame: (p) => [p.getByRole("heading", { name: "Who can see what" }), p.getByRole("combobox", { name: /your friends list/ })], pad: [24, 26, 30, 26],
    marks: [
      { at: (p) => p.getByRole("combobox", { name: "Who can see your your profile page" }).or(p.getByRole("combobox", { name: "Who can see your profile page" })), label: "Your whole page: only you, friends, members or everyone", from: "w" },
      { at: (p) => p.getByRole("combobox", { name: /your friends list/ }).last(), label: "Set each part on its own", from: "w" },
    ],
  },
  // ── Alerts ───────────────────────────────────────────────────
  {
    id: "alerts-list", title: "Read your alerts", path: "/notifications",
    alt: "The notifications page with three alerts.",
    frame: (p) => [p.locator("main h1"), p.locator("main button").nth(2)], pad: [24, 30, 100, 30],
    marks: [
      { at: (p) => p.locator("main h2, main button").filter({ hasText: "New campaign for Oklahoma" }), label: "Tap one to go straight to it", from: "s", gap: 1.5 },
      { at: link(/Manage preferences/), label: "Choose what reaches you", from: "n", gap: 1.5 },
      { at: btn("Mark all read"), label: "Clear the number on the bell", from: "n", gap: 2.6 },
    ],
  },
  {
    id: "alerts-prefs", title: "Choose when we bother you", path: "/account",
    alt: "The delivery part of the notification settings, with quiet hours and how often.",
    frame: (p) => [p.getByRole("heading", { name: "How to deliver" }), btn("Save preferences")(p)], pad: [24, 30, 30, 90],
    marks: [
      { at: css('main input[name="email"]'), label: "Turn emails on or off", from: "w" },
      { at: (p) => ["start", "end"].map((n) => p.locator(`main input[name="quiet_hours_${n}"]`)), label: "Quiet hours: nothing buzzes between these times", from: "w" },
      { at: (p) => p.locator("main select", { hasText: "Instant" }), label: "Right away, or one summary a day", from: "w" },
      { at: btn("Save preferences"), label: "Press Save", from: "w" },
    ],
  },
  // ── Officials and bills ──────────────────────────────────────
  {
    id: "reps-dashboard", title: "Your officials, on your dashboard", path: "/dashboard",
    alt: "Four officials with their photos, phone numbers and email buttons.",
    frame: (p) => [p.locator('[data-tour="my-reps"]')], pad: [10, 20, 20, 20], maxHeight: 470,
    marks: [
      { at: (p) => p.locator('[data-tour="my-reps"]').getByRole("link", { name: /^202-224/ }).first(), label: "Tap the number to call", from: "e" },
      { at: (p) => p.locator('[data-tour="my-reps"]').getByRole("link", { name: /intel briefing/i }).nth(1), label: "What they sponsored, voted for and said", from: "e" },
    ],
  },
  {
    id: "bills-find", title: "Find a bill", path: "/bills",
    alt: "The bill tracker, with a search box, a state list and bills below.",
    frame: (p) => [p.locator("main input").first(), p.locator("main h3").nth(1)], pad: [26, 26, 60, 26],
    marks: [
      { at: (p) => p.locator("main input").first(), label: "Search by number or topic", from: "n", gap: 1.5 },
      { at: (p) => p.locator("main select").first(), label: "Your state, or any other", from: "s", gap: 1.5 },
      { at: btn(/Anti-kratom/), label: "Show only bans, or only good bills", from: "s", gap: 1.5 },
      { at: (p) => p.locator("main h3").first(), label: "Open a bill for a plain-English summary", from: "e" },
    ],
  },
  // ── Calls ────────────────────────────────────────────────────
  {
    id: "calls-make", title: "Make a call", path: "/calls",
    prep: (p) => p.locator("main summary", { hasText: "James Lankford" }).click(),
    alt: "The calls page with one official open, the number and the call button.",
    frame: (p) => [p.locator('[data-tour="call-stats"]'), p.locator("main summary", { hasText: "Tom Cole" })], pad: [20, 24, 20, 90],
    marks: [
      { at: (p) => p.locator("main summary", { hasText: "James Lankford" }), label: "Tap a name to open it", from: "w" },
      { at: (p) => p.locator('main details[open] input[type="checkbox"]').first(), label: "Want a transcript? Tick this first", from: "w" },
      { at: (p) => p.locator("main details[open]").getByRole("button", { name: /Call now/ }).first(), label: "Your phone dials. Give your name and your town", from: "e" },
    ],
  },
  // ── Community ────────────────────────────────────────────────
  {
    id: "community-lounge", title: "Say hi in the Lounge", path: "/forum",
    alt: "The community page with the Lounge chat and a message box.",
    frame: (p) => [p.locator("main h1"), p.locator("main textarea").first()], pad: [24, 26, 34, 90],
    marks: [
      { at: link(/^Your state/), label: "Your state's own forum", from: "w" },
      { at: (p) => p.locator("main textarea").first(), label: "Type here. Members see only your @name", from: "w" },
    ],
  },
  {
    id: "community-forum", title: "Post in your state's forum", path: "/forum/OK",
    alt: "The Oklahoma forum with three posts and a New thread button.",
    frame: (p) => [p.locator("main h1"), p.locator("main h3").nth(1), link(/New thread/)(p)], pad: [26, 26, 70, 90],
    marks: [
      { at: link(/New thread/), label: "Start your own post. You can add pictures", from: "s", gap: 1.5 },
      { at: (p) => p.locator("main h3").first(), label: "Open a post to read and reply", from: "w" },
    ],
  },
  {
    id: "community-groups", title: "Start or join a group", path: "/coalitions",
    alt: "The groups page with a box to start a group and a list of public groups.",
    frame: (p) => [p.locator("main input").first(), link(/Norman Neighbors/)(p)], pad: [70, 40, 24, 100],
    marks: [
      { at: (p) => p.locator("main input").first(), label: "Name your group and press Start", from: "w" },
      { at: link(/Oklahoma Shop Owners/), label: "Or open one that's already going", from: "w" },
    ],
  },
  // ── Phone ────────────────────────────────────────────────────
  {
    id: "phone-nav", title: "Getting around on your phone", path: "/dashboard", size: "phone", keep: ["header", "tabs"],
    prep: (p) => p.evaluate(() => {
      const t = document.querySelector('[data-tour="tabs"]');
      t.style.setProperty("position", "absolute", "important"); t.style.top = "640px"; t.style.bottom = "auto";
      document.querySelector("main").style.maxHeight = "560px"; document.querySelector("main").style.overflow = "hidden";
    }),
    alt: "The dashboard on a phone, with the top bar and the buttons along the bottom.",
    frame: (p) => [p.locator("body header"), p.locator('[data-tour="tabs"]')], pad: [0, 0, 0, 0],
    marks: [
      { at: css('header [data-tour="menu"]'), label: "Everything else is in this menu, settings and alerts too", from: "sw", gap: 2.2 },
      { at: (p) => p.locator("header").getByRole("button", { name: /Install iKratom/ }).last(), label: "Put iKratom on your home screen", from: "s", gap: 2 },
      { at: css('[data-tour="tabs"]'), label: "The five places you'll use most", from: "n", gap: 1.6 },
    ],
  },
  // ── Shops ────────────────────────────────────────────────────
  {
    id: "shop-kit", title: "Print a counter card for your shop", path: "/spread", role: "shop",
    alt: "The counter card page, with a shop name box, a state list and a print button.",
    frame: (p) => [p.locator("main h1"), p.locator("main h2").first()], pad: [24, 30, 52, 30],
    marks: [
      { at: (p) => p.locator("main input").first(), label: "Type your shop's name", from: "n", gap: 1.5 },
      { at: (p) => p.locator("main select").first(), label: "Pick your state", from: "n", gap: 1.5 },
      { at: btn("Update kit"), label: "Update the card", from: "n", gap: 1.5 },
      { at: btn(/Print kit/), label: "Print it and set it by the register", from: "w" },
    ],
  },
  {
    id: "role-tick", title: "Tell us what you do", path: "/account", size: "phone",
    alt: "Two boxes in Settings, one for shop owners and one for medical professionals.",
    frame: (p) => [p.getByRole("heading", { name: /What you do/ }), p.locator('main input[name="is_medical_professional"]').locator("xpath=..")], pad: [24, 40, 30, 40],
    marks: [
      { at: (p) => p.locator('main input[name="is_shop_owner"]').locator("xpath=.."), label: "Tick this if you own or run a shop", from: "in", pad: 3 },
      { at: (p) => p.locator('main input[name="is_medical_professional"]').locator("xpath=.."), label: "Tick this if you work in health care, then press Save changes", from: "in", pad: 3 },
    ],
  },
  // ── Profile ──────────────────────────────────────────────────
  {
    id: "profile-page", title: "Your profile page", path: "/account/profile", size: "phone",
    alt: "The page where you edit your profile, with the photo button, the bio box and the menu for who can see it.",
    frame: (p) => [p.locator("main h1").first(), p.locator("main textarea").first()], pad: [20, 16, 24, 16],
    marks: [
      { at: (p) => p.locator("main").getByRole("link", { name: /Profile photo/ }), label: "Add a photo or a drawing. It's optional", from: "ne", gap: 1.1 },
      { at: (p) => p.locator("main select").first(), label: "Choose who sees each part", from: "n", gap: 1.5 },
    ],
  },
  // ── Help ─────────────────────────────────────────────────────
  {
    id: "help-panel", title: "The Help tab", path: "/campaigns", keep: ["help"], prep: help(),
    alt: "The help panel, listing what to set up next and questions people ask on this page.",
    frame: (p) => [inHelp("header")(p), inHelp('section[aria-labelledby="help-try"]')(p)], pad: [0, 0, 20, 0],
    marks: [
      { at: inHelp('section[aria-labelledby="help-next"] li a, [data-help-panel] section[aria-labelledby="help-next"] li button'), label: "Things you haven't set up yet. Press the green button to do one now", from: "s" },
      { at: helpBtn(/^Not for me/), label: "Not interested? Wave it away and it won't come back", from: "e" },
      { at: helpBtn("Remind me to…"), label: "Quick questions for the page you're on, and a fast way to set a reminder", from: "e" },
    ],
  },
  {
    id: "help-answer", title: "Ask in your own words", path: "/campaigns", keep: ["help"], prep: help("can I change the colors?"),
    alt: "The help panel answering a question about colors, with color buttons to press right there.",
    frame: (p) => [inHelp("header")(p), helpBtn(/Ask a person/)(p)], pad: [0, 0, 22, 0],
    marks: [
      { at: inHelp("li > p"), label: "Your question, in your own words", from: "w" },
      { at: helpBtn("Rose"), label: "Some things you can change right here", from: "e" },
      { at: (p) => p.locator("[data-help-panel]").getByRole("link", { name: "Open the theme studio" }), label: "The green button takes you to the right page", from: "e" },
      { at: helpBtn(/Ask a person/), label: "Didn't help? Send it to our team", from: "e" },
    ],
  },
  {
    id: "help-reminder", title: "Ask for a reminder", path: "/campaigns", keep: ["help"], prep: help("Remind me Monday at 9 to call my senator"),
    alt: "The help panel with a reminder filled in for Monday at 9.",
    frame: (p) => [inHelp("header")(p), helpBtn("Set this reminder")(p)], pad: [0, 0, 30, 0],
    marks: [
      { at: inHelp('input[type="datetime-local"]'), label: "Check the day and time. Change them if you like", from: "w" },
      { at: helpBtn("Set this reminder"), label: "Nothing is saved until you press this", from: "e" },
    ],
  },
  // ── Leaders ──────────────────────────────────────────────────
  {
    id: "leader-workshop", title: "Your leader workshop", path: "/leader", role: "leader",
    alt: "The leader workshop page with cards for field signup, campaigns, the forum queue and groups.",
    frame: (p) => [link(/Field signup/)(p), link(/Run a group/)(p)], pad: [30, 26, 40, 90],
    marks: [
      { at: link(/Field signup/), label: "Sign someone up in person in 30 seconds", from: "w" },
      { at: link(/Write a campaign/), label: "Write a letter for your state or town", from: "w" },
      { at: link(/Forum queue/), label: "Approve posts that are waiting", from: "w" },
      { at: link(/Run a group/), label: "Events, call-in days and more", from: "s", gap: 1.4 },
    ],
  },
  {
    id: "leader-campaign", title: "Write a campaign", path: "/admin/campaigns/new", role: "leader",
    alt: "The first step of the new campaign form.",
    frame: (p) => [p.locator("main h1"), btn(/^Next/)(p)], pad: [24, 40, 30, 40],
    marks: [
      { at: (p) => p.locator("main form input, main input").first(), label: "Say what the reader should do", from: "ne", gap: 1.1 },
      { at: (p) => p.locator("main textarea").first(), label: "Why it matters here, in two or three sentences", from: "ne", gap: 1.1 },
      { at: btn(/^Next/), label: "Next: who gets it, then the letter", from: "w" },
    ],
  },
];
