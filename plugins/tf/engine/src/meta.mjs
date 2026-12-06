// tf engine — the workflow's name and phases, as a pure literal: a host that lists scripts by name reads it
// without running anything. task.mjs `engine` rewrites `name` per task.
export const meta = {
  name: 'task-flow',
  description: 'PM-led task pipeline: PM plans and dispatches dev/tester/reviewer jobs until the task closes',
  whenToUse: 'Internal engine of /tf:build, /tf:qc, /tf:address-review, /tf:review, /tf:e2e — launched by those skills with args; do not run it directly.',
  phases: [
    { title: 'Coordinate', detail: 'tf:pm reads the task, writes the requirements, dispatches, reviews reports, closes' },
    { title: 'Plan', detail: 'M/L tasks: tf:architect (design, plan) and tf:qa (test cases), then tf:reviewer checks the plan once' },
    { title: 'Jobs', detail: 'setup / dev (lead + members) / tester / reviewer jobs from the PM dispatch, parallel per group' },
  ],
}

