import type { ForumImageRef } from "@/lib/forum-images";

/**
 * A forum post's images (0349). Each opens full size so a reader can zoom a
 * tutorial screenshot. A held image is only ever returned to its author and to
 * admins (RLS), so the "waiting" note is shown to exactly the people who can
 * see it.
 */
export function ForumImages({ images }: { images?: ForumImageRef[] }) {
  if (!images || images.length === 0) return null;
  return (
    <div className={`mt-3 grid gap-2 ${images.length === 1 ? "grid-cols-1" : "grid-cols-2 sm:grid-cols-3"}`}>
      {images.map((img) => (
        <figure key={img.photoId} className="relative">
          <a href={`/api/media/${img.photoId}`} target="_blank" rel="noreferrer" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/media/${img.photoId}`}
              alt="Image posted with this message"
              loading="lazy"
              className={`w-full rounded-md border border-zinc-800 object-contain ${images.length === 1 ? "max-h-[32rem]" : "max-h-60"} ${img.status === "held" ? "opacity-60" : ""}`}
            />
          </a>
          {img.status === "held" && (
            <figcaption className="absolute inset-x-1 bottom-1 rounded bg-zinc-950/85 px-2 py-1 text-[11px] text-amber-300">
              Waiting for a moderator. Only you can see it for now.
            </figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}
