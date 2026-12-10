import { captureFile } from "./worker-checkpoint"
import { publicUnitLocations } from "./edit-build"
import { inspectPython } from "./python-inspect"
import { sqliteModule } from "./sqlite-contract"

// An uncaught failure in a statement proves that earlier direct assertions in
// that same statement list completed. Crossing a branch, exception handler,
// nested function or loop boundary based on line order would not prove that.
const inspect = `
import ast, json, sys
data = json.load(sys.stdin)
tree = ast.parse(data["source"])
result = {}

def at_site(stmt, line):
    if stmt.lineno == stmt.end_lineno == line:
        return True
    # A traceback can point inside a multiline expression. Compound statements
    # span entire suites, so their ranges cannot identify the stopped statement.
    return stmt.lineno <= line <= stmt.end_lineno and isinstance(
        stmt, (ast.Expr, ast.Assign, ast.AnnAssign, ast.AugAssign, ast.Assert, ast.Raise, ast.Return))

for name, site in data["locations"].items():
    method = name.split(" (")[0]
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)) or fn.name != method or not fn.lineno < site["line"] <= fn.end_lineno:
            continue
        for node in ast.walk(fn):
            for _, body in ast.iter_fields(node):
                if not isinstance(body, list) or not body or not all(isinstance(s, ast.stmt) for s in body):
                    continue
                stops = [i for i,s in enumerate(body) if at_site(s, site["line"])]
                if len(stops) != 1:
                    continue
                assertions = [s for s in body if (
                    isinstance(s, ast.Assert) or isinstance(s, ast.Expr) and isinstance(s.value, ast.Call)
                    and isinstance(s.value.func, ast.Attribute) and s.value.func.attr.startswith("assert")
                    and isinstance(s.value.func.value, ast.Name) and s.value.func.value.id == "self")]
                # Later assertions in a loop may have run on an earlier iteration.
                in_loop = any(isinstance(n, (ast.For, ast.AsyncFor, ast.While))
                    and n.lineno <= site["line"] <= n.end_lineno for n in ast.walk(fn))
                result[name] = {
                    "completed": [s.lineno for s in assertions if s.end_lineno < site["line"]][-256:],
                    "stoppedBefore": [] if in_loop else [s.lineno for s in assertions if s.lineno > site["line"]],
                }
print(json.dumps(result))
`

export async function checkedUnitLocations(stage: string, root: string, command: string, output: string, pins: Record<string, string>) {
  const module = sqliteModule(command)
  const file = module && module.replaceAll(".", "/") + ".py"
  if (!file || !Object.hasOwn(pins, file)) return
  const caller = await captureFile(stage, file, false).catch(() => undefined)
  if (!caller?.content || caller.file?.sha !== pins[file] || caller.content.length > 64000) return
  const locations = publicUnitLocations(root, output, pins, {file, lines: caller.content.split(/\r?\n/)})
  if (!locations) return
  const rows = await inspectPython(inspect, {source: caller.content, locations})
  for (const [name, location] of Object.entries(locations)) {
    // The command and caller were verified even when the AST proves no completed assertions.
    const row = rows?.[name]
    location.progress = { command, callerHash: pins[file], completed: row?.completed ?? [] }
    if (row?.stoppedBefore.length) location.progress.stoppedBefore = row.stoppedBefore
  }
  return locations
}
