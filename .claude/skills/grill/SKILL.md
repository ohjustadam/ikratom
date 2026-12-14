---
name: grill
description: Settle open decisions with the owner, one question at a time, checked against what the project docs already say, and write every settled answer into docs/DECISIONS.md so no session asks again. Use when the owner types /grill, says "grill me", or asks to settle a decision, an editorial line, or the decisions backlog. Pass a topic as the argument (e.g. "/grill 7-OH treatment line"); with none, take the top open item of OWNER_TODO §A.
---

# Grill: decide once, write it down

The owner is not a developer and sets product direction. The goal of a round is
fewer open questions, each answer recorded where every future session will find it.

## 1. Pick the topic
- The argument, if given. Otherwise the first open item in `private/OWNER_TODO.md` §A
  (on the owner's machine only; a session without `private/` asks the owner for a topic).
- One topic per round, up to ~6 questions. Stop sooner if it is settled.

## 2. Read only what the topic needs
- `docs/DECISIONS.md`: grep the topic first; an existing entry is the starting point, never re-ask it.
- `CLAUDE.md` product rules, `docs/VALUES.md`, and the draft or feature note the topic is about.
- Do not re-read files already in this conversation.

## 3. Before the first question
In 2-4 plain lines, say what the docs already settle (with file names), what is open, and any
conflict with a product rule, the law, or the evidence.

## 4. Ask one question at a time
- Use AskUserQuestion with ONE question, 2-4 options, your recommendation first with a one-line why.
- Plain words. No jargon, no stacked questions.
- If an answer conflicts with a product rule, a law, or what the evidence shows, say so once with the
  fact, then let the owner decide. Do not pretend to agree. The owner decides product direction;
  you keep your own standards (for example, no medical claims the evidence does not support).

## 5. Write each settled answer right away
Add or update ONE entry in `docs/DECISIONS.md` (one fact, one home: update an existing entry, never
add a duplicate):

    ## <the decision, as a sentence> (YYYY-MM-DD)
    **Decision (owner):** what was decided, in the owner's terms.
    **Why:** the reason given.
    **Applies to:** the pages, files or flows it governs.
    **Not decided:** anything left open (omit if none).

If a decision changes a rule in `CLAUDE.md` or `AGENTS.md`, show the exact edit and make it only on
the owner's yes.

## 6. Close the round
1. Tell the owner what was settled and what is left, in a few lines.
2. Turn each decision that needs work into a ticket in `private/PLAN_OF_ACTION.md` §1 (the trunk
   writes it; a branch session journals it): the files, "done when", and how to verify it.
3. Tick the matching `private/OWNER_TODO.md` item (trunk only).
4. Journal it: `node scripts/session-mesh.mjs say --kind decision "<what was decided>" --as <id>`.
5. Open one docs PR with the `docs/DECISIONS.md` changes, title ending `[skip netlify]`
   (docs never trigger a build).

This file is public: no names, emails or private plans in it or in the entries it writes.
