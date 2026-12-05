#!/usr/bin/env node
// task-flow emulators: each task boots its OWN Android emulator instance from an existing AVD in
// read-only mode (several instances can run at once, the AVD itself is never written). Emulators
// already running belong to someone else and are never touched.
//
//   start <root> <slug> --avd <name> [--sdk <path>] [--window]   prints the serial, e.g. emulator-5562; the task's
//                                                                 own emulator when it is still up (reused, no boot)
//   stop  <root> <slug>                                           kills only this task's emulators
//
// Use the serial everywhere: `adb -s <serial> …`, `maestro --device <serial> test …`.

import { isMain } from '../../core/main.mjs'
import { spawn, execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { existsSync, openSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { add, drop, load, taken } from '../resources/resources.mjs'
import { androidSdk, pidsOnPort, posix, sdkTool } from '../../core/platform.mjs'

const sdkPath = androidSdk
// adb and the emulator are run without a shell: a serial or an AVD name is one argument, whatever it holds.
const tool = (file, args) => { try { return execFileSync(file, args, { stdio: 'pipe', windowsHide: true }).toString() } catch { return '' } }
// The serials this script hands out. A ledger entry that is anything else was not written by it.
const SERIAL = /^emulator-\d{4,5}$/
const qp = (p) => `"${posix(p)}"`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function freePort(root, adb) {
  const mine = new Set(taken(root, 'emulator'))
  const running = tool(adb, ['devices'])
  for (let p = 5560; p <= 5680; p += 2) {
    const serial = `emulator-${p}`
    if (mine.has(serial) || running.includes(serial)) continue
    if (pidsOnPort(p).length || pidsOnPort(p + 1).length) continue
    return p
  }
  throw new Error('no free emulator port in 5560–5680')
}

async function start(root, slug, avd, sdk, windowed) {
  const adb = sdkTool(sdk, 'platform-tools', 'adb')
  const emulator = sdkTool(sdk, 'emulator', 'emulator')
  if (!existsSync(emulator)) throw new Error(`emulator not found under ${sdk}`)
  if (!tool(emulator, ['-list-avds']).split(/\r?\n/).map((s) => s.trim()).includes(avd)) throw new Error(`AVD "${avd}" not found`)
  // The task's emulator is still up from an earlier job of this run (it is stopped at run end): reuse it — a
  // boot costs minutes. One it holds that no longer answers is dropped and a new one boots.
  for (const e of load(root, slug).entries.filter((x) => x.kind === 'emulator' && SERIAL.test(x.id))) {
    if (tool(adb, ['-s', e.id, 'shell', 'getprop', 'sys.boot_completed']).trim() === '1') return e.id
    drop(root, slug, 'emulator', e.id)
  }
  const port = freePort(root, adb)
  const serial = `emulator-${port}`
  add(root, slug, { kind: 'emulator', id: serial, release: `${qp(adb)} -s ${serial} emu kill 2>/dev/null || true`, when: 'run-end' })
  const log = openSync(join(root, '.pipeline', slug, `${serial}.log`), 'a')
  const args = ['-avd', avd, '-port', String(port), '-read-only', '-no-snapshot-save', '-no-boot-anim', '-no-audio']
  if (!windowed) args.push('-no-window')
  spawn(emulator, args, { detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref()
  for (let i = 0; i < 150; i++) {
    await sleep(2000)
    if (tool(adb, ['-s', serial, 'shell', 'getprop', 'sys.boot_completed']).trim() === '1') return serial
  }
  tool(adb, ['-s', serial, 'emu', 'kill'])
  drop(root, slug, 'emulator', serial)
  throw new Error(`${serial} did not boot within 5 minutes (see .pipeline/${slug}/${serial}.log)`)
}

function stop(root, slug, sdk) {
  const adb = sdkTool(sdk, 'platform-tools', 'adb')
  for (const e of load(root, slug).entries.filter((x) => x.kind === 'emulator')) {
    if (!SERIAL.test(e.id)) { console.error(`skipped ${JSON.stringify(e.id)}: not an emulator serial`); continue }
    tool(adb, ['-s', e.id, 'emu', 'kill'])
    drop(root, slug, 'emulator', e.id)
    console.log(`stopped ${e.id}`)
  }
}

if (isMain(import.meta.url, 'scripts/emulator.mjs')) {
  const [cmd, root, slug, ...rest] = process.argv.slice(2)
  const flags = {}
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--window') flags.window = true
    else if (rest[i].startsWith('--')) flags[rest[i].slice(2)] = rest[++i]
  }
  if (!root || !slug || (cmd === 'start' && !flags.avd)) {
    console.error('usage: emulator.mjs start <root> <slug> --avd <name> [--sdk <path>] [--window] | stop <root> <slug>')
    process.exit(2)
  }
  const sdk = sdkPath(flags.sdk)
  if (cmd === 'start') console.log(await start(resolve(root), slug, flags.avd, sdk, flags.window))
  else stop(resolve(root), slug, sdk)
}
