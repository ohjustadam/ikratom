"use client";

import { useState } from "react";

/** Click-to-play: YouTube's still until pressed, then the no-cookie player in place. */
export function FeaturedVideoPlayer({ id, title }: { id: string; title: string }) {
  const [playing, setPlaying] = useState(false);
  return (
    <div className="relative aspect-video overflow-hidden rounded-lg border border-zinc-800 bg-black">
      {playing ? (
        <iframe
          src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
          title={title}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="absolute inset-0 h-full w-full"
        />
      ) : (
        <button type="button" onClick={() => setPlaying(true)} className="group absolute inset-0" aria-label={`Play: ${title}`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- YouTube's CDN serves it; no Netlify image cost */}
          <img src={`https://i.ytimg.com/vi/${id}/hqdefault.jpg`} alt="" className="h-full w-full object-cover opacity-90 group-hover:opacity-100" />
          <span className="absolute inset-0 m-auto flex h-14 w-20 items-center justify-center rounded-xl bg-red-600/90 text-2xl text-white group-hover:bg-red-600">▶</span>
        </button>
      )}
    </div>
  );
}
