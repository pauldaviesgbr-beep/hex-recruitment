#!/usr/bin/env node
/**
 * emailsends:prove — every sendEmail(...) call in server code is AWAITED,
 * RETURNED, or handed to waitUntil(...). None is fired and left.
 *
 * WHY: a promise nobody waits for is cut off when a serverless function
 * returns. The founding-approval email ("you're in") was fired and left in
 * app/api/admin/approve-founding/route.ts; from August to 14 Dec 2026 it ran
 * ONCE (and failed mid-flight) across every approval. The approved employers
 * were admitted and never told, and nothing anywhere went red.
 *
 * The same was true one level down: lib/email.ts recorded each send in
 * email_log with a bare `void` insert, so a route that sent and then responded
 * lost its log row — the instrument undercounted exactly the sends that happen
 * last. So this also asserts that recordSend hands its write to waitUntil.
 *
 * WHAT IT CANNOT SEE, said plainly: a send reached through another name
 * (a helper that wraps sendEmail and is itself not awaited), or a fetch to an
 * email API route. It polices the one function every server send goes through,
 * and the helpers that call it are themselves walked as ordinary call sites.
 *
 * Self-checks, so a green run means something:
 *   - the classifier is run against inline fixtures first, including a bare
 *     send and a bare send with .catch, which must be FLAGGED (the controls
 *     live here, outside the population under change);
 *   - a zero-guard: it must find at least MIN_SITES call sites, or a broken
 *     walk would report a clean pass on nothing.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const DIRS = ['app', 'lib', 'emails']
const MIN_SITES = 20

let bad = 0
const check = (label, ok, detail = '') => {
  if (!ok) bad++
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? '  ' + detail : ''}`)
}

const stripComments = s =>
  s.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
   .replace(/(^|[^:'"`])\/\/.*$/gm, (m, p) => p + ' '.repeat(m.length - p.length))

/** For each sendEmail( call in `src`, return { line, ok, prefix }. */
function classify(src) {
  const code = stripComments(src)
  const out = []
  const re = /\bsendEmail\s*\(/g
  let m
  while ((m = re.exec(code))) {
    const before = code.slice(0, m.index)
    // A definition or import is not a call.
    if (/function\s+$/.test(before) || /import\s*\{[^}]*$/.test(before)) continue
    // The statement prefix: back to the last ; { } OR LINE BREAK. This codebase
    // omits semicolons, so without the line break the prefix runs into the
    // previous statement — and `return` + newline + `sendEmail(` would read as
    // returned when ASI makes it `return;` and leaves the send unawaited. A
    // multi-line `await\n sendEmail(` is therefore flagged too: the safe way
    // to be wrong, and the fix is to keep the keyword on the call's line.
    const stmt = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('}'), before.lastIndexOf('\n')) + 1)
    const prefix = stmt.replace(/\s+/g, ' ').trim()
    const ok =
      /(^|\s|\()await\s*(\(\s*)?$/.test(prefix) ||  // await sendEmail(  /  await (sendEmail(
      /(^|\s)return\s*$/.test(prefix) ||               // return sendEmail(
      /waitUntil\s*\(\s*$/.test(prefix) ||             // waitUntil(sendEmail(
      /=\s*await\s*$/.test(prefix)                      // const x = await sendEmail(
    out.push({ line: before.split('\n').length, ok, prefix: prefix.slice(-60) })
  }
  return out
}

console.log('the classifier, on inline fixtures (controls outside the population):')
const FIX = [
  ['bare send', 'export async function h() { sendEmail(a, b, c) }', false],
  ['bare send with .catch', 'export async function h() {\n  sendEmail(a, b, c).catch(() => {})\n}', false],
  ['assigned, not awaited', 'export async function h() { const p = sendEmail(a, b, c); }', false],
  ['return on the line before (ASI makes it return;)', 'export function h() {\n  return\n  sendEmail(a, b, c)\n}', false],
  ['void send','export async function h() { void sendEmail(a, b, c) }', false],
  ['awaited', 'export async function h() { await sendEmail(a, b, c) }', true],
  ['awaited into a const', 'export async function h() { const r = await sendEmail(a, b, c) }', true],
  ['returned', 'export function h() { return sendEmail(a, b, c) }', true],
  ['handed to waitUntil', 'export function h() { waitUntil(sendEmail(a, b, c).catch(() => {})) }', true],
  ['a comment mentioning sendEmail( is not a call', 'export function h() { /* sendEmail( */ return 1 }', null],
]
for (const [name, src, want] of FIX) {
  const r = classify(src)
  if (want === null) check(`fixture: ${name}`, r.length === 0, `found ${r.length}`)
  else check(`fixture: ${name} -> ${want ? 'accepted' : 'FLAGGED'}`, r.length === 1 && r[0].ok === want, JSON.stringify(r))
}

const files = []
const walk = d => {
  for (const n of readdirSync(d)) {
    const p = join(d, n)
    const st = statSync(p)
    if (st.isDirectory()) { if (n !== 'node_modules' && !n.startsWith('.')) walk(p) }
    else if (/\.(ts|tsx|mts|js|mjs)$/.test(n)) files.push(p)
  }
}
for (const d of DIRS) { try { walk(join(ROOT, d)) } catch {} }

console.log('\nevery sendEmail( call in app/, lib/ and emails/:')
let sites = 0
const offenders = []
for (const f of files) {
  const src = readFileSync(f, 'utf8')
  if (!src.includes('sendEmail')) continue
  for (const r of classify(src)) {
    sites++
    if (!r.ok) offenders.push(`${relative(ROOT, f).replace(/\\/g, '/')}:${r.line}  (…${r.prefix}sendEmail()`)
  }
}
check(`the walk found at least ${MIN_SITES} call sites (zero-guard)`, sites >= MIN_SITES, `${sites} found in ${files.length} files`)
check('no sendEmail( call is fired and left', offenders.length === 0, offenders.length ? `\n         ${offenders.join('\n         ')}` : `${sites} of ${sites} awaited, returned or waitUntil'd`)

console.log('\nthe log write inside lib/email.ts:')
const email = stripComments(readFileSync(join(ROOT, 'lib/email.ts'), 'utf8'))
const rs = email.slice(email.indexOf('function recordSend'), email.indexOf('function recordSend') + 1500)
check('recordSend exists', email.includes('function recordSend'))
check('recordSend hands its insert to waitUntil', /waitUntil\s*\(/.test(rs))
check('recordSend no longer fires a bare void insert', !/void\s+supabaseAdmin/.test(rs))
check("waitUntil is imported from '@vercel/functions'", /import\s*\{\s*waitUntil\s*\}\s*from\s*'@vercel\/functions'/.test(email))

console.log(bad ? `\n${bad} FAILED` : '\nall passed')
process.exitCode = bad ? 1 : 0
