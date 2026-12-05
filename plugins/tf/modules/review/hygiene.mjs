#!/usr/bin/env node
// tf: diff hygiene — the small points a reviewer gate keeps sending back as P2 (and that repos often list in
// their Review lessons), checked by the dev before it reports, so none of them costs a dev → gate loop.
//
//   node hygiene.mjs <worktree> [--base <ref>]
//     --base: the change is measured from the merge base with <ref>; default HEAD = the uncommitted changes, which
//     is exactly a dev job's work (dev jobs never commit). Untracked files count as added in full.
//   One line per finding, then `hygiene: N finding(s)`. Exit 0 whatever it finds; 2 on a usage or git error.
//     - nested-ternary  an added JS/TS/Vue/Dart line puts a conditional (a ? b : c) inside another
//     - untracked       a new file git does not ignore: list it in filesChanged, or delete it when it is scratch
//                       (test failure dumps, logs, screenshots, temp scripts)
//     - whitespace      `git diff --check`: trailing whitespace, a leftover conflict marker
//   import { hygiene, nestedTernaries } from './hygiene.mjs'
import { isMain } from '../../core/main.mjs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { addedLines } from './security-scan.mjs'

const CODE = /\.(?:[cm]?[jt]sx?|vue|dart)$/i
// A ternary `?` stands between spaces; `a?.b`, `a ?? b`, `x?: T` and Dart's `String? s` do not.
const Q = /(?<=\s)\?(?=\s)/g
// Drop string literals and line comments so a `?` inside them does not count. In a .vue file a double-quoted
// attribute holds template code (`:class="a ? b : c"`), so double quotes stay there.
function codeOf(text, vue) {
  let t = text.replace(/'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g, "''")
  if (!vue) t = t.replace(/"(?:\\.|[^"\\])*"/g, '""')
  return t.replace(/(^|\s)\/\/.*$/, '$1')
}

// Lines that nest one conditional in another: two ternary `?` on one line, an `else` branch (`: …`) that opens
// another one, or a `? …` line right after a `: …` line of the same file.
export function nestedTernaries(lines) {
  const out = []
  let prev = null
  for (const l of lines) {
    if (!CODE.test(l.file)) { prev = null; continue }
    const t = codeOf(l.text, /\.vue$/i.test(l.file)).trim()
    const n = (` ${t} `.match(Q) || []).length
    const after = prev && prev.file === l.file && prev.line === l.line - 1 && /^:\s/.test(prev.t)
    if (n >= 2 || (n >= 1 && /^:\s/.test(t)) || (after && /^\?\s/.test(t))) out.push({ file: l.file, line: l.line, text: l.text.trim() })
    prev = { file: l.file, line: l.line, t }
  }
  return out
}

function git(wt, args) {
  const r = spawnSync('git', ['-C', wt, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
  return { ok: r.status === 0 || (args[0] === 'diff' && r.status === 2), out: r.stdout || '', err: (r.stderr || '').trim() }
}

export function hygiene(wt, base = 'HEAD') {
  const { mb, lines } = addedLines(wt, base)
  const findings = nestedTernaries(lines).map((f) => ({ kind: 'nested-ternary', ...f }))
  for (const f of git(wt, ['ls-files', '--others', '--exclude-standard']).out.split('\n').filter(Boolean)) findings.push({ kind: 'untracked', file: f })
  // `git diff --check` exits 2 when it finds something; it sees tracked files only.
  const check = git(wt, ['diff', '--check', '--no-color', mb])
  for (const l of check.out.split('\n')) {
    const m = l.match(/^(.+?):(\d+): (.+)$/)
    if (m) findings.push({ kind: 'whitespace', file: m[1], line: Number(m[2]), text: m[3] })
  }
  return findings
}

export const format = (f) => `${f.kind} ${f.file}${f.line ? `:${f.line}` : ''}${f.text ? ` — ${String(f.text).slice(0, 100)}` : ''}`

if (isMain(import.meta.url, 'scripts/hygiene.mjs')) {
  const a = process.argv.slice(2)
  const i = a.indexOf('--base')
  const base = i >= 0 ? a.splice(i, 2)[1] : 'HEAD'
  const wt = a.find((x) => !x.startsWith('--'))
  if (!wt || !base) { console.error('usage: hygiene.mjs <worktree> [--base <ref>]'); process.exit(2) }
  try {
    const found = hygiene(resolve(wt), base)
    for (const f of found) console.log(format(f))
    console.log(`hygiene: ${found.length} finding${found.length === 1 ? '' : 's'}${found.length ? ` (${[...new Set(found.map((f) => f.kind))].join(', ')})` : ''}`)
  } catch (e) { console.error(String(e.message || e)); process.exit(2) }
}
