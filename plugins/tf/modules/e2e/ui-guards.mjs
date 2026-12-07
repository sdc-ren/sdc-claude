// task-flow UI guards — checks every flow screenshot runs on its own, for the defects QC keeps reporting in any
// app whatever the case is about: a raw code on screen (an enum value, an error or i18n key, an untranslated
// all-caps word), and text that does not fit (cut by an ellipsis, or one word per line in a squeezed column).
//
// Policy (flow-run.mjs reads the workspace config `## Flows` and sets the env):
//   UI_GUARDS       warn (default) — findings go in the verdict (`guards[]`), the case keeps its status;
//                   fail — a PASS with findings becomes FAIL; off — no scan.
//   UI_GUARD_ALLOW  comma list of tokens that are real text in this app (`VND, QR_CODE`), never reported.
//   UI_LANG         the app's UI language (`vi`, `en` …). The all-caps word check runs only when it is not `en`.
// A flow can allow more for itself: `allowGuard('PROJ_CODE')` (flow-kit passes it to the flow).
//
// A finding: { kind: 'raw-code' | 'truncated' | 'one-word-per-line', text, token?, box?, shot }.

// SNAKE_CASE codes: STATUS_PENDING, ERR_NOT_FOUND. Never part of a longer word or path.
const SNAKE = '(?<![A-Za-z0-9_./-])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![A-Za-z0-9_-])'
// Dotted keys: errors.notFound, validation.min_length, common.btn.save. Not a URL, file name or e-mail
// (one segment must hold "_" or a camelCase hump, and no "/" or "@" around it).
const KEY = '(?<![A-Za-z0-9_/@.-])[a-z][A-Za-z0-9_]*(?:\\.[A-Za-z][A-Za-z0-9_]*)+(?![A-Za-z0-9_/@(-])'
// An untranslated all-caps word in a non-English UI: KNOCKOUT, STANDINGS (ASCII only, 7+ letters — short
// acronyms such as PDF or VIP are real text).
const CAPS = '(?<![\\p{L}\\p{N}_])[A-Z]{7,}(?![\\p{L}\\p{N}_])'
export const PATTERNS = { snake: SNAKE, key: KEY, caps: CAPS }

// A key, not a placeholder such as vX.Y: every segment 2+ characters, one of them snake_case or camelCase.
const keyLike = (t) => t.length >= 6 && t.split('.').every((s) => s.length >= 2) && t.split('.').some((s) => s.includes('_') || /[a-z][A-Z]/.test(s))

/** Raw codes in one piece of visible text → the tokens, in order, without the allowed ones. */
export function rawTokens(text, { allow = [], lang = 'en' } = {}) {
  const s = String(text || '')
  const allowed = new Set(allow.map((a) => String(a).trim()).filter(Boolean))
  const out = []
  const add = (t) => { if (!allowed.has(t) && !out.includes(t)) out.push(t) }
  for (const m of s.matchAll(new RegExp(SNAKE, 'g'))) add(m[0])
  for (const m of s.matchAll(new RegExp(KEY, 'g'))) if (keyLike(m[0])) add(m[0])
  if (!/^en\b/i.test(lang)) for (const m of s.matchAll(new RegExp(CAPS, 'gu'))) add(m[0])
  return out
}

/** The policy from the env flow-run.mjs sets. */
export function guardPolicy(e = process.env) {
  const mode = ['warn', 'fail', 'off'].includes(String(e.UI_GUARDS || '').toLowerCase()) ? String(e.UI_GUARDS).toLowerCase() : 'warn'
  const allow = String(e.UI_GUARD_ALLOW || '').split(',').map((t) => t.trim()).filter(Boolean)
  return { mode, allow, lang: String(e.UI_LANG || 'en') }
}

// Runs in the page (page.evaluate): every visible text node. Kept free of closures over this module.
function scanPage({ snake, key, caps, allow, lang, max }) {
  const allowed = new Set(allow)
  const keyLike = (t) => t.length >= 6 && t.split('.').every((s) => s.length >= 2) && t.split('.').some((s) => s.includes('_') || /[a-z][A-Z]/.test(s))
  const tokens = (s) => {
    const out = []
    const add = (t) => { if (!allowed.has(t) && !out.includes(t)) out.push(t) }
    for (const m of s.matchAll(new RegExp(snake, 'g'))) add(m[0])
    for (const m of s.matchAll(new RegExp(key, 'g'))) if (keyLike(m[0])) add(m[0])
    if (!/^en\b/i.test(lang)) for (const m of s.matchAll(new RegExp(caps, 'gu'))) add(m[0])
    return out
  }
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE', 'SVG'])
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return false
    const s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0
  }
  const box = (r) => [r.x, r.y, r.width, r.height].map(Math.round)
  const found = { raw: [], truncated: [], wrapped: [] }
  const seen = new Set()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = (n.textContent || '').replace(/\s+/g, ' ').trim()
    const el = n.parentElement
    if (text.length < 2 || !el) continue
    if (el.closest('[data-tf-guard-ignore], [contenteditable="true"]') || SKIP.has(el.tagName) || el.closest('code, pre, script, style, svg')) continue
    if (!visible(el)) continue
    const r = el.getBoundingClientRect()
    if (found.raw.length < max) for (const t of tokens(text)) found.raw.push({ token: t, text: text.slice(0, 120), box: box(r) })
    if (seen.has(el)) continue
    seen.add(el)
    const s = getComputedStyle(el)
    const cut = (s.textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth + 1)
      || (s.webkitLineClamp && s.webkitLineClamp !== 'none' && el.scrollHeight > el.clientHeight + 1)
    if (cut && found.truncated.length < max) found.truncated.push({ text: text.slice(0, 120), box: box(r) })
    const words = text.split(' ').filter((w) => w.length > 1)
    if (words.length >= 2 && found.wrapped.length < max) {
      const range = document.createRange()
      range.selectNodeContents(n)
      const tops = new Set([...range.getClientRects()].filter((q) => q.width > 0).map((q) => Math.round(q.top)))
      if (tops.size >= 2 && tops.size >= words.length) found.wrapped.push({ text: text.slice(0, 120), box: box(r) })
    }
  }
  return found
}

/** Findings on the current web page (one call per screenshot). */
export async function scanWeb(page, policy, extraAllow = []) {
  if (policy.mode === 'off') return []
  const f = await page.evaluate(scanPage, { ...PATTERNS, allow: [...policy.allow, ...extraAllow], lang: policy.lang, max: 15 }).catch(() => null)
  if (!f) return []
  return [
    ...f.raw.map((x) => ({ kind: 'raw-code', token: x.token, text: x.text, box: x.box })),
    ...f.truncated.map((x) => ({ kind: 'truncated', text: x.text, box: x.box })),
    ...f.wrapped.map((x) => ({ kind: 'one-word-per-line', text: x.text, box: x.box })),
  ]
}

/** Findings on an Android screen from its uiautomator nodes (androidNodes()). */
export function scanAndroid(nodes, policy, extraAllow = []) {
  if (policy.mode === 'off') return []
  const opts = { allow: [...policy.allow, ...extraAllow], lang: policy.lang }
  const out = []
  for (const n of nodes) {
    if (!n.bounds) continue
    const [x1, y1, x2, y2] = n.bounds
    const box = [x1, y1, x2 - x1, y2 - y1]
    for (const text of [n.text, n.desc].filter(Boolean)) {
      for (const t of rawTokens(text, opts)) out.push({ kind: 'raw-code', token: t, text: text.slice(0, 120), box })
      if (/(…|\.\.\.)$/.test(text.trim()) && text.trim().length > 3) out.push({ kind: 'truncated', text: text.slice(0, 120), box })
    }
  }
  return out.slice(0, 45)
}

/** Adds findings of one shot to the verdict list, once per kind + text. */
export function addFindings(list, found, shot) {
  for (const f of found) {
    const id = `${f.kind}|${f.token || ''}|${f.text}`
    if (list.some((g) => `${g.kind}|${g.token || ''}|${g.text}` === id)) continue
    if (list.length >= 40) break
    list.push({ ...f, shot })
  }
  return list
}

/** One line per finding, for errors and summaries. */
export const describeFinding = (g) => (g.kind === 'raw-code' ? `raw code "${g.token}" in "${g.text}"` : `${g.kind}: "${g.text}"`)
