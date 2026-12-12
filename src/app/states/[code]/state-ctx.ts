import { stateCtx1 } from "./state-ctx-1";

// Everything the page derives for one briefing, built in 1 steps (each step
// takes the previous step's result) so no file grows past the size limit.
export async function buildStateCtx(input: Parameters<typeof stateCtx1>[0]) {
  const s1 = await stateCtx1(input);
  return s1;
}

export type StateCtx = Awaited<ReturnType<typeof buildStateCtx>>;
