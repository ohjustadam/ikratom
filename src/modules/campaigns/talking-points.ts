const SKIP = [
  /^dear\b/i,
  /^my name is\b/i,
  /^thank you/i,
  /^sincerely/i,
  /^regards/i,
  /\{\{[a-z_]+\}\}/i, // template placeholders
];

/**
 * Short points to say on a call, taken from the letter: the first sentence of
 * each real paragraph. Greetings and sign-offs are skipped, and "I'm writing"
 * becomes "I'm calling", because someone reads these out loud.
 */
export function extractTalkingPoints(body: string, maxPoints: number): string[] {
  if (!body) return [];
  const points: string[] = [];
  for (const raw of body.split(/\n\s*\n/)) {
    const p = raw.replace(/\s+/g, " ").trim();
    if (!p || SKIP.some((re) => re.test(p))) continue;
    const sentence = (p.match(/^([^.!?]+[.!?])/)?.[1] ?? p).trim();
    if (sentence.length < 20 || sentence.length > 240) continue;
    points.push(sentence.replace(/^(I['’]m|I am) writing\b/i, "$1 calling"));
    if (points.length >= maxPoints) break;
  }
  return points;
}
