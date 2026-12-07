// tf knowledge `notes` — checks the hand-kept notes (<knowledge>/pipeline/*.md) against the form agents read best
// (guidelines/knowledge-notes.md): English, one short line per entry, tagged, no duplicates, no finding left open
// for months. Agents read these notes before every job, so every extra word is paid in every run.
//
//   node knowledge.mjs notes <root> [--max 40] [--strict]
//   → counts per file, then one line per entry to fix: `<file>:<line> <problem> · <start of the entry>`.
//   Exit 0, or 1 with --strict when an entry needs fixing. Writes nothing: the orchestrator rewrites the lines.

import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { knowledgeOf, readConfig } from '../../core/config.mjs'
import { parseNotes } from './providers/ledger.mjs'

// Vietnamese (and most other accented Latin) letters outside quotes and code: the line is not English.
const ACCENTED = /[À-ỹĐđ]/
const unquoted = (s) => String(s).replace(/`[^`]*`/g, '').replace(/"[^"]*"/g, '').replace(/“[^”]*”/g, '')
const CLOSED = /\b(fixed|done|closed|resolved|merged|accepted|wontfix|won't fix|obsolete|superseded)\b/i
const MAX_LINE = 280
const STALE_DAYS = 90

/** The notes folder of a workspace: the config's Ledger line, else <entry dir>/pipeline, else knowledge/pipeline. */
export function notesDir(root) {
  const k = knowledgeOf(readConfig(root))
  const ledger = String(k.ledger || '').match(/[\w./-]+\/pipeline\/?/)
  if (ledger) return resolve(root, ledger[0])
  const entry = String(k.entry || 'knowledge/README.md').replace(/[^/]+$/, '')
  return resolve(root, entry || 'knowledge/', 'pipeline')
}

/** Problems of one note file: [{ line, problem, text }]. */
export function lintNotes(name, text, { today = new Date() } = {}) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  const out = []
  const seen = new Map()
  for (const e of parseNotes(name.replace(/\.md$/, ''), text)) {
    const raw = lines[e.line - 1] || ''
    const short = raw.replace(/\s+/g, ' ').trim().slice(0, 90)
    if (ACCENTED.test(unquoted(raw))) out.push({ line: e.line, problem: 'not English', text: short })
    if (raw.length > MAX_LINE) out.push({ line: e.line, problem: `long (${raw.length} chars > ${MAX_LINE})`, text: short })
    const key = String(e.summary || '').toLowerCase().replace(/[^a-z0-9à-ỹ]+/g, ' ').trim().slice(0, 70)
    if (key.length > 20) {
      if (seen.has(key)) out.push({ line: e.line, problem: `duplicate of line ${seen.get(key)}`, text: short })
      else seen.set(key, e.line)
    }
    if (e.kind === 'finding' && e.status && !CLOSED.test(e.status)) {
      const d = Date.parse(String(e.date || '').slice(0, 10))
      if (d && (today - d) / 86_400_000 > STALE_DAYS) out.push({ line: e.line, problem: `open for ${Math.floor((today - d) / 86_400_000)} days — close, re-check or drop`, text: short })
    }
  }
  return out
}

export function notesCli(rootIn, { max = 40, strict = false } = {}) {
  const root = resolve(rootIn)
  const dir = notesDir(root)
  let files = []
  try { files = readdirSync(dir).filter((f) => f.endsWith('.md') && !/archive/i.test(f)).sort() } catch {}
  if (!files.length) { console.log(`notes: no note files in ${dir}`); return 0 }
  const all = []
  const lines = [`# notes in ${dir} — form: guidelines/knowledge-notes.md`]
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8')
    const entries = parseNotes(f.replace(/\.md$/, ''), text).length
    const probs = lintNotes(f, text)
    const by = probs.reduce((m, p) => { const k = p.problem.replace(/\s*\(.*|\s+of line.*|\s+for \d+.*/, ''); m[k] = (m[k] || 0) + 1; return m }, {})
    lines.push(`- ${f}: ${entries} entries, ${Math.round(Buffer.byteLength(text) / 1024)} KB${probs.length ? ` · ${Object.entries(by).map(([k, n]) => `${n} ${k}`).join(', ')}` : ' · ok'}`)
    all.push(...probs.map((p) => ({ ...p, file: f })))
  }
  if (all.length) {
    lines.push('', `## to fix (${all.length}${all.length > max ? `, first ${max}` : ''})`)
    for (const p of all.slice(0, max)) lines.push(`- ${p.file}:${p.line} ${p.problem} · ${p.text}`)
  }
  console.log(lines.join('\n'))
  return strict && all.length ? 1 : 0
}
