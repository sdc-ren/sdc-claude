// UI guards: raw codes and text that does not fit, found on every flow screenshot (modules/e2e/ui-guards.mjs).
// Run: node --test plugins/tf/tests/ui-guards.mjs   (the page scan needs a Playwright: set TF_PLAYWRIGHT)
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { addFindings, guardPolicy, rawTokens, scanAndroid, scanWeb } from '../modules/e2e/ui-guards.mjs'
import { uiGuardsOf } from '../modules/e2e/cases.mjs'

const S = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts')

test('rawTokens: snake codes and dotted keys anywhere; long all-caps words only in a non-English UI', () => {
  assert.deepEqual(rawTokens('Trạng thái: STATUS_PENDING'), ['STATUS_PENDING'])
  assert.deepEqual(rawTokens('Lỗi: errors.tournament.notFound'), ['errors.tournament.notFound'])
  assert.deepEqual(rawTokens('validation.min_length'), ['validation.min_length'])
  assert.deepEqual(rawTokens('Vòng KNOCKOUT', { lang: 'vi' }), ['KNOCKOUT'])
  assert.deepEqual(rawTokens('Vòng KNOCKOUT', { lang: 'en' }), [])
  // Real text: short acronyms, URLs, file names, e-mails, versions, words with diacritics in capitals.
  for (const ok of ['Tải PDF', 'Gói VIP', 'www.example.com', 'report.pdf', 'a.b@acme.io', 'v1.2.3', 'https://acme.io/a_b', 'bản vX.Y', 'BẢNG XẾP HẠNG', 'Node.js', 'see /api/v1/user_list'])
    assert.deepEqual(rawTokens(ok, { lang: 'vi' }), [], ok)
  assert.deepEqual(rawTokens('QR_CODE và STATUS_DONE', { allow: ['QR_CODE'] }), ['STATUS_DONE'])
})

test('guardPolicy: warn by default; fail and off from the env; allow list and language', () => {
  assert.deepEqual(guardPolicy({}), { mode: 'warn', allow: [], lang: 'en' })
  assert.equal(guardPolicy({ UI_GUARDS: 'FAIL' }).mode, 'fail')
  assert.equal(guardPolicy({ UI_GUARDS: 'nonsense' }).mode, 'warn')
  assert.deepEqual(guardPolicy({ UI_GUARD_ALLOW: 'VND, QR_CODE', UI_LANG: 'vi' }), { mode: 'warn', allow: ['VND', 'QR_CODE'], lang: 'vi' })
})

test('scanAndroid: raw codes in text and content-desc, an ellipsis at the end; off scans nothing', () => {
  const nodes = [
    { text: 'Hạng: SONNEBORN_BERGER', desc: '', bounds: [0, 0, 100, 20] },
    { text: '', desc: 'errors.match_locked', bounds: [0, 20, 100, 40] },
    { text: 'Nguyễn Văn…', desc: '', bounds: [0, 40, 50, 60] },
    { text: 'Bình thường', desc: '', bounds: [0, 60, 100, 80] },
  ]
  const p = { mode: 'warn', allow: [], lang: 'vi' }
  const f = scanAndroid(nodes, p)
  assert.deepEqual(f.map((x) => x.kind + ':' + (x.token || x.text)), ['raw-code:SONNEBORN_BERGER', 'raw-code:errors.match_locked', 'truncated:Nguyễn Văn…'])
  assert.deepEqual(f[0].box, [0, 0, 100, 20])
  assert.deepEqual(scanAndroid(nodes, { ...p, mode: 'off' }), [])
})

test('addFindings: one entry per kind and text across shots, with the shot it was first seen on', () => {
  const list = []
  addFindings(list, [{ kind: 'raw-code', token: 'A_B', text: 'x A_B' }], 's1.png')
  addFindings(list, [{ kind: 'raw-code', token: 'A_B', text: 'x A_B' }, { kind: 'truncated', text: 'long…' }], 's2.png')
  assert.deepEqual(list.map((g) => `${g.kind}@${g.shot}`), ['raw-code@s1.png', 'truncated@s2.png'])
})

test('the config ## Flows sets the policy flow-run gives every flow', () => {
  const root = mkdtempSync(join(tmpdir(), 'tf-guards-'))
  mkdirSync(join(root, '.tf'), { recursive: true })
  writeFileSync(join(root, '.tf', 'config.md'), '## Language\n- Writing language: vi\n\n## Flows\n- UI guards: fail (raw codes break a case)\n- UI guard allow: `VND`, QR_CODE\n')
  assert.deepEqual(uiGuardsOf(root), { UI_GUARDS: 'fail', UI_GUARD_ALLOW: 'VND,QR_CODE', UI_LANG: 'vi' })
  writeFileSync(join(root, '.tf', 'config.md'), '## Flows\n- UI language: en\n')
  assert.deepEqual(uiGuardsOf(root), { UI_LANG: 'en' })

  // flow-run passes it to the flow, and keeps the verdict's guards in the result.
  const dir = join(root, '.pipeline', 'T-1')
  mkdirSync(join(dir, 'flows'), { recursive: true })
  writeFileSync(join(root, '.tf', 'config.md'), '## Flows\n- UI guards: off\n- UI language: vi\n')
  writeFileSync(join(dir, 'flows', 'C1.mjs'), `import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
writeFileSync(join(process.env.EVD_DIR, 'C1.verdict.json'), JSON.stringify({ case: 'C1', status: 'PASS', platform: 'web', runId: process.env.RUN_ID, shots: [], marks: [], error: '',
  guards: [{ kind: 'raw-code', token: process.env.UI_GUARDS + '_' + process.env.UI_LANG, text: 'x', shot: 'C1-a.png' }] }))
`)
  const r = spawnSync(process.execPath, [join(S, 'flow-run.mjs'), dir, '--commit', 'abc'], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stdout + r.stderr)
  const out = JSON.parse(r.stdout)
  assert.deepEqual(out.results[0].guards, ['raw code "off_vi" in "x" · C1-a.png'])
  assert.equal(JSON.parse(readFileSync(join(dir, 'flows.json'), 'utf8')).cases.C1.guards[0].token, 'off_vi')
})

// ── The page scan, in a real browser ─────────────────────────────────────────
async function playwright() {
  const c = process.env.TF_PLAYWRIGHT
  if (!c || !existsSync(c)) return null
  for (const name of ['@playwright/test', 'playwright']) {
    try { const pw = createRequire(resolve(c))(name); const b = await pw.chromium.launch(); return { pw, b } } catch {}
  }
  return null
}
const PW = await playwright()

test('scanWeb finds raw codes, ellipsis and one-word-per-line text; skips code, ignored and allowed parts', { skip: !PW && 'no Playwright that starts a browser (set TF_PLAYWRIGHT)' }, async () => {
  const page = await PW.b.newPage({ viewport: { width: 800, height: 600 } })
  await page.setContent(`<html><body style="font: 16px sans-serif">
    <h1 style="text-transform: uppercase">Bảng xếp hạng</h1>
    <p>Tiêu chí: SONNEBORN_BERGER</p>
    <p>Lỗi: <span>errors.tournament.notFound</span></p>
    <p>Vòng KNOCKOUT</p>
    <p>QR_CODE là mã hợp lệ</p>
    <div style="width: 120px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">Nguyễn Văn Một Tên Rất Dài Không Vừa</div>
    <div style="width: 30px">Trần Thị Ba</div>
    <code>STATUS_CODE_SAMPLE</code>
    <p data-tf-guard-ignore>INTERNAL_ID_SHOWN</p>
    <p style="display:none">HIDDEN_CODE</p>
  </body></html>`)
  const f = await scanWeb(page, { mode: 'warn', allow: ['QR_CODE'], lang: 'vi' })
  const got = f.map((x) => `${x.kind}:${x.token || x.text}`)
  assert.ok(got.includes('raw-code:SONNEBORN_BERGER'), got.join('\n'))
  assert.ok(got.includes('raw-code:errors.tournament.notFound'), got.join('\n'))
  assert.ok(got.includes('raw-code:KNOCKOUT'), got.join('\n'))
  assert.ok(got.some((g) => g.startsWith('truncated:Nguyễn Văn Một')), got.join('\n'))
  assert.ok(got.includes('one-word-per-line:Trần Thị Ba'), got.join('\n'))
  for (const no of ['QR_CODE', 'STATUS_CODE_SAMPLE', 'INTERNAL_ID_SHOWN', 'HIDDEN_CODE', 'BẢNG']) assert.ok(!got.some((g) => g.includes(no)), `${no} reported:\n${got.join('\n')}`)
  assert.deepEqual(await scanWeb(page, { mode: 'off', allow: [], lang: 'vi' }), [])
  await PW.b.close()
})

test('webFlow: a shot records guards; on fail a PASS becomes FAIL; allowGuard and { guards: false } quiet it', { skip: !process.env.TF_PLAYWRIGHT && 'set TF_PLAYWRIGHT' }, () => {
  const root = mkdtempSync(join(tmpdir(), 'tf-guards-flow-'))
  const dir = join(root, '.pipeline', 'T-1')
  mkdirSync(join(dir, 'flows'), { recursive: true })
  mkdirSync(join(root, '.tf'), { recursive: true })
  writeFileSync(join(root, '.tf', 'config.md'), `## Flows\n- UI guards: fail\n- UI language: vi\n- Playwright package: \`${process.env.TF_PLAYWRIGHT}\`\n`)
  const flow = (id, body) => writeFileSync(join(dir, 'flows', `${id}.mjs`), `const { webFlow } = await import(process.env.FLOW_KIT)
await webFlow('${id}', async ({ page, shot, allowGuard }) => {
  await page.setContent('<p>Trạng thái: STATUS_PENDING</p>')
  ${body}
})
`)
  flow('G1', "await shot('a')")
  flow('G2', "allowGuard('STATUS_PENDING'); await shot('a')")
  flow('G3', "await shot('a', { guards: false })")
  const r = spawnSync(process.execPath, [join(S, 'flow-run.mjs'), dir, '--commit', 'abc'], { encoding: 'utf8', timeout: 120_000 })
  const out = JSON.parse(r.stdout)
  const by = Object.fromEntries(out.results.map((x) => [x.case, x]))
  assert.equal(by.G1.status, 'FAIL', r.stdout)
  assert.match(by.G1.error, /UI guard: raw code "STATUS_PENDING"/)
  assert.equal(by.G2.status, 'PASS', r.stdout)
  assert.equal(by.G3.status, 'PASS', r.stdout)
})
