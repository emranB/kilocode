import type { PublicUnitLocations } from "./edit-build"

type Scope = { name: string; signature: string; first: number; last: number }

const inspect = String.raw`
import ast, io, json, sys, tokenize

data = json.load(sys.stdin)
source = data["source"]
tree = ast.parse(source)
def placeholder(fn):
    if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)) or fn.decorator_list:
        return False
    body = fn.body[1:] if ast.get_docstring(fn, clean=False) is not None else fn.body
    if not body:
        return True
    if len(body) != 1:
        return False
    stmt = body[0]
    if isinstance(stmt, ast.Pass) or isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant) and stmt.value.value is Ellipsis:
        return True
    value = stmt.exc if isinstance(stmt, ast.Raise) else None
    name = value.func if isinstance(value, ast.Call) else value
    return isinstance(name, ast.Name) and name.id == "NotImplementedError"


if "bodies" not in data:
    def header(fn):
        return source.splitlines()[fn.lineno - 1:fn.body[0].lineno - 1]

    original = {fn.name: fn for fn in ast.parse(data["original"]).body if placeholder(fn)}
    matches = []
    for fn in tree.body:
        if not placeholder(fn) or fn.name not in original or not header(fn):
            continue
        prior = original[fn.name]
        if type(prior) != type(fn) or ast.dump(prior.args) != ast.dump(fn.args):
            continue
        for caller in data["callers"]:
            test = ast.parse(caller["source"])
            names = {item.asname or item.name for imp in test.body
                     if isinstance(imp, ast.ImportFrom) and not imp.level and imp.module == data["module"]
                     for item in imp.names if item.name == fn.name}
            bindings = [item.asname or item.name for node in ast.walk(test)
                        if isinstance(node, (ast.Import, ast.ImportFrom)) for item in node.names]
            for node in ast.walk(test):
                if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
                    names.discard(node.id)
                if isinstance(node, ast.arg):
                    names.discard(node.arg)
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                    names.discard(node.name)
            if any(isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in names and
                   bindings.count(node.func.id) == 1 and any(node.lineno <= line <= node.end_lineno for line in caller["lines"])
                   for node in ast.walk(test)):
                matches.append(dict(name=fn.name, signature="\n".join(header(fn)), first=fn.body[0].lineno, last=fn.end_lineno))
                break
    print(json.dumps(matches[0] if len(matches) == 1 else None))
else:
    scope = data["scope"]
    fn = next(node for node in tree.body if getattr(node, "name", None) == scope["name"] and node.lineno < scope["first"] and node.end_lineno == scope["last"])
    lines = source.splitlines(keepends=True)
    before = "".join(lines[:scope["first"] - 1])
    after = "".join(lines[scope["last"]:])
    indent = lines[scope["first"] - 1][:fn.body[0].col_offset]
    newline = "\r\n" if before.endswith("\r\n") else "\n"
    terminated = bool(after) or lines[scope["last"] - 1].endswith(("\r", "\n"))
    # Indent only code: a multiline string's contents include its original whitespace.
    proposals = []
    for body in data["bodies"]:
        try:
            body = body.replace("\r\n", "\n").strip("\n")
            tokens = list(tokenize.generate_tokens(io.StringIO(body).readline))
            literal = {line for item in tokens if item.type == tokenize.STRING for line in range(item.start[0] + 1, item.end[0] + 1)}
            material = newline.join((indent if n not in literal and text.strip() else "") + text for n, text in enumerate(body.split("\n"), 1))
            candidate = before + material + (newline if terminated else "") + after
            parsed = ast.parse(candidate)
            compile(parsed, "<proposed body>", "exec", dont_inherit=True)
            changed = next(node for node in parsed.body if type(node) == type(fn) and node.name == fn.name and node.lineno == fn.lineno)
            body_nodes = changed.body[1:] if ast.get_docstring(changed, clean=False) is not None else changed.body
            if placeholder(changed) or all(isinstance(node, ast.Pass) or isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) for node in body_nodes):
                continue
            changed.body = fn.body
            if ast.dump(parsed) == ast.dump(tree) and candidate != source and candidate not in proposals:
                proposals.append(candidate)
        except (SyntaxError, StopIteration, ValueError, tokenize.TokenError):
            continue
    print(json.dumps(proposals))
`

async function analyze(input: object) {
  try {
    const process = Bun.spawn(["/usr/bin/python3", "-I", "-S", "-c", inspect], {
      cwd: "/", env: {}, stdin: new Blob([JSON.stringify(input)]), stdout: "pipe", stderr: "ignore",
      signal: AbortSignal.timeout(5000),
    })
    const [output, code] = await Promise.all([new Response(process.stdout).text(), process.exited])
    if (code === 0) return JSON.parse(output)
  } catch {
    // Existing exact edits remain available when this optional parser cannot inspect a body.
  }
}

export async function pythonBodyScope(file: string, original: string | undefined, source: string,
  observed: Record<string, string> | undefined, locations: PublicUnitLocations | undefined): Promise<Scope | undefined> {
  if (process.platform !== "linux" || !/^(?:[a-zA-Z_]\w*\/)*[a-zA-Z_]\w*\.py$/.test(file) ||
      !original || source.length > 64_000 || original.length > 64_000 || !observed || !locations) return
  const callers = Object.entries(observed).flatMap(([file, source]) => {
    const lines = Object.values(locations).filter(site => site.file === file).map(site => site.line)
    return lines.length ? [{ source, lines }] : []
  })
  if (!callers.length) return
  return (await analyze({ module: file.slice(0, -3).replaceAll("/", "."), original, source, callers })) ?? undefined
}

export async function pythonBodyAlternatives(source: string, scope: Scope, response: string, seen: Set<string>): Promise<string[]> {
  let answer
  try { answer = JSON.parse(response) } catch { return [] }
  if (!Array.isArray(answer?.bodies) || !answer.bodies.length || answer.bodies.length > 3) return []
  const bodies = answer.bodies.filter((body: unknown) => typeof body === "string" && body.length > 0 && body.length <= 16_000)
  if (!bodies.length) return []
  const proposals = await analyze({ source, scope, bodies })
  return Array.isArray(proposals) ? proposals.filter((text: string) => !seen.has(text)) : []
}
