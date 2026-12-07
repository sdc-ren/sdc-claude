#!/usr/bin/env node
// tf knowledge — tf's own generator of a workspace's knowledge maps. Each map is a provider that says whether it
// applies to this workspace (one repo or many, whatever stack), what it reads, and what it writes. A workspace
// with its own generator names it in its config (`- Generate:` / `- Check:`) and tf runs that one instead.
//
//   tf knowledge gen <root> [--only repos,ledger] [--force]   write the maps that apply (only the stale ones with --stale)
//   tf knowledge check <root>                                 exit 1 when a map is stale; prints the command to refresh
//
// Writes only inside the knowledge folder (the config's `- Entry:`, default knowledge/), never in its pipeline/
// (hand-kept notes). Refuses a folder that already holds something tf did not write, unless --force.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

import { knowledgeOf, readConfig } from '../../core/config.mjs'
import { PLUGIN_ROOT, isMain } from '../../core/main.mjs'
import { detect } from './detect.mjs'
import { diffCli } from './diff.mjs'
import { notesCli } from './notes.mjs'
import { surfacesCli } from './surfaces.mjs'
import contracts from './providers/contracts.mjs'
import e2e from './providers/e2e.mjs'
import erd from './providers/erd.mjs'
import features from './providers/features.mjs'
import ledger from './providers/ledger.mjs'
import repos from './providers/repos.mjs'
import runtime from './providers/runtime.mjs'
import states from './providers/states.mjs'
import { openRepo } from './source.mjs'

// In the order a task reads them (the README's reading order follows it).
export const PROVIDERS = [repos, features, contracts, states, runtime, erd, ledger, e2e]
export const DEFAULT_ENTRY = 'knowledge/README.md'
const posix = (p) => p.split(sep).join('/')
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
const version = () => { try { return JSON.parse(readFileSync(join(PLUGIN_ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version } catch { return '' } }

export const GEN_CMD = 'node <PLUGIN>/scripts/knowledge.mjs gen <root>'
export const CHECK_CMD = 'node <PLUGIN>/scripts/knowledge.mjs check <root>'
export const DIFF_CMD = 'node <PLUGIN>/scripts/knowledge.mjs diff <root> --task <SLUG> --out .pipeline/<SLUG>/contract-diff.md'

function context(rootIn, profile, out = '') {
  const root = resolve(rootIn)
  const knowledge = knowledgeOf(readConfig(root))
  const entry = knowledge.entry || DEFAULT_ENTRY
  // --out: maps written somewhere else (to compare with a workspace's own maps without touching them).
  const dir = out ? resolve(out) : dirname(resolve(root, entry))
  const p = profile || detect(root)
  const readers = new Map()
  const memo = new Map()
  return {
    // Work two maps share (the contract model, the models, the enums) is done once per run.
    memo: (k, fn) => { if (!memo.has(k)) memo.set(k, fn()); return memo.get(k) },
    root, profile: p, knowledge, entry, dir,
    pipelineDir: join(dirname(resolve(root, entry)), 'pipeline'), pipelineRel: posix(relative(root, join(dirname(resolve(root, entry)), 'pipeline'))),
    reader: (r) => { if (!readers.has(r.key)) readers.set(r.key, openRepo(r.abs, r.base)); return readers.get(r.key) },
  }
}

const manifestOf = (dir) => readJson(join(dir, 'manifest.json'))

/** Is this folder tf's to write in? Empty, missing, tf's manifest, or only a pipeline/ folder. */
export function ownable(dir) {
  if (!existsSync(dir)) return true
  const m = manifestOf(dir)
  if (m && m.generator === 'tf') return true
  let names = []
  try { names = readdirSync(dir).filter((n) => !n.startsWith('.')) } catch { return false }
  return names.every((n) => n === 'pipeline')
}

/** The maps whose sources changed since they were written (or that were never written). */
export function check(rootIn, profile, out = '') {
  const ctx = context(rootIn, profile, out)
  const m = manifestOf(ctx.dir)
  const stale = []
  for (const p of PROVIDERS) {
    const had = m && m.maps && m.maps[p.name]
    // Sources first: they are cheap (a version per repo); whether a map applies can mean reading code.
    const now = had ? p.sources(ctx) : {}
    const changed = had ? Object.keys({ ...now, ...had.sources }).filter((k) => now[k] !== had.sources[k]) : []
    if (had && !changed.length) continue
    if (!p.applies(ctx)) { if (had) stale.push({ map: p.name, why: 'no longer applies — its files will be removed' }); continue }
    if (!had) { stale.push({ map: p.name, why: 'never generated' }); continue }
    stale.push({ map: p.name, why: `changed: ${changed.slice(0, 6).join(', ')}${changed.length > 6 ? ' …' : ''}` })
  }
  return { entry: ctx.entry, generated: m ? m.generatedAt : '', stale }
}

// What to read for a task, in order; only the maps this workspace has.
function order(maps) {
  return [
    '`repos/<repo>.md` of the repos the task touches — stack, commands, docs to read, domain folders.',
    maps.features && '`features/README.md`, then the page of the feature, screen, role or area the task names — what the code tags there and the endpoint under each tag.',
    maps.contracts && '`contracts/by-domain/<domain>.md` for the endpoints it touches — guards, validators, every caller (web, app, services); `contracts/orphans.md` for calls that reach no route.',
    (maps.states || maps.runtime) && [maps.states && '`states/<enum>.md` for a status the task changes — every place a value is written', maps.runtime && '`runtime/async.md` — cron, queues, events and webhooks that also touch that data'].filter(Boolean).join('; ') + '.',
    maps.erd && '`erd/<table>.md` for the tables it touches — columns, relations, the services that use the model.',
    maps.ledger && '`ledger/by-repo/<repo>.md` and `ledger/topics/<topic>.md` — open findings, decisions already taken, recipes, review lessons. Grep `ledger/index.tsv` for a keyword, then open the `at` line.',
    maps.e2e && '`e2e/flows.md` — flows already written for the screens it touches (regression candidates); `e2e/selectors.md` before changing a test id.',
    'Verify in the code (codegraph) before deciding: a map is a starting point, not the truth.',
  ].filter(Boolean)
}

function readme(ctx, maps) {
  const rows = PROVIDERS.filter((p) => maps[p.name]).map((p) => `| \`${p.name}/\` | ${p.answers} |`)
  const gen = ctx.knowledge.generate || GEN_CMD
  const chk = ctx.knowledge.check || CHECK_CMD
  return [
    '# Knowledge — entry point',
    '',
    `Generated by tf ${version()} on ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC. Everything here except \`pipeline/\` is generated — do not edit it.`,
    '',
    '## Which map answers which question',
    '',
    '| Map | Answers |',
    '|---|---|',
    ...rows,
    '',
    '## Reading order for a task',
    '',
    ...order(maps).map((l, i) => `${i + 1}. ${l}`),
    '',
    '## Hand-kept notes (`pipeline/`)',
    '',
    'findings, decisions, env recipes, review lessons — written by the orchestrator only, never generated.',
    '',
    '## Commands',
    '',
    `- Refresh: \`${gen}\` (add \`--only <map>\` for one map)`,
    `- Stale check: \`${chk}\` (exit 1 = a map is stale)`,
    '',
  ].join('\n')
}

/** Write the maps that apply (all, or `only`), the manifest and the README. Returns what it wrote and removed. */
export function generate(rootIn, { only = [], force = false, profile, out = '' } = {}) {
  const ctx = context(rootIn, profile, out)
  if (!force && !ownable(ctx.dir)) throw new Error(`${posix(relative(ctx.root, ctx.dir))}/ holds files tf did not write — choose another folder (config "- Entry:") or pass --force`)
  const old = manifestOf(ctx.dir) || {}
  const maps = { ...(old.maps || {}) }
  const written = [], removed = []
  for (const p of PROVIDERS) {
    if (only.length && !only.includes(p.name)) continue
    const before = (maps[p.name] && maps[p.name].files) || []
    if (!p.applies(ctx)) {
      for (const f of before) { rmSync(join(ctx.dir, f), { force: true }); removed.push(f) }
      delete maps[p.name]
      continue
    }
    const t0 = Date.now()
    const files = p.generate(ctx)
    for (const [rel, text] of Object.entries(files)) {
      if (rel.startsWith('pipeline/')) throw new Error(`map ${p.name} tried to write ${rel}: pipeline/ is hand-kept`)
      const f = join(ctx.dir, rel)
      mkdirSync(dirname(f), { recursive: true })
      writeFileSync(f, text)
      written.push(rel)
    }
    for (const f of before) if (!(f in files)) { rmSync(join(ctx.dir, f), { force: true }); removed.push(f) }
    maps[p.name] = { sources: p.sources(ctx), files: Object.keys(files), at: new Date().toISOString(), ms: Date.now() - t0 }
  }
  if (!out) mkdirSync(ctx.pipelineDir, { recursive: true })
  writeFileSync(join(ctx.dir, 'README.md'), readme(ctx, maps))
  const manifest = { generator: 'tf', version: version(), generatedAt: new Date().toISOString(), entry: ctx.entry, maps }
  writeFileSync(join(ctx.dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return { dir: ctx.dir, written, removed, hash: createHash('sha1').update(JSON.stringify(manifest.maps)).digest('hex').slice(0, 12) }
}

if (isMain(import.meta.url, 'scripts/knowledge.mjs')) {
  const [cmd, root = '.', ...rest] = process.argv.slice(2)
  const flag = (n) => { const i = rest.indexOf(`--${n}`); return i >= 0 ? rest[i + 1] || '' : null }
  try {
    if (cmd === 'gen') {
      const stale = rest.includes('--stale') ? check(root).stale.map((s) => s.map) : []
      const only = flag('only') ? flag('only').split(',').filter(Boolean) : stale
      if (rest.includes('--stale') && !stale.length) { console.log('knowledge: every map is up to date'); process.exit(0) }
      const r = generate(root, { only, force: rest.includes('--force'), out: flag('out') || '' })
      console.log(`knowledge: wrote ${r.written.length} files in ${posix(relative(resolve(root), r.dir)) || '.'}/${r.removed.length ? `, removed ${r.removed.length}` : ''}`)
    } else if (cmd === 'notes') {
      process.exit(notesCli(root, { max: Number(flag('max')) || 40, strict: rest.includes('--strict') }))
    } else if (cmd === 'surfaces') {
      process.exit(surfacesCli(root, flag('terms'), flag('max')))
    } else if (cmd === 'diff') {
      if (!flag('task')) { console.error('knowledge diff: --task <SLUG> is required'); process.exit(2) }
      process.exit(diffCli(root, flag('task'), flag('out') || ''))
    } else if (cmd === 'check') {
      const r = check(root, undefined, flag('out') || '')
      if (!r.stale.length) { console.log(`knowledge: up to date (generated ${r.generated})`); process.exit(0) }
      for (const s of r.stale) console.log(`stale: ${s.map} — ${s.why}`)
      console.log(`refresh: node ${posix(join(PLUGIN_ROOT, 'scripts', 'knowledge.mjs'))} gen ${root} --only ${r.stale.map((s) => s.map).join(',')}`)
      process.exit(1)
    } else {
      console.error('usage: knowledge.mjs gen <root> [--only a,b | --stale] [--force] [--out <dir>] | check <root> [--out <dir>] | diff <root> --task <SLUG> [--out <file>] | surfaces <root> --terms a,b [--max n] | notes <root> [--max n] [--strict]')
      process.exit(2)
    }
  } catch (e) {
    console.error(`knowledge: ${e.message}`)
    process.exit(2)
  }
}
