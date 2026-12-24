/**
 * The single image on a group post from before 2026-12-24, when posts started
 * taking several (coalition_post_images, 0372). Opens full size, so a member
 * can save it to share.
 */
export function GroupImage({ id }: { id: string }) {
  return (
    <a href={`/api/media/${id}`} target="_blank" rel="noreferrer" className="mt-2 block">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/media/${id}`}
        alt="Posted by a group member"
        loading="lazy"
        className="max-h-[32rem] w-auto max-w-full rounded-md border border-zinc-800"
      />
    </a>
  );
}
