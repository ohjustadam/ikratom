"use client";

import { useRef, useState } from "react";
import { motion, useInView, useReducedMotion } from "framer-motion";
import { SHOTS, type Mark, type ShotId } from "./guides";

const GOLD = "#fbbf24";
/** Seconds between one mark starting and the next. */
const BEAT = 0.7;
/** Seconds after the picture reaches mid-screen before the first mark starts. */
const START = 0.9;

/**
 * A screenshot whose circles and arrows draw themselves, in order, once its
 * top reaches the middle of the screen (PJ, 12-19: they used to finish before
 * the picture was centered). Tapping a numbered line zooms the picture to that spot,
 * which is what makes a desktop screenshot readable on a phone. With reduced
 * motion the marks are simply there.
 */
export function AnnotatedShot({ id, eager = false }: { id: ShotId; eager?: boolean }) {
  const shot = SHOTS[id];
  const box = useRef<HTMLDivElement>(null);
  const seen = useInView(box, { once: true, margin: "0px 0px -45% 0px" });
  const still = useReducedMotion() ?? false;
  const [run, setRun] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);

  const at = zoom === null ? null : zoomTo(shot.marks[zoom], shot.w, shot.h);
  const narrow = shot.w < shot.h * 0.75;
  const button = "inline-flex min-h-11 items-center gap-1.5 rounded-full border border-emerald-700 bg-emerald-950/40 px-4 text-sm font-semibold text-emerald-300 hover:border-emerald-400 hover:text-emerald-200";

  return (
    <figure className="mt-4">
      <div ref={box} className={`overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950 ${narrow ? "mx-auto max-w-sm" : shot.w < 500 ? "mx-auto max-w-md" : ""}`}>
        <motion.div
          className="relative"
          style={{ transformOrigin: "0 0" }}
          animate={at ?? { scale: 1, x: "0%", y: "0%" }}
          transition={{ duration: still ? 0 : 0.45, ease: "easeInOut" }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- already sized and compressed */}
          <img src={`/tutorials/${id}.webp`} width={shot.w} height={shot.h} alt={shot.alt} loading={eager ? "eager" : "lazy"} decoding="async" className="block h-auto w-full" />
          <svg key={run} viewBox={`0 0 ${shot.w} ${shot.h}`} aria-hidden className="absolute inset-0 h-full w-full">
            {shot.marks.map((m, i) => (
              <MarkDrawing key={m.label} mark={m} n={i + 1} w={shot.w} show={seen} still={still} delay={START + i * BEAT} faded={zoom !== null && zoom !== i} />
            ))}
          </svg>
        </motion.div>
      </div>
      <figcaption>
        <ol className="mt-3 grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {shot.marks.map((m, i) => (
            <li key={m.label}>
              <button
                type="button"
                onClick={() => setZoom(zoom === i ? null : i)}
                aria-pressed={zoom === i}
                className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-2 py-1 text-left text-sm text-zinc-200 hover:bg-zinc-900 aria-pressed:bg-zinc-900"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-black" style={{ background: GOLD }}>{i + 1}</span>
                {m.label}
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex flex-wrap items-center gap-2 px-2">
          {zoom !== null
            ? <button type="button" onClick={() => setZoom(null)} className={button}>Show the whole picture</button>
            : <span className="inline-flex min-h-11 items-center pr-2 text-sm font-semibold text-zinc-300">👆 Tap a number to zoom in</span>}
          <button type="button" onClick={() => { setZoom(null); setRun(run + 1); }} className={`${button} motion-reduce:hidden`}>↻ Play again</button>
          <a href={`/tutorials/save/${id}.jpg`} download={`ikratom-${id}.jpg`} className={button}>↓ Save picture</a>
        </div>
      </figcaption>
    </figure>
  );
}

/** Scale and shift that put a mark's ring, with room around it, mid-picture. */
function zoomTo({ ring, badge }: Mark, w: number, h: number) {
  const left = Math.min(ring.x, badge.x - 40), right = Math.max(ring.x + ring.w, badge.x + 40);
  const top = Math.min(ring.y, badge.y - 40), bottom = Math.max(ring.y + ring.h, badge.y + 40);
  const scale = Math.max(1, Math.min(3, (0.92 * w) / (right - left), (0.92 * h) / (bottom - top)));
  // Never past the edge: the picture always fills its frame.
  const shift = (mid: number, size: number) => Math.min(0, Math.max(size - size * scale, size / 2 - mid * scale));
  return { scale, x: `${(shift((left + right) / 2, w) / w) * 100}%`, y: `${(shift((top + bottom) / 2, h) / h) * 100}%` };
}

function MarkDrawing({ mark, n, w, show, still, delay, faded }: { mark: Mark; n: number; w: number; show: boolean; still: boolean; delay: number; faded: boolean }) {
  const { ring, badge, arrow, head } = mark;
  const r = Math.min(26, Math.max(15, w * 0.026));
  const line = Math.max(2.5, r * 0.17);
  // The server can't know about reduced motion, so the start is always hidden
  // and reduced motion only takes the time away.
  const draw = (after: number, duration: number) => ({
    initial: { pathLength: 0, opacity: 0 },
    animate: show ? { pathLength: 1, opacity: 1 } : undefined,
    transition: still ? { duration: 0 } : { pathLength: { delay: delay + after, duration, ease: "easeInOut" as const }, opacity: { delay: delay + after, duration: 0.01 } },
  });
  // Each stroke twice: a dark edge under the gold, so it shows on any color.
  const stroke = (gold: boolean) => ({ fill: "none", stroke: gold ? GOLD : "#000", strokeOpacity: gold ? 1 : 0.55, strokeWidth: gold ? line : line * 2, strokeLinecap: "round" as const, strokeLinejoin: "round" as const });
  return (
    <g style={{ opacity: faded ? 0.25 : 1, transition: "opacity .3s" }}>
      {[false, true].map((gold) => (
        <g key={String(gold)}>
          {arrow && <motion.path d={arrow} {...stroke(gold)} {...draw(0.2, 0.3)} />}
          {head && <motion.path d={head} {...stroke(gold)} {...draw(0.45, 0.15)} />}
          <motion.rect x={ring.x} y={ring.y} width={ring.w} height={ring.h} rx={ring.r} {...stroke(gold)} {...draw(0.5, 0.5)} />
        </g>
      ))}
      <motion.g
        initial={{ scale: 0 }}
        animate={show ? { scale: 1 } : undefined}
        transition={still ? { duration: 0 } : { delay, type: "spring", stiffness: 420, damping: 18 }}
        style={{ transformBox: "fill-box", transformOrigin: "center" }}
      >
        <circle cx={badge.x} cy={badge.y} r={r} fill={GOLD} stroke="#000" strokeOpacity={0.55} strokeWidth={line * 0.6} />
        <text x={badge.x} y={badge.y} dy="0.35em" textAnchor="middle" fontSize={r * 1.15} fontWeight={800} fill="#000">{n}</text>
      </motion.g>
    </g>
  );
}
