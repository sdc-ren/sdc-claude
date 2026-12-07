#!/usr/bin/env node
// task-flow test plan check — the parts of <task>/test-plan.md a script can hold to account, so the bugs QC keeps
// finding a round later are caught before any code is written:
//   - `## Surfaces`: every place the changed data is shown or entered, per platform, each pointing at a case or
//     saying why it needs none. A data item listed on Web and not on App (or the reverse) is an error: a fix
//     that lands on one surface and not its sibling is the most common QC bug.
//   - write paths: a rule tested through one path only (create, not edit or the API) is a warning — a rule the
//     UI enforces and the API does not is a silent accept.
//
//   node test-plan.mjs check <taskDir> [--platforms Web,App]
//   → `ok: …` or `error: …` / `warn: …` lines; exit 1 when there is an error.
//
// test-plan.md lines it reads (qa.md "Write the cases"):
//   ## Cases      - C1 [R1] <data> → <action> → <expected> · platform: Web · role: owner · path: edit
//   ## Coverage   - R1 → M1 → C1, C2          - R2 single path: <why one path is enough>
//   ## Surfaces   - S1 <data or rule> · <platform> · <screen or path> → C1, C3
//                 - S2 <data or rule> · App · <screen> → skip: <why it cannot differ>
//                 - none: <why — the change shows or takes no data a user sees>
// The workspace's UI platforms: `--platforms`, else the config `## Flows` `- Platforms: Web, App`, else found
// from the repos (a pubspec.yaml / android / ios folder → App, a web framework in package.json → Web).

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readConfig, repoRows } from '../../core/config.mjs'
import { isMain } from '../../core/main.mjs'
import { rootOfTask } from '../../core/platform.mjs'

const PLATFORM = { web: 'Web', app: 'App', mobile: 'App', android: 'App', ios: 'App', api: 'API', be: 'API', backend: 'API' }
export const UI = ['Web', 'App']
export const WRITE_PATHS = ['create', 'edit', 'import', 'api', 'copy', 'job']
const platformOf = (s) => PLATFORM[String(s || '').trim().toLowerCase()] || String(s || '').trim()
const norm = (s) => String(s || '').toLowerCase().replace(/[`*_"']/g, '').replace(/\s+/g, ' ').trim()

function sections(text) {
  const out = {}
  let cur = null
  for (const line of String(text || '').replace(/\r\n/g, '\n').split('\n')) {
    const h = line.match(/^##\s+(.+?)\s*$/)
    if (h) { cur = norm(h[1]).split(' ')[0]; out[cur] = out[cur] || []; continue }
    if (cur) out[cur].push(line)
  }
  return out
}

/** test-plan.md → { cases[], coverage{ singlePath{} }, surfaces[], none, hasSurfaces } */
export function parseTestPlan(text) {
  const sec = sections(text)
  const cases = []
  for (const l of sec.cases || []) {
    const m = l.match(/^\s*[-*]\s+([A-Za-z][\w-]*)\s+(.*)$/)
    if (!m) continue
    const body = m[2]
    const field = (k) => ((body.match(new RegExp(`·\\s*${k}\\s*:\\s*([^·]+)`, 'i')) || [])[1] || '').trim()
    cases.push({
      id: m[1],
      reqs: [...body.matchAll(/\[([^\]]+)\]/g)].flatMap((x) => x[1].split(/[,\s]+/)).filter((r) => /^R\d+/i.test(r)),
      platform: platformOf(field('platform')),
      path: field('path').toLowerCase().split(/[\s,/|]+/).filter(Boolean),
      expected: /→|->/.test(body),
    })
  }
  const singlePath = {}
  for (const l of sec.coverage || []) {
    const m = l.match(/^\s*[-*]\s+(R\d+[a-z]?)\s+single path\s*:\s*(.*)$/i)
    if (m) singlePath[m[1]] = m[2].trim()
  }
  const surfaces = []
  let none = ''
  for (const l of sec.surfaces || []) {
    const n = l.match(/^\s*[-*]\s+none\s*:\s*(.*)$/i)
    if (n) { none = n[1].trim() || '(no reason)'; continue }
    const m = l.match(/^\s*[-*]\s+([A-Za-z]+\d+[a-z]?)\s+(.+?)\s*(?:→|->)\s*(.*)$/)
    if (!m) { if (/^\s*[-*]\s+\S/.test(l)) surfaces.push({ id: '', raw: l.trim(), bad: 'not `- S<n> <data> · <platform> · <where> → <case ids> | skip: <why>`' }); continue }
    const parts = m[2].split(/\s+·\s+/)
    const target = m[3].trim()
    const skip = target.match(/^skip\s*:\s*(.*)$/i)
    surfaces.push({
      id: m[1], data: parts[0] || '', platform: platformOf(parts[1]), where: parts.slice(2).join(' · '),
      cases: skip ? [] : target.split(/[\s,]+/).filter(Boolean), skip: skip ? skip[1].trim() : null,
      bad: parts.length < 3 ? 'needs `<data> · <platform> · <where>`' : '',
    })
  }
  return { cases, coverage: { singlePath }, surfaces, none, hasSurfaces: 'surfaces' in sec }
}

/** The UI platform of one repo folder: 'App' (Flutter, native, React Native), 'Web' (a web framework), else ''. */
export function repoPlatform(dir) {
  if (['pubspec.yaml', 'android', 'ios'].some((f) => existsSync(join(dir, f)))) return 'App'
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    if (deps.some((d) => /^(react-native|expo)$/.test(d))) return 'App'
    if (deps.some((d) => /^(react|react-dom|vue|nuxt|next|@angular\/core|svelte|@sveltejs\/kit|solid-js)$/.test(d))) return 'Web'
  } catch {}
  return ''
}

/** The workspace's UI platforms (Web / App). */
export function platformsOf(root) {
  const cfg = readConfig(root)
  const line = (cfg.match(/^-\s*Platforms\s*:\s*(.+)$/im) || [])[1]
  if (line) return [...new Set(line.replace(/\(.*$/, '').split(/[,\s]+/).map(platformOf).filter((p) => UI.includes(p)))]
  const out = new Set(repoRows(cfg).map((r) => repoPlatform(resolve(root, r.path))))
  return UI.filter((p) => out.has(p))
}

/** { errors[], warnings[], counts } for one test plan. */
export function checkTestPlan(text, { platforms = [] } = {}) {
  const p = parseTestPlan(text)
  const errors = [], warnings = []
  const ids = new Set(p.cases.map((c) => c.id))
  if (!p.cases.length) errors.push('no cases under `## Cases` (`- C1 [R1] <data> → <action> → <expected> · platform: … · path: …`)')
  if (!p.hasSurfaces || (!p.surfaces.length && !p.none))
    errors.push('no `## Surfaces`: list every place the changed data is shown or entered, per platform (`- S1 <data> · <platform> · <where> → C1 | skip: <why>`), or `- none: <why>`')
  for (const s of p.surfaces) {
    if (s.bad) { errors.push(`${s.id || s.raw}: ${s.bad}`); continue }
    if (s.skip === '') errors.push(`${s.id}: skip needs a reason`)
    if (s.skip === null && !s.cases.length) errors.push(`${s.id}: no case — \`→ C<n>\` or \`→ skip: <why>\``)
    for (const c of s.cases) if (!ids.has(c)) errors.push(`${s.id}: case ${c} is not under ## Cases`)
  }
  // The same data on every UI platform of the workspace: a row for each, a case or a reason.
  const byData = new Map()
  for (const s of p.surfaces) if (!s.bad && s.data) {
    const k = norm(s.data)
    if (!byData.has(k)) byData.set(k, { data: s.data, ids: [], platforms: new Set() })
    byData.get(k).ids.push(s.id); byData.get(k).platforms.add(s.platform)
  }
  for (const d of byData.values()) {
    if (![...d.platforms].some((x) => UI.includes(x))) continue
    for (const pl of platforms) if (!d.platforms.has(pl))
      errors.push(`"${d.data}" (${d.ids.join(', ')}): no ${pl} row — the same data on ${pl}: \`- S<n> ${d.data} · ${pl} · <screen> → C<n> | skip: <why>\``)
  }
  // A rule written through one path only.
  const paths = new Map()
  for (const c of p.cases) for (const r of c.reqs) {
    if (!paths.has(r)) paths.set(r, new Set())
    for (const x of c.path) if (WRITE_PATHS.includes(x)) paths.get(r).add(x)
  }
  for (const [r, set] of paths) if (set.size === 1 && !(r in p.coverage.singlePath))
    warnings.push(`${r}: tested through "${[...set][0]}" only — add the other paths that write it (create / edit / import / api), or \`- ${r} single path: <why>\` under ## Coverage`)
  for (const c of p.cases) if (!c.expected) warnings.push(`${c.id}: no expected result (\`→ <expected>\`)`)
  return { errors, warnings, counts: { cases: p.cases.length, surfaces: p.surfaces.length, platforms } }
}

if (isMain(import.meta.url, 'scripts/test-plan.mjs')) {
  const [cmd, dirArg, ...rest] = process.argv.slice(2)
  const flag = (n) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] || '' : null }
  if (cmd !== 'check' || !dirArg) { console.error('usage: test-plan.mjs check <taskDir> [--platforms Web,App]'); process.exit(2) }
  const dir = resolve(dirArg)
  const file = join(dir, 'test-plan.md')
  if (!existsSync(file)) { console.log(`error: ${file} does not exist`); process.exit(1) }
  const platforms = flag('platforms') !== null ? flag('platforms').split(',').map(platformOf).filter((x) => UI.includes(x)) : platformsOf(rootOfTask(dir))
  const r = checkTestPlan(readFileSync(file, 'utf8'), { platforms })
  for (const e of r.errors) console.log(`error: ${e}`)
  for (const w of r.warnings) console.log(`warn: ${w}`)
  if (!r.errors.length) console.log(`ok: ${r.counts.cases} cases, ${r.counts.surfaces} surfaces, platforms ${platforms.join('+') || 'none found'}${r.warnings.length ? ` — ${r.warnings.length} warnings` : ''}`)
  process.exit(r.errors.length ? 1 : 0)
}
