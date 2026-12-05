// resources.mjs: one holder per id across the workspace, and the status table.
// Run: node --test plugins/tf/tests/resources.mjs
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const R = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'resources.mjs')
const cli = (...a) => spawnSync(process.execPath, [R, ...a], { encoding: 'utf8', env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), 'tf-home-')) } })
const ws = () => mkdtempSync(join(tmpdir(), 'tf-res-'))
const cache = (root, slug, id) => cli('add', root, slug, '--kind', 'cache', '--id', id, '--release', `redis-cli -n ${id} FLUSHDB`)

test('an id another task holds is refused, with who holds it', () => {
  const root = ws()
  assert.equal(cache(root, 'T-1', '2').status, 0)
  const r = cache(root, 'T-2', '2')
  assert.equal(r.status, 3)
  assert.match(r.stderr, /cache 2 is held by task T-1/)
  assert.equal(cache(root, 'T-2', '3').status, 0)
  assert.equal(cache(root, 'T-1', '2').status, 0, 'the holder may register it again')
})

test('server names are per task: two tasks may both run "be"', () => {
  const root = ws()
  for (const t of ['T-1', 'T-2']) assert.equal(cli('add', root, t, '--kind', 'server', '--id', 'be').status, 0)
})

test('a lock left by a crashed claimer does not block for ever', () => {
  const root = ws()
  const lock = join(root, '.pipeline', '.resources.lock')
  mkdirSync(lock, { recursive: true })
  const old = new Date(Date.now() - 60_000)
  utimesSync(lock, old, old)
  assert.equal(cache(root, 'T-1', '4').status, 0)
  assert.equal(existsSync(lock), false)
})

test('table: one row per task, totals, and a warning for an id held twice', () => {
  const root = ws()
  cache(root, 'T-1', '2')
  // A duplicate written before this check existed.
  mkdirSync(join(root, '.pipeline', 'T-2'), { recursive: true })
  writeFileSync(join(root, '.pipeline', 'T-2', 'resources.json'), JSON.stringify({ slug: 'T-2', prs: [], entries: [{ kind: 'cache', id: '2', release: 'x', when: 'pr-merged' }] }))
  const out = cli('list', '--table', root).stdout
  assert.match(out, /^\| Task \| PRs \| Holds \| Disk \| \/tf:clean frees it \|/)
  assert.match(out, /\| T-1 \| - \| cache 2 \| - \| no — no PR \|/)
  assert.match(out, /2 tasks · 0 freed by \/tf:clean now/)
  assert.match(out, /⚠ cache 2 is held by T-1 and T-2 at the same time/)
  assert.doesNotMatch(out, /redis-cli/, 'no commands in the table')
})

test('an archived task keeps its text and drops evidence, logs, scratch and attachments', async () => {
  const { slimArchived } = await import('../scripts/resources.mjs')
  const d = mkdtempSync(join(tmpdir(), 'tf-slim-'))
  for (const f of ['HANDOFF.md', 'plan.md', 'history/r1/plan.md', 'evd/C1-after.webp', 'logs/be.log', 'tmp/jira.json', 'attachments/spec.pdf', 'r2/shot.png', 'r2/notes.md'])
    { mkdirSync(join(d, dirname(f)), { recursive: true }); writeFileSync(join(d, f), 'x'.repeat(100)) }
  assert.ok(slimArchived(d) >= 500)
  for (const f of ['HANDOFF.md', 'plan.md', 'history/r1/plan.md', 'r2/notes.md']) assert.ok(existsSync(join(d, f)), f)
  for (const f of ['evd', 'logs', 'tmp', 'attachments', 'r2/shot.png']) assert.ok(!existsSync(join(d, f)), f)
})

test('due: silent for a small workspace, one line when worktrees pile up and /tf:clean never ran', () => {
  const root = ws()
  assert.equal(cli('due', root).stdout, '')
  for (const t of ['A-1', 'A-2', 'A-3']) mkdirSync(join(root, '.worktrees', t), { recursive: true })
  mkdirSync(join(root, '.worktrees', '_pool'), { recursive: true })
  assert.match(cli('due', root).stdout, /^Cleanup due: no \/tf:clean yet — 3 task worktree folders, archive 0\.0 GB\./)
})

// reclaim judges PRs through gh; the test runs it in a child with HOME in a temp folder and PR states faked.
function reclaimIn(root, kind, forSlug, states) {
  const mod = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'resources.mjs')
  const src = `const { reclaim } = await import(${JSON.stringify(pathToFileURL(mod).href)}); const s = ${JSON.stringify(states)}; ` +
    `console.log(JSON.stringify(reclaim(${JSON.stringify(root)}, ${JSON.stringify(kind)}, ${JSON.stringify(forSlug)}, { state: (u) => s[u] || 'UNKNOWN' })))`
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8', env: { ...process.env, HOME: mkdtempSync(join(tmpdir(), 'tf-home-')) } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}

test('reclaim: a full pool frees one id of a task whose PRs are all merged, oldest first, and nothing else', () => {
  const root = ws()
  mkdirSync(join(root, '.claude'), { recursive: true })
  writeFileSync(join(root, '.claude', 'task-flow.md'), '# config\n\n## Provisioning\n| kind | allocate | `--release` | `--stop` |\n|---|---|---|---|\n| cache | pick | `node -e 1 <n>` | — |\n')
  const hold = (slug, id, pr) => {
    assert.equal(cli('add', root, slug, '--kind', 'cache', '--id', id, '--release', `node -e 1 ${id}`).status, 0)
    assert.equal(cli('add', root, slug, '--kind', 'db', '--id', `db_${slug}`, '--release', 'x').status, 0)
    cli('prs', root, slug, pr)
  }
  hold('T-open', '1', 'o/r#1')
  hold('T-old', '2', 'o/r#2')
  hold('T-new', '3', 'o/r#3')
  const states = { 'o/r#1': 'OPEN', 'o/r#2': 'MERGED', 'o/r#3': 'CLOSED' }
  assert.deepEqual(reclaimIn(root, 'cache', 'T-me', states), { id: '2', from: 'T-old' })
  const left = (slug) => JSON.parse(readFileSync(join(root, '.pipeline', slug, 'resources.json'), 'utf8')).entries.map((e) => `${e.kind} ${e.id}`)
  assert.deepEqual(left('T-old'), ['db db_T-old'], 'only that cache entry is released; the task keeps the rest')
  assert.deepEqual(reclaimIn(root, 'cache', 'T-me', states), { id: '3', from: 'T-new' })
  const none = reclaimIn(root, 'cache', 'T-me', states)
  assert.equal(none.id, undefined)
  assert.match(none.why, /T-open: 1 PR open/, 'a task with an open PR keeps its id')
  assert.match(reclaimIn(root, 'worktree', 'T-me', states).why, /not reclaimed/)
})

test('an APK of the shared cache: two tasks may hold it, and freeing drops the entry without deleting the file', () => {
  const root = ws()
  const apk = join(root, 'cache', 'dev-profile-abc.apk')
  mkdirSync(dirname(apk), { recursive: true })
  writeFileSync(apk, 'x')
  for (const t of ['T-1', 'T-2']) assert.equal(cli('add', root, t, '--kind', 'apk', '--id', apk, '--release', `rm -f ${apk}`, '--when', 'run-end').status, 0)
  assert.equal(cli('end-run', root, 'T-1').status, 0, 'nothing is kept with an error')
  assert.ok(existsSync(apk), 'the cached APK stays for other tasks')
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.pipeline', 'T-1', 'resources.json'), 'utf8')).entries, [], 'the entry is gone, so later runs do not retry it')
})
