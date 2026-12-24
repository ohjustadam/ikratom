"use client";

import { useId, useRef, useState, type RefObject } from "react";
import {
  addedTags, completeTag, parseTags, replaceHandle, tagAtCaret,
  MAX_MENTIONS_PER_MESSAGE, MAX_MENTIONS_PER_POST, type TagWord,
} from "@/lib/mentions";
import { checkTags, getTagContext } from "./check-actions";
import { searchForumThreads } from "./forum-search";
import { tagOptions, unlessTyped, type TagOption } from "./options";
import { EMPTY_CONTEXT, needsAnswer, type TagCheck, type TagContext, type TagPlace } from "./types";

/** What to post after the check: the words (a name may have been fixed) and the crowd words agreed to. */
export type TagAnswer = { text: string; words: TagWord[] };

// One question per place per page view, shared by every box on the page.
const contexts = new Map<string, Promise<TagContext>>();
function loadContext(place: TagPlace): Promise<TagContext> {
  const key = place.kind === "group" ? `group:${place.slug}` : place.kind;
  let hit = contexts.get(key);
  if (!hit) {
    hit = getTagContext(place).catch(() => { contexts.delete(key); return EMPTY_CONTEXT; });
    contexts.set(key, hit);
  }
  return hit;
}

/**
 * Tagging for one text box: suggestions while typing "@name", "@group/…" or
 * "#forum title", and a check just before posting. Used by the Lounge, group
 * chat, forum posts and group posts, so tagging behaves the same in all of
 * them. The box keeps its own layout and Send button:
 *
 *   const tags = useTagBox({ place, people, text, setText, inputRef });
 *   <TagAssist box={tags} />
 *   <textarea ref={inputRef} value={text} {...tags.input} onKeyDown={(e) => { if (!tags.onKeyDown(e)) … }} />
 *   const ok = await tags.confirm(text); if (!ok) return;   // before posting
 */
export function useTagBox({ place, people, text, setText, inputRef, maxLength, previousText }: {
  place: TagPlace;
  /** Lowercase usernames already visible here. */
  people: string[];
  text: string;
  setText: (v: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  maxLength?: number;
  /** On an edit: the text before it, so only new tags are checked. */
  previousText?: string;
}) {
  const listId = useId();
  const [caret, setCaret] = useState(-1);
  const [index, setIndex] = useState(0);
  const [ctx, setCtx] = useState<TagContext>(EMPTY_CONTEXT);
  const [found, setFound] = useState<TagOption[]>([]);
  const [ask, setAsk] = useState<{ check: TagCheck; text: string } | null>(null);
  const answer = useRef<((v: TagAnswer | null) => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asked = useRef("");

  const typing = caret >= 0 ? tagAtCaret(text, caret) : null;
  // While a longer title is being typed, the last answer narrows until the next one lands.
  const options = !typing ? []
    : typing.kind === "forum" ? found.filter((o) => o.label.toLowerCase().includes(typing.query.toLowerCase()))
    : unlessTyped(tagOptions(typing, people, ctx, place.kind === "group"), text.slice(typing.start, caret));
  const active = Math.min(index, Math.max(0, options.length - 1));

  function finish(v: TagAnswer | null) {
    answer.current?.(v);
    answer.current = null;
    setAsk(null);
  }

  /** The caret moved or the text changed: fetch whatever the list needs. */
  function track(value: string, at: number) {
    if (leaving.current) clearTimeout(leaving.current);
    setCaret(at);
    const now = tagAtCaret(value, at);
    if (now?.kind === "member" || now?.kind === "group") void loadContext(place).then(setCtx);
    if (timer.current) clearTimeout(timer.current);
    if (now?.kind !== "forum" || now.query.length < 3 || now.query === asked.current) return;
    timer.current = setTimeout(() => {
      asked.current = now.query;
      searchForumThreads(now.query).then(
        (o) => { if (asked.current === now.query) setFound(o); },
        () => { asked.current = ""; },
      );
    }, 250);
  }

  function pick(o: TagOption) {
    if (!typing) return;
    if (leaving.current) clearTimeout(leaving.current);
    const next = completeTag(text, typing.start, caret, o.insert);
    const at = typing.start + o.insert.length + 1;
    // Cutting a link or a name short would break it, so a full box keeps its text.
    if (maxLength && next.length > maxLength) { setCaret(-1); return; }
    setText(next);
    setIndex(0);
    setCaret(at);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(at, at);
    });
  }

  /** Returns true when the key belonged to the list, so the box must ignore it. */
  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (options.length === 0) return false;
    const n = options.length;
    if (e.key === "ArrowDown") setIndex((active + 1) % n);
    else if (e.key === "ArrowUp") setIndex((active - 1 + n) % n);
    else if (e.key === "Enter" || e.key === "Tab") pick(options[active]);
    else if (e.key === "Escape") setCaret(-1);
    else return false;
    e.preventDefault();
    return true;
  }

  /**
   * Call right before posting. Resolves at once when there is nothing to say;
   * otherwise it shows the question and waits. Null = the member went back.
   */
  async function confirm(value: string): Promise<TagAnswer | null> {
    finish(null);
    setCaret(-1);
    const go: TagAnswer = { text: value, words: [] };
    const tags = previousText === undefined ? parseTags(value) : addedTags(previousText, value);
    const seen = new Set([...people, ...ctx.people]);
    const chat = place.kind === "lounge" || (place.kind === "group" && place.chat);
    const cap = chat ? MAX_MENTIONS_PER_MESSAGE : MAX_MENTIONS_PER_POST;
    const sure = tags.words.length === 0 && tags.groups.length === 0 && tags.handles.length <= cap && tags.handles.every((h) => seen.has(h));
    if (sure) return go;
    let check: TagCheck;
    try {
      check = await checkTags(place, value, previousText);
    } catch {
      return go; // Never stand between a member and their post because a check failed.
    }
    if (!needsAnswer(check)) return go;
    return new Promise((resolve) => {
      answer.current = resolve;
      setAsk({ check, text: value });
    });
  }

  /** The member's answer. `fix` swaps each mistyped name for the suggested one. */
  function settle(choice: "fix" | "post" | "back") {
    if (!ask || choice === "back") {
      finish(null);
      inputRef.current?.focus();
      return;
    }
    let value = ask.text;
    if (choice === "fix") for (const u of ask.check.unknown) if (u.closest) value = replaceHandle(value, u.name, u.closest);
    if (value !== ask.text) setText(value);
    finish({ text: value, words: ask.check.crowds.map((c) => c.word) });
  }

  return {
    listId, options, active, pick, ask, settle, confirm, onKeyDown,
    /** Close the list, for a box that changes its own text (emoji, bold). */
    dismiss: () => setCaret(-1),
    /** Spread on the textarea, next to its own `value`. */
    input: {
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        setText(e.target.value);
        setIndex(0);
        if (ask) finish(null);
        track(e.target.value, e.target.selectionStart ?? e.target.value.length);
      },
      onKeyUp: (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        // Up and Down belong to the list while it is open.
        const moved = ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key) || (e.key.startsWith("Arrow") && options.length === 0);
        if (moved) track(e.currentTarget.value, e.currentTarget.selectionStart ?? 0);
      },
      onClick: (e: React.MouseEvent<HTMLTextAreaElement>) => track(e.currentTarget.value, e.currentTarget.selectionStart ?? 0),
      // Not at once: closing the list moves the Post button up, out from under
      // the finger that is pressing it.
      onBlur: () => { leaving.current = setTimeout(() => setCaret(-1), 250); },
      "aria-autocomplete": "list" as const,
      "aria-controls": options.length > 0 ? listId : undefined,
      "aria-activedescendant": options.length > 0 ? `${listId}-${active}` : undefined,
    },
  };
}

export type TagBox = ReturnType<typeof useTagBox>;
