// hygiene.mjs: the points a gate keeps sending back, caught before the dev reports.
// Run: node --test plugins/tf/tests/hygiene.mjs
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nestedTernaries } from '../scripts/hygiene.mjs'

const H = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'hygiene.mjs')
const L = (file, text, line = 1) => ({ file, line, text })

test('nested ternaries are found on one line and across lines; optional chaining and nullable types are not', () => {
  const hit = (file, ...texts) => nestedTernaries(texts.map((t, i) => L(file, t, i + 1))).map((f) => f.line)
  assert.deepEqual(hit('a.ts', 'const x = a ? 1 : b ? 2 : 3'), [1])
  assert.deepEqual(hit('a.ts', 'const x = a', '  ? 1', '  : b ? 2 : 3'), [3])
  assert.deepEqual(hit('a.ts', 'const x = a', '  ? 1', '  : b', '    ? 2', '    : 3'), [4])
  assert.deepEqual(hit('a.ts', 'const x = a?.b ?? c', 'function f(x?: number) {}', 'const y = a ? b : c'), [])
  assert.deepEqual(hit('w.dart', 'String? name; int? n = a ? 1 : 2;'), [])
  assert.deepEqual(hit('a.ts', "const s = 'is it ? yes : no ? maybe'", '// a ? b : c ? d'), [], 'strings and comments do not count')
  assert.deepEqual(hit('p.vue', '<div :class="a ? \'x\' : b ? \'y\' : \'z\'">'), [1], 'a Vue attribute is code')
  assert.deepEqual(hit('README.md', 'a ? b : c ? d : e'), [], 'only code files')
})

test('the CLI reports nested ternaries, untracked files and whitespace errors in the uncommitted change', () => {
  const wt = mkdtempSync(join(tmpdir(), 'tf-hyg-'))
  const g = (...a) => spawnSync('git', ['-C', wt, ...a], { encoding: 'utf8' })
  g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 't')
  mkdirSync(join(wt, 'src'))
  writeFileSync(join(wt, 'src', 'a.ts'), 'export const old = a ? b : c ? d : e\n')
  g('add', '.'); g('commit', '-qm', 'base')
  writeFileSync(join(wt, 'src', 'a.ts'), 'export const old = a ? b : c ? d : e\nexport const y = p ? 1 : q ? 2 : 3 \n')
  mkdirSync(join(wt, 'test', 'failures'), { recursive: true })
  writeFileSync(join(wt, 'test', 'failures', 'diff.png'), 'x')
  const r = spawnSync(process.execPath, [H, wt], { encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /^nested-ternary src\/a\.ts:2 — /m, 'the added line only, not the one already on the base')
  assert.doesNotMatch(r.stdout, /src\/a\.ts:1 /)
  assert.match(r.stdout, /^untracked test\/failures\/diff\.png$/m)
  assert.match(r.stdout, /^whitespace src\/a\.ts:2 — trailing whitespace/m)
  assert.match(r.stdout, /^hygiene: 3 findings \(nested-ternary, untracked, whitespace\)$/m)
  assert.equal(spawnSync(process.execPath, [H], { encoding: 'utf8' }).status, 2)
})
