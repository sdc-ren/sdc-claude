# Knowledge notes — the form agents read best

The hand-kept notes (`<knowledge>/pipeline/`: findings, decisions, env recipes, review lessons) are read before
jobs, sliced by repo and topic (the `ledger` map). Every word in them is paid in every run that reads them, and a
vague or stale line misleads an agent more than a missing one. One writer: the orchestrator.

## Every entry

- **English**, one line, ≤ 280 characters. Quotes of a ticket or a UI text stay verbatim, in quotes.
- **Tagged**: the repo key, then a topic word, in brackets — `[api] [payments]`. A lesson also leads with its
  review category `[M4]`.
- **An id** (`F-12`, `D-7`, `L-3`, `R-21`) that never changes, so a report can say "per L-3".
- **The source**: the task (and PR or comment) it came from.
- **Facts, then the rule** — no story of how it was found, no "we", no hedging.
- **Code anchor** where there is one (`src/orders/total.ts`, `OrderStatus.PAID`): a line whose anchor is gone
  from the code is stale.

## Per file

| file | one entry |
|---|---|
| `findings.md` (table) | `F-12` · date · repo · severity · what is wrong, where (≤ 25 words) · status (`open`, `PR#<n>`, `fixed`, `wontfix`) · source |
| `decisions.md` (table) | `D-7` · the question · the answer · date · source — the answer is what agents act on: make it a sentence they can follow |
| `env-recipes.md` (list) | `- [repo] R-21 <what> — \`<command>\` (verified <date>, <task>)` |
| `review-lessons.md` (list) | `- [M4] [repo] L-3 When <situation> → <do this> — <why, ≤ 12 words> (src: <tasks>)` |

## Keeping them small

- Same fact twice → merge into the older entry, add the source. Two lessons that say the same → one.
- A finding fixed, or open for months with nobody on it → close it, or re-check and re-date it.
- A lesson whose sources name 3 tasks → propose it as a check (hygiene, lint, a UI guard, a regression case):
  a check runs every time, a note only when someone reads it.
- `node <PLUGIN>/scripts/knowledge.mjs notes <root>` lists the entries to fix: not English, too long,
  duplicates, findings open for over 90 days. Fix the ones in the file you touch, in the same edit.
