/** What the member reads after "Draft with AI": who wrote the letter in front of them. */
export function noteFor(provider: string): string {
  if (provider === "no_story") return "Add your kratom story and this can write in your own voice. For now, here's the plain letter.";
  if (provider === "own_words") return "The AI's draft didn't work out, so this is our standard letter with your own words in it. Edit away.";
  if (provider === "template") return "That draft didn't work out, so here's the plain letter. Edit away.";
  return `✨ Drafted in your voice (${provider}). Review + tweak before sending.`;
}
