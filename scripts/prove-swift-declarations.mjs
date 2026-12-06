// npm run swiftdecl:prove
//
// NO DECLARATION IS MADE TWICE IN THE iOS APP TARGET.
//
// WHY IT EXISTS (6 Dec 2026): 4001f7d added `extension View { func cardRow() }`
// to ThriveNativeViews.swift, which already had one 100 lines higher. That is
// an "invalid redeclaration" and Swift will not compile it. Nothing on the
// Windows machine can compile Swift, every filesystem check in jobcards:prove
// passed, verify passed 63/63 on the merge — and iOS build #32 failed at
// "Build the app (unsigned)" on the macOS runner, a dispatch later.
//
// So this asks the one compile question that needs no compiler: is any
// top-level type, or any member of a type or extension (keyed on name +
// argument labels), declared more than once across the target's files?
// Overloads with different labels are legal and are NOT flagged.
//
// IT IS A TEXT SCAN, NOT A PARSER. Comments and string literals are blanked
// first. It can miss a duplicate written in an unusual shape; it is here to
// catch the ordinary one, and it carries two controls so it cannot pass on
// nothing:
//   - a built-in sample with a planted duplicate must be caught;
//   - the real target must yield hundreds of declarations, including the
//     one cardRow() exactly once (a scan that matched nothing would say "0").
//
// Filesystem only: runs everywhere, exit 1 on any failure.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TARGET = path.join(ROOT, 'ios', 'App', 'App')

/** files: { name: source } -> Map(key -> ["file:line", ...]) */
export function scanDeclarations(files) {
  const seen = new Map()
  for (const [f, raw] of Object.entries(files)) {
    const src = raw.replace(/\r\n/g, '\n')
      .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
      .replace(/\/\/.*$/gm, '')
      .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    const stack = []
    let depth = 0
    src.split('\n').forEach((line, i) => {
      const owner = stack.filter(Boolean).join('.') || '<top>'
      const typ = line.match(/^\s*(?:@\w+\s+)*(?:public |private |fileprivate |final )*(struct|enum|class|extension|protocol)\s+(\w+)/)
      const fn = line.match(/^\s*(?:@\w+(?:\([^)]*\))?\s+)*(?:public |private |fileprivate |static |override |mutating |final )*func\s+(\w+)\s*(?:<[^>]*>)?\(([^)]*)\)/)
      let key = null
      if (typ && typ[1] !== 'extension') key = `${owner} type ${typ[2]}`
      else if (fn) key = `${owner} func ${fn[1]}(${fn[2].split(',').map(p => p.trim().split(/[\s:]/)[0]).join(':')})`
      if (key) { if (!seen.has(key)) seen.set(key, []); seen.get(key).push(`${f}:${i + 1}`) }
      for (const ch of line) {
        if (ch === '{') {
          depth++
          stack.push(typ && stack.length === depth - 1 ? (typ[1] === 'extension' ? 'ext:' + typ[2] : typ[2]) : null)
        } else if (ch === '}') { depth--; stack.pop() }
      }
    })
  }
  return seen
}
const duplicates = seen => [...seen].filter(([, where]) => where.length > 1)

let failed = 0
const check = (name, pass, detail = '') => {
  if (!pass) failed++
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`)
}

// 1. Control: a planted duplicate is caught; a legal overload is not.
const sample = {
  'A.swift': 'extension View {\n    func cardRow() -> some View { self }\n    func pad(_ on: Bool) -> some View { self }\n}\n',
  'B.swift': '// func cardRow() in a comment does not count\nextension View {\n    func cardRow() -> some View { self }\n    func pad(by n: Int) -> some View { self }\n}\nstruct Card {}\n',
}
const sd = duplicates(scanDeclarations(sample))
check('control: a planted duplicate across two files is caught',
  sd.length === 1 && sd[0][0] === 'ext:View func cardRow()', JSON.stringify(sd.map(d => d[0])))

// 2. The real target.
const names = fs.readdirSync(TARGET).filter(f => f.endsWith('.swift'))
const files = Object.fromEntries(names.map(f => [f, fs.readFileSync(path.join(TARGET, f), 'utf8')]))
const seen = scanDeclarations(files)
console.log(`      scanned ${names.length} files, ${seen.size} distinct declarations`)
// 240 types and functions on 6 Dec 2026 (vars are not keyed). The floor
// only has to tell a real scan from one that read nothing.
check('zero-guard: the scan reads the target (>= 10 files, >= 150 declarations)',
  names.length >= 10 && seen.size >= 150, `${names.length} files, ${seen.size}`)
check('zero-guard: it sees the one View.cardRow()',
  (seen.get('ext:View func cardRow()') || []).length === 1, (seen.get('ext:View func cardRow()') || []).join(', ') || 'not found')
const dup = duplicates(seen)
check('no declaration is made twice in the app target', dup.length === 0,
  dup.map(([k, w]) => `${k} at ${w.join(' and ')}`).join('; '))

console.log(failed ? `\n${failed} failed` : '\nall passed')
process.exitCode = failed ? 1 : 0
