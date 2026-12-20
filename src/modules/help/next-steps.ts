/**
 * "Set up next": what a member could turn on and hasn't. Worked out from their
 * own account, never guessed, and each line can be waved away for good on that
 * device. Ordered by how much it helps. On 2026-12-19 only 8 of 80 members had
 * connected their own mailbox for letters, the step that turns an hour of
 * sending into one tap. (Our alert emails are separate: 77 of 80 got those.)
 */
export type SetupFacts = {
  hasAddress: boolean;
  emailConnected: boolean;
  hasSentLetter: boolean;
  hasStory: boolean;
  hasPhoneAlerts: boolean;
  nameChosen: boolean;
  inGroup: boolean;
  hasSavedSearch: boolean;
  hasReminder: boolean;
};

export type SetupStep = {
  id: string;
  icon: string;
  title: string;
  why: string;
  /** Where the button goes. A step with `does` is done inside the panel. */
  href: string;
  label: string;
  does?: "phone-alerts" | "reminder";
  done: (f: SetupFacts) => boolean;
};

export const SETUP_STEPS: SetupStep[] = [
  { id: "address", icon: "📍", title: "Add your address", why: "It finds everyone who represents you. Only you can see it.", href: "/account#identity", label: "Add it", done: (f) => f.hasAddress },
  { id: "email", icon: "🔌", title: "Send letters from your own email", why: "Connect it once, and one tap reaches every office.", href: "/account#integrations", label: "Connect", done: (f) => f.emailConnected },
  { id: "letter", icon: "✉️", title: "Send your first letter", why: "There's one ready to go. It takes about two minutes.", href: "/campaigns", label: "Pick one", done: (f) => f.hasSentLetter },
  { id: "phone-alerts", icon: "🔔", title: "Turn on phone alerts", why: "Hear about a vote while there's still time to act.", href: "/account#notifications", label: "Turn on", does: "phone-alerts", done: (f) => f.hasPhoneAlerts },
  { id: "story", icon: "✨", title: "Write your story once", why: "Personalize then puts it in every letter for you.", href: "/account/character", label: "Write it", done: (f) => f.hasStory },
  { id: "reminder", icon: "⏰", title: "Set a reminder", why: "Pick a day to come back and send one letter.", href: "/reminders", label: "Set one", does: "reminder", done: (f) => f.hasReminder },
  { id: "name", icon: "🙋", title: "Pick your own @name", why: "You still have the one we made up for you.", href: "/account#identity", label: "Pick one", done: (f) => f.nameChosen },
  { id: "group", icon: "👥", title: "Join a group", why: "People near you, with one letter to send each week.", href: "/coalitions", label: "Look", done: (f) => f.inGroup },
  { id: "saved-search", icon: "🔎", title: "Let us watch for new bills", why: "Save a search once. We tell you when one matches.", href: "/account/saved-searches", label: "Set it up", done: (f) => f.hasSavedSearch },
];

export function nextSteps(facts: SetupFacts, skipped: string[] = []): { todo: SetupStep[]; done: number; total: number } {
  const done = SETUP_STEPS.filter((s) => s.done(facts)).length;
  return { todo: SETUP_STEPS.filter((s) => !s.done(facts) && !skipped.includes(s.id)), done, total: SETUP_STEPS.length };
}
