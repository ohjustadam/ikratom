import { HELP_TOPICS, topicsForPage, type HelpTopic } from "./topics";

/**
 * Finds the help notes that fit a question. This answers on its own for
 * visitors, and when the free AI is out of turns for the day. With AI, it picks
 * the few notes the AI may answer from.
 */
const STOP = new Set("a an and are as at be been but by can change could did do does dont for from get give go got had has have how i if im in into is it its ive just know let like make me my need no not of on one or our out please so some tell than that the their them then there they thing this to too up us use want was we were what when where which who why will with would you your ikratom kratom site page".split(" "));

/** Words people use for the same thing. */
const SAME: Record<string, string> = {
  mail: "email", emails: "email", inbox: "email", rep: "representative", reps: "representative", congressman: "representative", congresswoman: "representative",
  notification: "alert", notify: "alert", ping: "alert", colour: "color", pic: "picture", photo: "picture", cell: "phone", mobile: "phone",
  signin: "login", signup: "account", cancel: "stop", disable: "stop", mute: "stop", petition: "letter", text: "text",
};

const stem = (w: string) => {
  const s = w.length > 5 ? w.replace(/(?:ing|ed|es)$/, "") : w;
  const t = s.length > 3 ? s.replace(/s$/, "") : s;
  return t.length > 4 ? t.replace(/e$/, "") : t;
};
export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/['’]/g, "").split(/[^a-z0-9]+/)
    .filter((w) => w && !STOP.has(w))
    .map((w) => stem(SAME[w] ?? w));
}

const INDEX = HELP_TOPICS.map((t) => ({
  topic: t,
  title: new Set(tokens(t.title)),
  words: new Set(tokens(t.words)),
  body: new Set(tokens(t.answer)),
}));
const seenIn = new Map<string, number>();
for (const e of INDEX) for (const w of new Set([...e.title, ...e.words, ...e.body])) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
/** A word in one note says more than a word in twenty. */
const weight = (w: string) => Math.log(1 + INDEX.length / (seenIn.get(w) ?? INDEX.length));

export type Match = { topic: HelpTopic; score: number };

export function matchTopics(question: string, path = "/", max = 3): Match[] {
  const asked = [...new Set(tokens(question))];
  if (!asked.length) return [];
  const here = new Set(topicsForPage(path).map((t) => t.id));
  return INDEX
    .map((e) => {
      let score = 0;
      for (const w of asked) score += weight(w) * (e.title.has(w) ? 3 : e.words.has(w) ? 2 : e.body.has(w) ? 0.8 : 0);
      // On a tie, what this page is about wins.
      if (score > 0 && here.has(e.topic.id)) score += 0.6;
      return { topic: e.topic, score };
    })
    .filter((m) => m.score >= 2)
    .sort((a, b) => b.score - a.score)
    // Beside a clear winner, a faint match is only a confusing extra button.
    .filter((m, _i, all) => m.score >= all[0].score * 0.45)
    .slice(0, max);
}
