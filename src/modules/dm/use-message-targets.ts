"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { messageTargetIds } from "./message-targets";

/**
 * The people on a live page (chat, a forum thread) who get a Message button.
 * Each person is asked about once per page view, all new ones in one call.
 * `known` = the answer the server already worked out for the first load, with
 * the ids it asked about.
 */
export function useMessageTargets(
  ids: (string | null | undefined)[],
  meId: string | null,
  known?: { asked: string[]; ok: string[] },
): Set<string> {
  const [ok, setOk] = useState<Set<string>>(() => new Set(known?.ok));
  const asked = useRef<Set<string>>(new Set(known?.asked));
  const key = [...new Set(ids.filter((id): id is string => !!id && id !== meId))].sort().join(",");

  useEffect(() => {
    if (!meId || !key) return;
    const fresh = key.split(",").filter((id) => !asked.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => asked.current.add(id));
    messageTargetIds(createClient(), fresh).then(
      (found) => { if (found.length) setOk((cur) => new Set([...cur, ...found])); },
      () => fresh.forEach((id) => asked.current.delete(id)),
    );
  }, [key, meId]);

  return ok;
}
