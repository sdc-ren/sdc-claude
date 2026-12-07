// test-plan.md check (## Surfaces per platform, write paths), the surfaces finder, the notes lint and the
// ledger reading rows appended after a blank line.
// Run: node --test plugins/tf/tests/test-plan.mjs
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { checkTestPlan, parseTestPlan, platformsOf } from '../modules/e2e/test-plan.mjs'
import { findSurfaces, spellings } from '../modules/knowledge/surfaces.mjs'
import { lintNotes } from '../modules/knowledge/notes.mjs'
import { parseNotes } from '../modules/knowledge/providers/ledger.mjs'

const S = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts')

const PLAN = `# Test plan
## Cases
- C1 [R1] an order in DRAFT → set the discount to 10% → total shows 90 · platform: Web · role: owner · path: create
- C2 [R1] an order with a discount → edit it to 20% → total shows 80 · platform: Web · role: owner · path: edit
- C3 [R2] a paid order → open it on the app → the discount line shows "-10%" · platform: App · role: owner · path: view
- C4 [R3] apply a coupon code · platform: API · path: api
## Coverage
- R1 → M1 → C1, C2
## Surfaces
- S1 order discount · Web · order detail → C1, C2
- S2 order discount · App · order screen → C3
- S3 order discount · Web · invoice PDF → skip: the PDF prints the stored total, not the discount
`

test('a complete plan passes; a rule tested through one write path is a warning', () => {
  const r = checkTestPlan(PLAN, { platforms: ['Web', 'App'] })
  assert.deepEqual(r.errors, [])
  assert.deepEqual(r.warnings.map((w) => w.split(':')[0]), ['R3', 'C4'])
  assert.match(r.warnings[0], /tested through "api" only/)
  const p = parseTestPlan(PLAN)
  assert.deepEqual(p.cases.map((c) => `${c.id}:${c.platform}:${c.path.join('+')}:${c.reqs.join('+')}`), ['C1:Web:create:R1', 'C2:Web:edit:R1', 'C3:App:view:R2', 'C4:API:api:R3'])
  assert.deepEqual(p.surfaces[2], { id: 'S3', data: 'order discount', platform: 'Web', where: 'invoice PDF', cases: [], skip: 'the PDF prints the stored total, not the discount', bad: '' })
  // `single path` answers the warning.
  assert.deepEqual(checkTestPlan(PLAN.replace('## Surfaces', '- R3 single path: coupons only exist in the API\n## Surfaces'), { platforms: ['Web', 'App'] }).warnings.map((w) => w.split(':')[0]), ['C4'])
})

test('data on Web with no App row is an error; so are unknown cases, empty skips and a missing section', () => {
  const noApp = PLAN.replace('- S2 order discount · App · order screen → C3\n', '')
  assert.deepEqual(checkTestPlan(noApp, { platforms: ['Web', 'App'] }).errors, ['"order discount" (S1, S3): no App row — the same data on App: `- S<n> order discount · App · <screen> → C<n> | skip: <why>`'])
  assert.deepEqual(checkTestPlan(noApp, { platforms: ['Web'] }).errors, [], 'a Web-only workspace needs no App row')
  const bad = PLAN.replace('→ C3', '→ C9').replace('→ skip: the PDF prints the stored total, not the discount', '→ skip:').concat('- S4 just a note\n')
  assert.deepEqual(checkTestPlan(bad, { platforms: ['Web', 'App'] }).errors, ['S2: case C9 is not under ## Cases', 'S3: skip needs a reason', '- S4 just a note: not `- S<n> <data> · <platform> · <where> → <case ids> | skip: <why>`'])
  const none = PLAN.replace(/## Surfaces[\s\S]*$/, '')
  assert.match(checkTestPlan(none, { platforms: ['Web'] }).errors[0], /no `## Surfaces`/)
  assert.deepEqual(checkTestPlan(none + '## Surfaces\n- none: a cron log format, no screen shows it\n', { platforms: ['Web', 'App'] }).errors, [])
})

function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'tf-surfaces-'))
  const git = (dir, ...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' })
  const repo = (name, files) => {
    const d = join(root, name)
    for (const [f, t] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), t) }
    git(root, 'init', '-q', d); git(d, 'add', '.'); git(d, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'x')
  }
  repo('api', { 'src/orders/order.model.ts': 'export const discountRate = 0\n', 'src/routes/orders.ts': "router.get('/orders', () => order.discount_rate)\n", 'test/orders.test.ts': 'discountRate\n' })
  repo('web', { 'package.json': '{"dependencies":{"vue":"3"}}', 'src/pages/OrderDetail.vue': '<td>{{ order.discountRate }}</td>\n', 'src/locales/vi.json': '{"order_discount_rate": "Chiết khấu"}\n' })
  repo('app', { 'pubspec.yaml': 'name: app\n', 'lib/screens/order_screen.dart': 'Text(order.discountRate)\n' })
  mkdirSync(join(root, '.tf'))
  writeFileSync(join(root, '.tf', 'config.md'), '## Repos\n| key | path | base branch |\n|---|---|---|\n| api | `api/` | |\n| web | `web/` | |\n| app | `app/` | |\n')
  return root
}

test('surfaces: every spelling of a term per repo and platform, tests left out, ui first', () => {
  assert.deepEqual(spellings('discountRate'), ['discountRate', 'DiscountRate', 'discount_rate', 'discount-rate', 'DISCOUNT_RATE'])
  assert.deepEqual(spellings('KNOCKOUT'), ['KNOCKOUT', 'knockout', 'Knockout'])
  const root = workspace()
  const r = findSurfaces(root, ['discountRate'])
  assert.deepEqual(r.map((x) => `${x.repo}:${x.platform}:${x.files.map((f) => `${f.kind}=${f.file}`).join(',')}`), [
    'api:API:api=src/routes/orders.ts,model=src/orders/order.model.ts',
    'web:Web:ui=src/pages/OrderDetail.vue,i18n=src/locales/vi.json',
    'app:App:ui=lib/screens/order_screen.dart',
  ])
  assert.deepEqual(platformsOf(root), ['Web', 'App'])
  const out = spawnSync(process.execPath, [join(S, 'knowledge.mjs'), 'surfaces', root, '--terms', 'discountRate'], { encoding: 'utf8' })
  assert.equal(out.status, 0, out.stderr)
  assert.match(out.stdout, /## app \(App\) · .* · 1 files\n- ui {4}lib\/screens\/order_screen\.dart:1 {2}Text\(order\.discountRate\)/)

  // The CLI check reads the platforms from the repos when the config names none.
  const dir = join(root, '.pipeline', 'T-1')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'test-plan.md'), PLAN.replace('- S2 order discount · App · order screen → C3\n', ''))
  const c = spawnSync(process.execPath, [join(S, 'test-plan.mjs'), 'check', dir], { encoding: 'utf8' })
  assert.equal(c.status, 1)
  assert.match(c.stdout, /^error: "order discount" \(S1, S3\): no App row/m)
})

test('notes lint: not English, too long, duplicates, findings open for months; quotes and code do not count', () => {
  const findings = `# Findings
| ID | Date | Repo | Severity | Summary | Status | Source |
|---|---|---|---|---|---|---|
| F-1 | 2026-01-02 | api | HIGH | the order total ignores the discount on edit | open | T-1 |

## Later
| F-2 | 2026-11-30 | web | LOW | tổng tiền sai khi sửa đơn | open | T-2 |
| F-3 | 2026-11-30 | web | LOW | the label shows "Chiết khấu" twice on \`Đơn hàng\` | fixed | T-3 |
| F-4 | 2026-11-30 | api | LOW | the order total ignores the discount on edit | open | T-4 |
`
  const p = lintNotes('findings.md', findings, { today: new Date('2026-12-07') })
  assert.deepEqual(p.map((x) => `${x.line}:${x.problem.replace(/\d+ days/, 'N days')}`), ['4:open for N days — close, re-check or drop', '7:not English', '9:duplicate of line 4'])
  assert.equal(lintNotes('review-lessons.md', `- [M4] [api] L-1 ${'x'.repeat(300)}\n`)[0].problem, 'long (317 chars > 280)')
})

test('ledger: rows appended after a blank line or a heading still belong to the last table', () => {
  const t = '| ID | Summary | Status |\n|---|---|---|\n| F-1 | a | open |\n\n### more\n| F-2 | b | open |\n| F-3 | c | fixed |\n'
  assert.deepEqual(parseNotes('findings', t).map((e) => `${e.id}:${e.summary}:${e.status}:${e.line}`), ['F-1:a:open:3', 'F-2:b:open:6', 'F-3:c:fixed:7'])
})
