import { briefingCtx1 } from "./briefing-ctx-1";
import { briefingCtx2 } from "./briefing-ctx-2";
import { briefingCtx3 } from "./briefing-ctx-3";
import { briefingCtx4 } from "./briefing-ctx-4";

// Everything the page derives for one briefing, built in 4 steps (each step
// takes the previous step's result) so no file grows past the size limit.
export async function buildBriefingCtx(input: Parameters<typeof briefingCtx1>[0]) {
  const s1 = await briefingCtx1(input);
  const s2 = briefingCtx2(s1);
  const s3 = briefingCtx3(s2);
  const s4 = await briefingCtx4(s3);
  return s4;
}

export type BriefingCtx = Awaited<ReturnType<typeof buildBriefingCtx>>;
