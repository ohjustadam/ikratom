"use client";

import { useRef, useState } from "react";
import { uploadPhoto } from "@/modules/profile/prepare-image";
import { MAX_FORUM_IMAGES } from "@/lib/forum-images";

/**
 * Add up to six images to a forum post (0349) or a group post (0372). Each photo is re-encoded on the
 * device (no EXIF or GPS leaves the phone), stripped again by the server and
 * stored the moment it is picked; only its owner can open it until the post
 * goes up. Hidden photo_ids inputs carry the ids with the form.
 */
export function ForumImagePicker({ photoIds, onChange, kind = "forum" }: {
  photoIds: string[];
  /** Where the images go: it decides who may open them. */
  kind?: "forum" | "group";
  onChange: (ids: string[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const room = MAX_FORUM_IMAGES - photoIds.length;

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const list = [...files].slice(0, room);
    if (files.length > room) setError(`Up to ${MAX_FORUM_IMAGES} images per post.`);
    setBusy(list.length);
    const added: string[] = [];
    for (const f of list) {
      try {
        added.push((await uploadPhoto(f, kind)).id);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't add that image.");
      }
      setBusy((n) => n - 1);
    }
    if (added.length) onChange([...photoIds, ...added]);
    if (input.current) input.current.value = "";
  }

  return (
    <div className="mt-2 text-xs">
      {photoIds.map((id) => <input key={id} type="hidden" name="photo_ids" value={id} />)}
      <input ref={input} type="file" accept="image/*" multiple hidden aria-label="Add images"
        onChange={(e) => void pick(e.target.files)} />
      {photoIds.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-2">
          {photoIds.map((id) => (
            <li key={id} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/media/${id}`} alt="Image to post" className="h-16 w-16 rounded border border-zinc-700 object-cover" />
              <button type="button" onClick={() => onChange(photoIds.filter((p) => p !== id))}
                aria-label="Remove this image"
                className="absolute -right-1.5 -top-1.5 h-5 w-5 rounded-full border border-zinc-700 bg-zinc-900 text-[11px] leading-none text-zinc-300 hover:text-red-300">
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy > 0 || room <= 0} onClick={() => input.current?.click()}
          className="rounded-md border border-zinc-700 px-2.5 py-1 text-zinc-300 hover:border-emerald-500 disabled:opacity-50">
          {busy > 0 ? `Adding ${busy}…` : `🖼 Add images${photoIds.length ? ` (${photoIds.length}/${MAX_FORUM_IMAGES})` : ""}`}
        </button>
        <span className="text-zinc-500">Location data is removed. New accounts&apos; images are checked by a moderator first.</span>
      </div>
      {error && <p role="alert" className="mt-1 text-red-300">{error}</p>}
    </div>
  );
}
