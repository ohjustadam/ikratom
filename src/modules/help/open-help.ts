/** Opens the help panel from anywhere, with a question already asked if given. */
export const OPEN_HELP = "ik:open-help";
export function openHelp(question?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_HELP, { detail: { question } }));
}
