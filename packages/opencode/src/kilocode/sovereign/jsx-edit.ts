import { parse, type ParserOptions } from "@babel/parser"
import path from "node:path"

export function checkJsxEdit(file: string, before: string, after: string) {
  const extension = path.extname(file).toLowerCase()
  if ((extension !== ".jsx" && extension !== ".tsx") || before === after) return
  const options: ParserOptions = {
    sourceType: "unambiguous",
    plugins: extension === ".tsx" ? ["jsx", "typescript"] : ["jsx"],
  }
  // Parsing never resolves imports, runs project configuration, or executes source.
  function diagnostic(source: string) {
    try {
      parse(source, options)
    } catch (err) {
      if (!(err instanceof SyntaxError)) throw err
      return err
    }
  }
  const fault = diagnostic(after)
  if (!fault || !("syntaxPlugin" in fault) || fault.syntaxPlugin !== "jsx" || diagnostic(before)) return
  throw new Error(
    `Proposed change would break JSX in ${file}: ${fault.message} The file was not changed. Check the selected source and preserve surrounding tags. To replace one line, use the same startLine and endLine.`,
  )
}
