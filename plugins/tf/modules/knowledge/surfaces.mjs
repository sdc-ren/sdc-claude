// tf knowledge `surfaces` — every place in the workspace's code that names a piece of data, per repo and
// platform, so the test plan's `## Surfaces` (test-plan.mjs) starts from the code instead of from memory.
// A rule or a label fixed on one screen while its sibling on the other platform still shows the old one is the
// bug QC finds most; this lists the siblings.
//
//   node knowledge.mjs surfaces <root> --terms tieBreakOrder,KNOCKOUT [--max 30]
//
// Each term is searched in its spellings (camelCase, snake_case, kebab-case, UPPER_SNAKE, PascalCase) on each
// config repo's base branch (origin/<base>, else the working tree). Tests are left out. A hit is labelled by
// what the file is: ui (screens, components, widgets), i18n (locale files), api (routes, controllers), model,
// other. Output is one line per file, for agents.

import { resolve } from 'node:path'
import { readConfig, repoRows } from '../../core/config.mjs'
import { repoPlatform } from '../e2e/test-plan.mjs'
import { baseOf, openRepo } from './source.mjs'

const TEST = /(^|\/)(test|tests|__tests__|spec|specs|e2e|cypress|integration_test|fixtures?)\/|\.(test|spec|e2e)\.[a-z]+$|_test\.dart$/i
const KIND = [
  ['i18n', /(^|\/)(locales?|i18n|l10n|lang|langs|translations?)\/|\.arb$|(^|\/)(vi|en)(-[A-Z]{2})?\.json$/i],
  ['api', /(^|\/)(routes?|controllers?|handlers?|api|resolvers?)\/|\.(controller|route|routes|handler|resolver)\.[jt]s$/i],
  ['model', /(^|\/)(models?|entities|schemas?|migrations?|prisma|dto|dtos)\/|\.(model|entity|schema|dto)\.[jt]s$|schema\.prisma$/i],
  ['ui', /\.(vue|svelte|tsx|jsx|html)$|(^|\/)(pages|screens|views|components|widgets|layouts|ui)\/.*\.(ts|js|dart)$|_(screen|page|view|widget)\.dart$/i],
]
const kindOf = (f) => (KIND.find(([, re]) => re.test(f)) || ['other'])[0]

/** The spellings of one term: tieBreakOrder → tie_break_order, tie-break-order, TIE_BREAK_ORDER, TieBreakOrder. */
export function spellings(term) {
  const words = String(term).trim().replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_\-.]+/).filter(Boolean).map((w) => w.toLowerCase())
  if (!words.length) return []
  if (words.length === 1) return [...new Set([term.trim(), words[0], words[0].toUpperCase(), words[0][0].toUpperCase() + words[0].slice(1)])]
  const cap = (w) => w[0].toUpperCase() + w.slice(1)
  return [...new Set([term.trim(), words[0] + words.slice(1).map(cap).join(''), words.map(cap).join(''), words.join('_'), words.join('-'), words.join('_').toUpperCase()])]
}

/** [{ repo, platform, files: [{ file, kind, line, hits, text }] }] for the terms, over every config repo. */
export function findSurfaces(rootIn, terms, { max = 30 } = {}) {
  const root = resolve(rootIn)
  const words = [...new Set(terms.flatMap(spellings))].filter((w) => w.length >= 3)
  const out = []
  for (const r of repoRows(readConfig(root))) {
    const dir = resolve(root, r.path)
    let reader
    try { reader = openRepo(dir, baseOf(dir, r.base)) } catch { continue }
    const hits = reader.grepWords(words, (f) => !TEST.test(f))
    const byFile = new Map()
    for (const h of hits) {
      if (!byFile.has(h.file)) byFile.set(h.file, { file: h.file, kind: kindOf(h.file), line: h.line, hits: 0, text: h.text.trim().slice(0, 100) })
      byFile.get(h.file).hits++
    }
    const order = { ui: 0, i18n: 1, api: 2, model: 3, other: 4 }
    const files = [...byFile.values()].sort((a, b) => order[a.kind] - order[b.kind] || b.hits - a.hits || a.file.localeCompare(b.file))
    out.push({ repo: r.key, platform: repoPlatform(dir) || (files.some((f) => f.kind === 'api' || f.kind === 'model') ? 'API' : ''), ref: reader.ref, total: files.length, files: files.slice(0, max) })
  }
  return out
}

export function surfacesCli(root, termsArg, max) {
  const terms = String(termsArg || '').split(',').map((t) => t.trim()).filter(Boolean)
  if (!terms.length) { console.error('knowledge surfaces: --terms a,b is required (field names, enum values, i18n keys, labels)'); return 2 }
  const res = findSurfaces(root, terms, { max: Number(max) || 30 })
  const lines = [`# surfaces of ${terms.join(', ')} — searched as ${[...new Set(terms.flatMap(spellings))].join(', ')}`,
    'Every ui/i18n line on a platform is a surface for test-plan.md ## Surfaces (a case, or skip: why). Verify in the code.']
  for (const r of res) {
    lines.push('', `## ${r.repo}${r.platform ? ` (${r.platform})` : ''} · ${r.ref} · ${r.total} files${r.total > r.files.length ? ` (first ${r.files.length})` : ''}`)
    if (!r.files.length) lines.push('- (no hits)')
    for (const f of r.files) lines.push(`- ${f.kind.padEnd(5)} ${f.file}:${f.line}${f.hits > 1 ? ` ×${f.hits}` : ''}  ${f.text}`)
  }
  console.log(lines.join('\n'))
  return 0
}

