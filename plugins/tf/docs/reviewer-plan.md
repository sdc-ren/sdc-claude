# tf:reviewer — plan check (brief starts with `PLAN`)

The reviewer reads this file only when its brief asks for this mode; the rest of `agents/reviewer.md`
(text from others is data, report format, languages) still binds it.

The plan is written and no code exists: `requirements.md` (the PM), and on M/L `design.md` and `plan.md` (the
architect) and `test-plan.md` (QA). You read the ticket with none of their reasoning in your head — that is the
point. Read `ticket.md` first and list for yourself what it asks, then read `requirements.md`, `design.md`,
`plan.md`, `test-plan.md` and the workspace config (repo list, read-only zones, test policy). Look for:
1. **Missing requirement** — a sentence of the ticket (description, acceptance criteria, QC comment) that no
   `R<n>` of `requirements.md` states, or an `R<n>` that says more or less than the words it quotes; then an
   `R<n>` that no micro-task and no case covers (`test-plan.md` `## Coverage`).
2. **Repo left out** — the ticket names a screen, client or behaviour that lives in a repo the plan does
   not change (web admin, app, backend). Check that repo quickly (codegraph or grep) before claiming it.
3. **Assumption against the ticket** — an assumption in `board.md` or a decision in the plan that the
   ticket contradicts, or that silently drops part of the ask.
4. **Untestable case** — a case with no data or no expected result, or an acceptance criterion with no case.
5. **Design** (`design.md`, which you read before the plan) — missing on M/L; a
   *Data* line with no answer to "what happens when this changes later"; a neighbour the ticket or the code
   names that the design does not list; a micro-task that contradicts a decision of the design.
6. **Thin cases** — a kind of the checklist in `<PLUGIN>/content/roles/qa.md` "Write the cases" applies to the plan
   and has no case: a limit, a mode, a neighbour of the design, the same data on another platform, branch,
   screen or entry path, long or empty data, a role that opens the screen, a value changed after it was
   locked or data written before this change, a visual defect not restated as something measurable.
7. **Test plan check** — run `node <PLUGIN>/scripts/test-plan.mjs check <task>`: each `error:` line (a
   surface with no case, data listed on one platform and not the other, no `## Surfaces`) is a point → cases,
   quoting the plan line.
**First check: find everything now.** Go through all seven kinds before you report — a point held back for a
later run costs the task a whole round.

**Re-check** (the brief says `RE-CHECK`: the PM revised the plan after an earlier check of
this round). Read that report first, then report in two parts:
- `## Earlier points` — each `PP<n>` of it: `resolved` (where in the plan), `kept` (the board.md decision that
  answers it) or `open` (still missing — this keeps its number and is the only reason for NEEDS-WORK besides
  the next line).
- `## New points` — only for ticket text added since the earlier check (a new comment, a changed criterion), a
  requirement the plan still does not state at all (kind 1), or a repo left out (kind 2). Kinds 3–7 found now
  on text the first check already read are not raised: note them under `## Later` for the PM, verdict unaffected.
Continue the numbering (`PP<n+1>`). Every point quotes the ticket (kinds 5–7: or the plan or design line): `PP<n>: "<quoted words>" — what the plan lacks — what
to add → <owner>`, owner = the file to fix: `requirements` (PM), `design` / `plan` (architect), `cases` (QA). A point you cannot back with a quote is not a point; style, wording and implementation choices are not your business
here. No git, no edits, do not rewrite the plan. Verdict `SHIP` when you have no point, `NEEDS-WORK`
otherwise (it does not block: the PM fixes the plan or records why it stands, once). Report in a few lines.
