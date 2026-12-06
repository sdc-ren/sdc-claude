#!/usr/bin/env node
// SDC tf doctor: check that this machine and workspace can run the tf plugin (/tf:build …).
//
//   node doctor.mjs <root>
//
// Generic checks (every workspace) + the workspace config's `## Doctor` section, one line per check:
//   - `<shell command>` — <label>        (pass = exit code 0; `<root>` is replaced by the workspace root)
// Prints a table; exit 1 when a required check fails. Optional checks only warn.

import { knowledgeOf, repoRows } from '../../core/config.mjs'
import { configPath } from '../../core/paths.mjs'
import { existsSync, mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { execFileSync, execSync } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { SH, info, okRef, which } from '../../core/platform.mjs'
import { reaperInstalled } from '../../modules/resources/reaper.mjs'
import { checkRules, ruleFiles } from './rules.mjs'

const root = resolve(process.argv[2] || '.')
const cfgPath = configPath(root)
const cfg = existsSync(cfgPath) ? readFileSync(cfgPath, 'utf8') : ''
const sh = (cmd, timeout = 20_000) => { try { return { ok: true, out: execSync(cmd, { stdio: 'pipe', shell: SH, windowsHide: true, timeout, cwd: root }).toString().trim() } } catch (e) { return { ok: false, out: String(e.stderr || e.stdout || e.message).trim() } } }
const rows = []
const check = (label, ok, detail = '', required = true) => rows.push({ label, status: ok ? 'ok' : required ? 'FAIL' : 'warn', detail: ok && !required ? '' : String(detail).split('\n')[0].slice(0, 110) })

// Tools
const nodeMajor = Number(process.versions.node.split('.')[0])
check('node ≥ 22', nodeMajor >= 22, nodeMajor >= 22 ? process.version : `${process.version} — Node 20 and older are end-of-life and get no security fixes`)
// Security floor per supported line (Node.js security releases of 2026-11-11). A newer release may have
// raised it since: https://nodejs.org/en/blog/vulnerability
const FLOOR = { 22: [22, 23, 5], 24: [24, 22, 3], 26: [26, 13, 1] }
const ver = process.versions.node.split('.').map(Number)
const floor = FLOOR[nodeMajor]
const behind = floor && (ver[1] < floor[1] || (ver[1] === floor[1] && ver[2] < floor[2]))
if (nodeMajor >= 22) check('node has the latest known security fixes', !behind && nodeMajor % 2 === 0, floor ? `${process.version} is older than v${floor.join('.')} (security release 2026-11-11) — update Node` : `${process.version} is not an LTS line — use 22, 24 or 26`, false)
check('git', sh('git --version').ok, sh('git --version').out)
const gh = sh('gh auth status 2>&1')
check('gh installed + logged in', gh.ok, gh.ok ? 'authenticated' : gh.out)
check('codegraph CLI', !!which('codegraph'), 'used by PM/reviewer for impact search', false)
for (const [bin, why] of [['gitleaks', 'secret scan of each change (security-scan.mjs)'], ['semgrep', 'OWASP and injection rules on changed files (security-scan.mjs)']]) {
  check(`${bin} (security scan)`, !!which(bin), which(bin) ? '' : `${why} — not installed, the gate reports it as not run`, false)
}
check('WebP encoder (cwebp/ffmpeg)', !!which('cwebp') || !!which('ffmpeg'), 'falls back to Playwright Chromium', false)
// What this operating system offers (scripts/platform.mjs).
const sys = info()
check(`system: ${sys.os}`, true)
check(`shell: ${sys.shell}`, sys.shellOk, sys.shellOk ? '' : 'Windows needs Git for Windows (Git Bash): the scripts and the config recipes run through it. Install it, or set CLAUDE_CODE_GIT_BASH_PATH to bash.exe')
check(`port lookup (${sys.portTool || 'none'})`, !!sys.portTool, 'install lsof: without it serve.mjs cannot tell whether a port is taken', false)
if (!sys.cwdOfProcess) check('owner of a busy port', false, 'Windows cannot tell which folder a process runs from: serve.mjs trusts the server it started itself', false)
if (!sys.chromeCookieImport) check('tracker login from your own browser', false, 'macOS only — here `browser.mjs auth` opens a browser once for you to log in', false)
check(`dependency copy for new worktrees: ${sys.clone}`, sys.os === 'macos', 'a plain copy works, it is only slower', false)
if (reaperInstalled()) check('no background cleanup job', false, 'a job of an older tf version still cleans up every 30 minutes — remove it: node <plugin>/scripts/reaper.mjs uninstall', false)

// Claude setup
const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const agents = ['pm', 'architect', 'qa', 'lead', 'dev', 'tester', 'reviewer'].filter((a) => !existsSync(join(PLUGIN, 'agents', `${a}.md`)))
check('plugin agents tf:pm/lead/dev/tester/reviewer', !agents.length, agents.length ? `missing: ${agents.join(', ')}` : '')
const gl = ['git', 'pr-description', 'pr-review', 'review-standard', 'ticket-comment', 'e2e-testing'].filter((g) => !existsSync(join(PLUGIN, 'guidelines', `${g}.md`)))
check('plugin guidelines', !gl.length, gl.length ? `missing: ${gl.join(', ')}` : '')
check(`workspace config ${relative(root, cfgPath).replace(/\\/g, '/')}`, !!cfg, cfgPath)

// Knowledge: the config's Knowledge lines, its stale check, a code index per repo.
{
  const k = knowledgeOf(cfg)
  const sub = (c) => c.replaceAll('<PLUGIN>', PLUGIN).replaceAll('<root>', root)
  if (cfg && !k.entry) check('knowledge: config has no Knowledge lines in tf\'s form', false, 'run /tf:init to add them', false)
  else if (cfg) {
    check(`knowledge entry ${k.entry}`, existsSync(join(root, k.entry)), existsSync(join(root, k.entry)) ? '' : `missing — run ${k.generate ? sub(k.generate) : '/tf:init'}`, false)
    if (k.check) { const r = sh(sub(k.check), 120_000); check('knowledge maps up to date', r.ok, r.ok ? '' : r.out.split('\n')[0], false) }
  }
  if (which('codegraph')) for (const r of repoRows(cfg)) {
    const p = join(root, r.path)
    if (existsSync(p)) check(`code index ${r.key} (.codegraph)`, existsSync(join(p, '.codegraph')), existsSync(join(p, '.codegraph')) ? '' : `codegraph init -y ${r.path} — or /tf:init`, false)
  }
}

// Workspace repos from the config table: | key | `path/` | `base` …
for (const m of cfg.matchAll(/^\|\s*([\w-]+)\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`/gm)) {
  const [, key, path, base] = m
  const p = join(root, path)
  const gitOk = (args) => { try { execFileSync('git', ['-C', p, ...args], { stdio: 'pipe', windowsHide: true, timeout: 20_000 }); return true } catch { return false } }
  const isRepo = gitOk(['rev-parse', '--git-dir'])
  const hasBase = isRepo && okRef(base) && gitOk(['rev-parse', '--verify', '--quiet', `origin/${base}`])
  check(`repo ${key} (${path}, origin/${base})`, isRepo && hasBase, !isRepo ? 'not a git repo' : !hasBase ? `origin/${base} missing — git fetch` : '')
}

// Playwright package from the config
const pw = (cfg.match(/Playwright package:\s*`([^`]+)`/) || [])[1]
if (pw) {
  const pj = pw.replace('<root>', root)
  let ok = false
  try { createRequire(resolve(pj))('@playwright/test'); ok = true } catch { try { createRequire(resolve(pj))('playwright'); ok = true } catch {} }
  check('Playwright (config)', ok, pj)
}

// Instruction files (CLAUDE.md, config, memory): size, dead script references, memory index. Warnings only.
{
  const files = ruleFiles(root)
  const warns = checkRules(root, { files })
  const always = files.filter((f) => ['global', 'ancestor', 'project', 'memory-index'].includes(f.scope)).reduce((n, f) => n + f.words, 0)
  check(`rules files (${files.length}, ${always} words in every session)`, !warns.length, warns.length ? `${warns.length} warning(s) below — /tf:rules-audit proposes fixes` : '', false)
  for (const w of warns) check(w.label, false, w.detail, false)
}

// Workspace-specific checks: ## Doctor section
const sec = cfg.split(/^## /m).find((s) => s.startsWith('Doctor'))
if (sec) {
  for (const m of sec.matchAll(/^- `([^`]+)`\s*[—-]\s*(.+?)(\s*\(optional\))?$/gm)) {
    const r = sh(m[1].replaceAll('<root>', root), 60_000)
    check(m[2].trim(), r.ok, r.ok ? '' : r.out, !m[3])
  }
}

const w = Math.max(...rows.map((r) => r.label.length))
for (const r of rows) console.log(`${r.status === 'ok' ? '✓' : r.status === 'warn' ? '!' : '✗'} ${r.label.padEnd(w)}  ${r.detail}`)
const fails = rows.filter((r) => r.status === 'FAIL').length
console.log(`\n${fails ? `${fails} required check(s) failed` : 'ready'} · ${rows.filter((r) => r.status === 'warn').length} warning(s)`)
process.exit(fails ? 1 : 0)
