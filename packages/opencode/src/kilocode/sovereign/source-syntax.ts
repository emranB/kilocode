import { parse, type ParserOptions } from "@babel/parser"
import path from "node:path"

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
