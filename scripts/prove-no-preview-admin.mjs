#!/usr/bin/env node
// THE PREVIEW-ONLY ADMIN MUST BE GONE BEFORE ANY MERGE.
//
// Admin round 1 (7 Dec 2026) added a second admin address that works only on
// preview deployments, so the new admin pages could be driven as the Thrive
// Test Employer instead of as Paul. Paul's condition: remove it before any
// merge, and have a check that asserts it's gone. This is that check.
//
// It fails while ANY source file under app/, lib/, components/ or
// middleware.ts mentions the preview admin, and it runs only in the full
// `npm run verify` (marked slow), so pushes still work while the branch needs
// it and the pre-merge run is red until it is removed.
//
// Positive control first, outside the change: the detector must flag a string
// that carries the marker and pass one that doesn't, or a clean result means
// nothing.

import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const MARKERS = ['NEXT_PUBLIC_PREVIEW_ADMIN_EMAIL', 'PREVIEW_ADMIN_EMAIL']
const carries = (s) => MARKERS.some(m => s.includes(m))

let failed = 0
const check = (ok, label) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); if (!ok) failed++ }

// Positive control.
check(carries("process.env.NEXT_PUBLIC_PREVIEW_ADMIN_EMAIL || ''") === true, 'control: the detector flags a line that carries the marker')
check(carries("export const ADMIN_EMAILS = ['paul@thrivecareer.co.uk']") === false, 'control: the detector passes a line without it')

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) out.push(p)
  }
  return out
}

const files = [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'lib')), ...walk(join(ROOT, 'components')), join(ROOT, 'middleware.ts')]
check(files.length > 200, `scanned ${files.length} source files (more than 200, so the walk is looking at the tree)`)
const hits = files.filter(f => { try { return carries(readFileSync(f, 'utf8')) } catch { return false } })
check(hits.length === 0, hits.length === 0
  ? 'no source file mentions the preview admin'
  : `THE PREVIEW ADMIN IS STILL IN THE CODE: ${hits.map(f => relative(ROOT, f)).join(', ')} — remove it (and the Vercel Preview variable) before merging`)

if (failed) { console.log(`\n${failed} failed`); process.exitCode = 1 }
else console.log('\nall passed')
