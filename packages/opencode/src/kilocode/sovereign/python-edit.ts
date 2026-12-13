import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { requestsPublicTest } from "./edit-build"

const diagnostic = `
import ast, json, sys
before, after = json.load(sys.stdin)
def checked_tree(source):
    tree = ast.parse(source)
    compile(tree, "<source>", "exec", dont_inherit=True)
    return tree
try:
    candidate = checked_tree(after)
except SyntaxError as error:
    try:
        checked_tree(before)
    except SyntaxError:
        pass
    else:
        print(f"{error.msg} at line {error.lineno}", end="")
else:
    try:
        previous = checked_tree(before)
    except SyntaxError:
        pass
    else:
        if any(isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) for node in previous.body) and all(
            isinstance(node, (ast.Import, ast.ImportFrom)) or isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str)
            for node in candidate.body
        ):
            print("module-fragment", end="")
`

// For an explicitly verified repair or a delegated worker edit, preserve a
// previously parseable Python source. The isolated system parser only receives
// strings and never imports the project. Existing syntax errors can still be
// repaired in multiple edits.
export async function checkPythonRepair(file: string, before: string, after: string, messages: MessageV2.WithParts[], worker = false) {
  if (process.platform !== "linux" || path.extname(file) !== ".py" || before === after ||
    before.length > 1_048_576 || after.length > 1_048_576) return
  const user = messages.findLast(message => message.info.role === "user")
  if (!worker && !user?.parts.some(part => part.type === "text" && !part.synthetic && !part.ignored && requestsPublicTest(part.text))) return
  const result = await (async () => {
    try {
      const proc = Bun.spawn(["/usr/bin/python3", "-I", "-S", "-c", diagnostic], {
        cwd: "/", env: {}, stdin: new Blob([JSON.stringify([before, after])]), stdout: "pipe", stderr: "ignore",
        signal: AbortSignal.timeout(5000),
      })
      const [output, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      if (code === 0) return output
    } catch {
      // Installing a Python interpreter is optional. Native project checks remain authoritative.
    }
  })()
  if (result === "module-fragment" && user?.parts.some(part => part.type === "text" && /\b(?:remove|delete|extract)\b/i.test(part.text))) return
  if (result === "module-fragment") throw new Error("Proposed complete Python source contains only imports or a docstring and drops all existing definitions. Supply the complete implementation.")
  if (result) throw new Error("Proposed change introduces a Python syntax error in " + file + ": " + result +
    ". The current file is unchanged. Read the enclosing block and preserve its indentation and structure.")
}
