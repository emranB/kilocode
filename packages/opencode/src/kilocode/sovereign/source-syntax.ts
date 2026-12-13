import { parse, type ParserOptions } from "@babel/parser"
import path from "node:path"
import { structuredPatch } from "diff"

const modes: Record<string, ParserOptions | undefined> = {
  ".jsx": { sourceType: "unambiguous", plugins: ["jsx"] },
  ".tsx": { sourceType: "unambiguous", plugins: ["jsx", "typescript"] },
  ".mjs": { sourceType: "module" },
  ".cjs": { sourceType: "commonjs" },
  ".js": { sourceType: "unambiguous", plugins: ["jsx"] },
}
const structural = new Set([
  "IllegalReturn",
  "IllegalBreakContinue",
  "UnexpectedImportExport",
  "UnexpectedReservedWord",
  "AwaitNotInAsyncContext",
  "YieldNotInGeneratorFunction",
  "UnterminatedString",
  "UnterminatedTemplate",
  "UnterminatedComment",
])

// Parsing never resolves imports, runs project configuration, or executes source.
function diagnostic(source: string, options: ParserOptions) {
  try {
    parse(source, options)
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err
    return err
  }
}

// Draft coordinates (including EOF) never select saved lines. Accept a single
// replacement hunk only when its original text is unique and transplanting
// that hunk alone parses in the saved context. Ignore independent additions
// and deletions, which belong only to the unpublished draft.
export function replacementRegion(file: string, saved: string, draft: string) {
  const options = modes[path.extname(file).toLowerCase()]
  if (!options || saved.length > 4096 || draft.length > 32000) return
  const lines = saved.split("\n")
  const proposed = draft.replaceAll("\r\n", "\n").replace(/\n$/, "")
  const patch = structuredPatch("", "", saved + "\n", proposed + "\n", "", "", {
    context: 0, maxEditLength: 512, timeout: 50,
  })
  const replacements = patch?.hunks.filter(hunk => hunk.oldLines && hunk.newLines)
  if (replacements?.length !== 1) return
  const { oldStart, oldLines, newStart, newLines } = replacements[0]
  if (oldLines > 40 || oldLines >= lines.length) return
  const start = oldStart - 1
  const end = start + oldLines
  const anchor = lines.slice(start, end).join("\n")
  const block = "\n" + anchor + "\n"
  const source = "\n" + saved + "\n"
  if (!anchor.trim() || source.indexOf(block) !== source.lastIndexOf(block)) return
  const inserted = proposed.split("\n").slice(newStart - 1, newStart - 1 + newLines)
  const isolated = [...lines.slice(0, start), ...inserted, ...lines.slice(end)].join("\n")
  if (diagnostic(saved, options) || diagnostic(isolated, options)) return
  return { startLine: oldStart, endLine: end }
}

export function checkSyntax(file: string, before: string, after: string) {
  const ext = path.extname(file).toLowerCase()
  const options = modes[ext]
  if (!options || before === after) return
  // Plain .js can be either a module or a CommonJS wrapper. Accept either
  // grammar without reading project configuration or making a package-type guess.
  function inspect(source: string) {
    const issue = diagnostic(source, options!)
    if (issue && ext === ".js" && !diagnostic(source, { ...options, sourceType: "commonjs" })) return
    return issue
  }
  const fault = inspect(after)
  if (!fault) return
  const jsx = "syntaxPlugin" in fault && fault.syntaxPlugin === "jsx"
  const duplicateBinding = ext !== ".tsx" && "reasonCode" in fault && fault.reasonCode === "VarRedeclaration"
  if (!jsx && !duplicateBinding) {
    if (ext === ".jsx" || ext === ".tsx" || !("reasonCode" in fault) || typeof fault.reasonCode !== "string") return
    // A new language feature may require a project-specific parser. Only block
    // structural errors such as a stray delimiter or a keyword in the wrong scope.
    if (!structural.has(fault.reasonCode)) {
      if (fault.reasonCode !== "UnexpectedToken" || !("pos" in fault) || typeof fault.pos !== "number") return
      const remaining = after.slice(fault.pos)
      // An extra closing brace can parse on its own. The parser sometimes
      // reports the following clause as the first token outside its statement.
      // A statement keyword can also expose an unfinished expression on the preceding line.
      const misplacedClause = /^(?:if|else|catch|finally|case|default)(?![$\p{ID_Continue}\\\u200c\u200d])/u.test(remaining)
      if (remaining && ![")", "]", "}"].includes(remaining[0]) && !misplacedClause) return
    }
  }
  if (inspect(before)) return
  const scope = jsx ? "JSX" : "JavaScript"
  const advice = duplicateBinding
    ? "Keep declarations in the same scope distinct."
    : (jsx ? "Check the selected source and preserve surrounding tags." : "Check the enclosing function and matching delimiters.") +
      " To replace one line, use the same startLine and endLine."
  throw new Error(`Proposed change would break ${scope} in ${file}: ${fault.message} The file was not changed. ${advice}`)
}
