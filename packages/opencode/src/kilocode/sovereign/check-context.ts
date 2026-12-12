import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"

export type CheckFault = { check: string; detail: string; file: string; line: number; outer?: {file: string; line: number}; requirement?: string; parser?: {source: string; caret: string}; endOfInput?: boolean; checkpoint?: string }

// Capture the first public check's actual error and subsequent workspace frame.
// Do not open stack paths. A provider only gets source already returned by a native read.
export function checkFault(check: string, output: string, root: string, checkpoint?: string, command?: string): CheckFault | undefined {
  const lines = output.split(/\r?\n/).map(line => line.startsWith("# ") && !line.startsWith("# Subtest:") ? line.slice(2) : line)
  const prefix = command?.match(/^npm\s+(?:--prefix|-C)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s+/i)
  const directory = prefix ? path.resolve(root, prefix[1] ?? prefix[2] ?? prefix[3]) : root
  for (const [offset, line] of lines.entries()) {
    const location = line.match(/^\s*╭─\[\s*(.+?):(\d+):(\d+)\s*\]/)
    const headline = lines[offset - 1]?.trim()
    if (!location || !headline || offset === 0) continue
    const file = path.relative(root, path.resolve(directory, location[1])).replaceAll("\\", "/")
    if (!file || file === ".." || file.startsWith("../") || path.isAbsolute(file)) continue
    const row = Number(location[2])
    const column = Number(location[3])
    if (!row || !column) continue
    const text = lines.slice(offset + 1, offset + 8).find(item => item.split("│")[0].trim() === String(row))
    if (!text?.includes("│")) continue
    const source = text.slice(text.indexOf("│") + 2).slice(0, 240)
    return { check, detail: headline.replace(/^\[[^\]]+\]\s*/, ""), file, line: row, checkpoint,
      parser: { source, caret: " ".repeat(Math.min(240, column - 1)) + "^" } }
  }
  const index = lines.findIndex(line => /^\s*(?:error:\s*\S|(?:\w*Error|Exception)(?:\s+\[[\w.-]+\])?:\s+\S|(?:locator|page)\.\w+:\s+\S)/i.test(line))
  if (index < 0) return
  const block = []
  for (const line of lines.slice(index, index + 36)) {
    if (/^\s*(?:\.\.\.\s*$|# Subtest:|(?:not )?ok \d+\b)/.test(line)) break
    block.push(line)
  }
  const detail = block[0].trim()
  let comparison = block.filter(s => /^\s*(?:expected:|actual:)/i.test(s)).slice(0, 2).map(s => s.trim())
  const diffIndex = block.findIndex(s => /^\s*\+ actual - expected\s*$/.test(s))
  if (diffIndex >= 0) {
    // Node TAP omits collection types from empty YAML fields. Its signed diff
    // retains both the type and value, including [] versus {} or an empty string.
    const diff: Record<string,string[]> = {"+": [], "-": []}
    for (const line of block.slice(diffIndex + 1)) {
      if (!line.trim()) continue
      const token = line.match(/^\s*([+-])\s+(.*)$/)
      if (!token) break
      diff[token[1]].push(token[2].trim())
    }
    if (diff["+"].length && diff["-"].length)
      comparison = ["actual: " + diff["+"].join(" ").slice(0,120), "expected: " + diff["-"].join(" ").slice(0,120)]
  }
  const assertion = comparison.length > 0 || block.some(s => /AssertionError|ERR_ASSERTION/.test(s))
  const joined = /^\s*error:\s*[|>][-+]?$/.test(detail)
    ? block.slice(1).filter(s => s.trim() && !/^\s*\+ actual - expected\s*$/.test(s)).slice(0,diffIndex >= 0 ? 1 : 2).map(s => s.trim()).join(" ") : detail
  const requirement = lines.slice(0, index).findLast(s => /^\s*not ok \d+\s+-/.test(s))?.replace(/^\s*not ok \d+\s+-\s*/, "").slice(0,160)
  // Compilers can put their workspace location, source and caret *before*
  // the error; the following stack may contain exclusively runtime internals.
  const syntax = /^(?:SyntaxError|ParseError)(?:\s+\[[^\]]+\])?:/.test(detail)
  const endOfInput = syntax && /unexpected end of input/i.test(detail)
  if (/^(?:\w*Error|Exception)(?:\s+\[[^\]]+\])?:/.test(detail)) {
    for (let n=index-1; n>=Math.max(0,index-6); n--) {
      const header=lines[n].trim().match(/^((?:file:\/\/\/|[A-Za-z]:[\\/]|\/|\.{1,2}\/).+?):(\d+)(?::\d+)?$/)
      if (!header) continue
      const caret = n + 2 < index && /^\s*\^+\s*$/.test(lines[n+2])
      // At EOF Node can print the final source line followed by an empty
      // indicator line. A trailing newline instead leaves both lines empty.
      const eofFrame = endOfInput && index - n <= 4 && lines.slice(n+2, index).every(s => !s.trim())
      if (!caret && !eofFrame) continue
      let file=header[1]
      if (file.startsWith("file:")) { try { file=fileURLToPath(file) } catch { continue } }
      file=path.relative(root,path.resolve(root,file)).replaceAll("\\","/")
      if (!file || file===".." || file.startsWith("../") || path.isAbsolute(file)) continue
      return {check,detail,file,line:Number(header[2]),checkpoint,
        ...(syntax && caret && {parser:{source:lines[n+1].slice(0,240),caret:lines[n+2].slice(0,240)}}),
        ...(endOfInput && {endOfInput:true})}
    }
  }
  let result: CheckFault | undefined
  for (const line of block.slice(1)) {
    const frame = line.match(/(?:^|\s|\()((?:file:\/\/\/|[A-Za-z]:[\\/]|\/|\.{1,2}\/)[^()\n]*?):(\d+):\d+\)?\s*\{?\s*$/)
    if (!frame) continue
    let src = frame[1]
    if (src.startsWith("file:")) {
      try { src = fileURLToPath(src) } catch { continue }
    }
    const file = path.relative(root, path.resolve(root, src)).replaceAll("\\", "/")
    if (!file || file === ".." || file.startsWith("../") || path.isAbsolute(file)) continue
    const site = {file, line: Number(frame[2])}
    if (!result) result = { check, detail: [joined, ...comparison].join(" ").slice(0, 320), ...site, requirement, checkpoint }
    else if (assertion && (site.file !== result.file || site.line !== result.line)) { result.outer = site; break }
  }
  return result
}

type Read = { lines: Map<number, string>; checkpoint?: string; approved?: boolean; complete?: boolean; overlaps: number; fullyRepeated: boolean }

export function checkCalls(file:string, lines:Map<number,string>, window:[number,string][], includeHelpers:boolean) {
  let calls = window.map(([,text]) => text).join("\n")
  const helpers: [number,string][] = []
  if (includeHelpers) {
    for (const [n,text] of lines) {
      const decl = text.match(/^\s*(?:async\s+)?function\s+(\w+)\s*\(/)
      if (!decl || !new RegExp("\\b" + decl[1] + "\\s*\\(").test(calls)) continue
      const body = [text, lines.get(n+1) ?? "", lines.get(n+2) ?? ""]
      calls += "\n" + body.join("\n")
      body.forEach((s,i) => helpers.push([n+i,s]))
    }
  }
  const imports = [...lines].flatMap(([n,s]) => {
    const match = s.match(/^\s*import\s+\{\s*([^}]+)\}\s+from\s+["'](\.[^"']+)["']/)
    if (!match) return []
    return match[1].split(",").flatMap(item => {
      const [name,alias] = item.trim().split(/\s+as\s+/)
      return /^\w+$/.test(name) && /^\w+$/.test(alias ?? name) && new RegExp("\\b" + (alias ?? name) + "\\s*\\(").test(calls)
        ? [{name,n,file:path.posix.normalize(path.posix.join(path.posix.dirname(file),match[2]))}] : []
    })
  })
  return {helpers,imports}
}

function matchingSource(reads: Map<string, Read>, file: string, site: string, candidate: string, detail: string) {
  const literals = [...site.matchAll(/["']([^"'\n]{3,90})["']/g)].map(m => m[1].replace(/\/$/, ""))
  const numbers = new Set(detail.match(/\b\d+\b/g) ?? [])
  const result: string[] = []
  for (const [name, read] of [...reads].reverse()) {
    if (name === file || read.checkpoint !== candidate || read.approved || /\.(?:md|txt|rst)$/i.test(name)) continue
    const entries = [...read.lines].sort((a,b) => a[0]-b[0])
    const branches = entries.filter(([,s]) => /^\s*(?:if\s*\(|(?:else\s+)?if\s|case\s)/.test(s) && literals.some(l => s.includes(l))).slice(0,3)
    for (const [line, text] of branches) {
      result.push(name + ":" + line + " " + text.trim())
      const indent = text.search(/\S/)
      const body = entries.filter(([n]) => n > line)
      const end = body.findIndex(([,s]) => s.trim() && s.search(/\S/) <= indent)
      const operations = body.slice(0,end < 0 ? 24 : end).filter(([,s]) =>
        /\bawait\s+[\w$.]+\s*\(|\.\w+\([^)]*=>/.test(s) ||
        (/\breturn\b/.test(s) && (s.match(/\b\d+\b/g) ?? []).some(n => numbers.has(n))))
      for (const [n,s] of operations.slice(0,5)) result.push(n + ": " + s.trim())
    }
    if (result.length) break
  }
  return result
}
export function checkContext() {
  const reads = new Map<string, Read>()
  const confirmed = new Map<string, Read>()
  let failure: CheckFault | undefined
  let failedCheck: { name: string; checkpoint?: string } | undefined
  return {
    confirmedContent(file: string, content: string, checkpoint?: string) {
      if (!checkpoint || content.length > 500000) return
      if (confirmed.get(file)?.checkpoint === checkpoint) return
      const lines = new Map(content.replace(/^\uFEFF/, "").split(/\r?\n/).slice(0,1600).map((s,i) => [i+1,s.slice(0,320)] as const))
      confirmed.delete(file)
      confirmed.set(file,{lines,checkpoint,overlaps:0,fullyRepeated:false})
      if (confirmed.size > 6) confirmed.delete(confirmed.keys().next().value!)
    },
    parserCheck(checkpoint?:string) { return checkpoint && failure?.checkpoint===checkpoint && failure.parser ? failure.check : undefined },
    parserEdit(checkpoint?: string, attempted?: { file: string; before: string; after: string }) {
      if (!checkpoint || failure?.checkpoint !== checkpoint || !failure.parser) return
      const { file, line, parser } = failure
      const read = reads.get(file)
      if (read?.checkpoint !== checkpoint || !read.complete || read.lines.get(line) !== parser.source) return
      // Only propose the model's own rejected edit at the exact parser line. A repeated
      // static import with identical bindings can also be diagnosed on the first read.
      const duplicateImport = /^SyntaxError: Identifier .+ has already been declared/.test(failure.detail) &&
        /^import\s+(?:type\s+)?(?:\{[^{}]*\}|[\w$]+(?:\s*,\s*\{[^{}]*\})?|\*\s+as\s+[\w$]+)\s+from\s+["'][^"']+["'];?\s*$/.test(parser.source) &&
        [...read.lines].some(([n, text]) => n < line && text === parser.source)
      const edit = attempted?.file === file && attempted.before === parser.source ? attempted
        : duplicateImport ? { before: parser.source, after: "" } : undefined
      if (!edit || edit.before === edit.after || edit.after.length > 240) return
      const source = Array.from({length: read.lines.size}, (_, i) => read.lines.get(i + 1)).join("\n")
      if (source.indexOf(edit.before) === source.lastIndexOf(edit.before)) return
      for (let width = 2; width <= 4; width++) {
        for (let above = 0; above < width; above++) {
          const start = line - above
          const nearby = Array.from({length: width}, (_, i) => read.lines.get(start + i))
          if (nearby.some(text => text === undefined)) continue
          const oldString = nearby.join("\n")
          if (oldString.length > 640 || source.indexOf(oldString) !== source.lastIndexOf(oldString)) continue
          nearby[above] = edit.after
          return { filePath: file, oldString, newString: nearby.join("\n"), replaceAll: false }
        }
      }
    },
    tested(checkpoint?: string) { return !!checkpoint && failedCheck?.checkpoint === checkpoint },
    record(name: string, passed: boolean, value?: CheckFault, checkpoint = value?.checkpoint) {
      // Some real checks have no local stack frame. Keep their tested boundary
      // independently from the optional parser or assertion location.
      if (!passed || failedCheck?.name === name) {
        failedCheck = passed ? undefined : { name, checkpoint }
        failure = value
      }
    },
    redundant(file: string, checkpoint?: string) {
      const read = reads.get(file)
      return !!checkpoint && read?.checkpoint === checkpoint && read.overlaps > 0
    },
    fullyRepeated(file: string, checkpoint?: string) {
      const read = reads.get(file)
      return !!checkpoint && read?.checkpoint === checkpoint && read.fullyRepeated
    },
    observe(file: string, text: string, checkpoint?: string, digest?: string) {
      const start = text.indexOf("<content>")
      if (!text.includes("<type>file</type>") || start < 0) return
      const end = text.indexOf("\n</content>", start)
      const content = text.slice(start + 9, end < 0 ? undefined : end)
      const old = reads.get(file)
      const lines = old && old.checkpoint === checkpoint ? old.lines : new Map<number, string>()
      let same = 0, count = 0
      let contiguous = true
      const raw: string[] = []
      for (const match of content.matchAll(/^(\d+): (.*)$/gm)) {
        const n = Number(match[1])
        count++
        contiguous &&= n === count && match[2].length <= 320
        if (lines.get(n) === match[2].slice(0,320)) same++
        if (digest) raw[n-1] = match[2]
        lines.set(n, match[2].slice(0, 320))
        if (lines.size > 1600) lines.delete(lines.keys().next().value!)
      }
      reads.delete(file)
      // Older read receipts put the footer just inside the content wrapper.
      const footer = end < 0 ? "" : text.slice(end + "\n</content>".length)
      const total = (footer.match(/^\s*\(End of file - total (\d+) lines\)(?:\n|$)/) ??
        content.match(/^\(End of file - total (\d+) lines\)\s*$/m))?.[1]
      const approved = !!digest && !!total && count === Number(total) && raw.length === count &&
        ["\n","\r\n"].some(sep => ["",sep].some(end => createHash("sha256").update(raw.join(sep) + end).digest("hex") === digest))
      const complete = !!total && contiguous && Number(total) === count && count === lines.size
      reads.set(file, {lines, checkpoint, complete: complete || (old?.complete && old.checkpoint === checkpoint), approved: approved || (old?.approved && old.checkpoint === checkpoint),
        fullyRepeated: count > 0 && count === same,
        overlaps: count > 0 && same / count >= 0.95 ? (old?.overlaps ?? 0) + 1 : 0})
      if (reads.size > 12) reads.delete(reads.keys().next().value!)
    },
    render(candidate: string | undefined, limit: number) {
      if (!failure || !candidate || !failure.checkpoint || (failure.checkpoint !== candidate && !failure.outer)) return ""
      const { file, line, check, detail } = failure
      const out = ["Public check " + check + " at " + failure.checkpoint + ": " + detail]
      if (failure.checkpoint !== candidate) out.push("Earlier check; the current checkpoint " + candidate + " requires verification.")
      if (failure.parser) {
        out.push("Reported source " + file + ":" + line, failure.parser.source, failure.parser.caret)
        const read = reads.get(file)
        if (read?.checkpoint === candidate && read.lines.has(line)) {
          out.push("Use the observed source near this error to make a focused correction, then rerun the failed check.")
          for (let n = Math.max(1, line - 4); n <= line + 3; n++) {
            const source = read.lines.get(n)
            if (source !== undefined) out.push(n + ": " + source)
          }
        } else {
          out.push("Inspect this exact location and the latest edit boundary. Make a small exact correction, then rerun the failed check.")
        }
        return out.join("\n").slice(0,limit)
      }
      const caller = reads.get(file)
      if (failure.requirement) out.push("Failing public requirement: " + failure.requirement)
      if (failure.outer) {
        const outer = failure.outer
        const read = reads.get(outer.file)
        const use = (read?.approved || read?.checkpoint === candidate) && read.lines.get(outer.line)
        out.push("Outer public call " + outer.file + ":" + outer.line + (use ? " — " + use.trim() : ". Read this call as well as the assertion."))
        if (use) {
          const matches = matchingSource(reads, outer.file, use, candidate, detail)
          if (matches.length) out.push("Current implementation lines matching public call literals:", ...matches)
        }
      }
      const site = caller?.lines.get(line)
      if (!site || (!caller?.approved && caller?.checkpoint !== candidate)) {
        out.push("Read the public caller at " + file + ":" + line + " (offset " + Math.max(1, line - 5) + ", limit 12). Compare its use with the implementation.")
        return out.join("\n").slice(0, limit)
      }
      const nearby = [...caller.lines].filter(([n]) => n >= line - 3 && n <= line).sort((a,b) => a[0]-b[0])
      const window = failure.requirement && !failure.outer
        ? [...caller.lines].filter(([n]) => n >= line - 4 && n <= line).sort((a,b) => a[0]-b[0]) : nearby
      const {helpers,imports} = checkCalls(file,caller.lines,window,Boolean(failure.requirement && !failure.outer))
      const local = helpers.map(([n,s]) => n + ": " + s.trim())
      const imported = imports[0]
      out.push("Caller " + file + ":" + line + "\n" + window.slice(failure.requirement && !failure.outer ? -5 : -3).map(([n,s]) => n + ": " + s.trim()).join("\n"))
      if (imported && local.length) out.push("Public helper:", ...local.slice(0,3))
      if (imported) {
        const read = reads.get(imported.file)
        const source = read?.checkpoint === candidate ? read : confirmed.get(imported.file)
        const entries = source?.checkpoint === candidate ? [...source.lines].sort((a,b) => a[0]-b[0]) : []
        const start = entries.findIndex(([,s]) => /\b(?:export|function|class|const)\b/.test(s) &&
          new RegExp("\\b" + imported.name + "\\b").test(s) && !/^\s*import\b/.test(s))
        out.push("Implementation " + imported.file + " (" + imported.name + ")")
        if (start >= 0) {
          const [n, signature] = entries[start]
          const indent = signature.length - signature.trimStart().length
          const following = entries.slice(start + 1)
          const end = following.findIndex(([,s]) => s.trimStart().startsWith("}") && s.length - s.trimStart().length <= indent)
          const returns = following.slice(0, end < 0 ? undefined : end).filter(([,s]) => /^\s*return\b/.test(s))
          out.push(n + ": " + signature.trim())
          if (local.length) {
            const body = following.slice(0, end < 0 ? undefined : end)
            for (const [callLine,call] of body) {
              const bare = call.match(/^\s*(\w+)\s*\([^;]*\);\s*$/)
              if (!bare) continue
              const definition = body.findIndex(([,s]) =>
                new RegExp("\\b(?:async\\s+function\\s+" + bare[1] + "\\b|(?:const|let)\\s+" + bare[1] + "\\s*=\\s*async\\b)").test(s))
              if (definition < 0) continue
              const nearby = body.slice(definition, definition+8).filter(([,s],i) => i===0 || /\bawait\b|^\s*\w+\s*=/.test(s))
              out.push(...nearby.slice(0,5).map(([n,s]) => n + ": " + s.trim()), callLine + ": " + call.trim())
              break
            }
          }
          out.push(...returns.slice(-2).map(([n,s]) => n + ": " + s.trim()))
        } else out.push("Read its current definition and return value at this checkpoint.")
        for (const [doc, read] of reads) {
          if (!/\.(?:md|rst|txt)$/i.test(doc)) continue
          const contract = [...read.lines].find(([,s]) => s.includes(imported.name))
          if (contract) {
            out.push("Project instruction previously read from " + doc + ":" + contract[0] + " — " + contract[1].trim())
            break
          }
        }
      }
      return out.join("\n").slice(0, limit)
    },
  }
}
