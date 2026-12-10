import path from "node:path"
import { fileURLToPath } from "node:url"
import { parse, type BlockStatement, type Statement } from "acorn"

type Check = { exit: number | null; output: string }
type Failure = { test: string; definition: number; line: number; assertion: boolean; runtime: boolean }

// Use the public test's own stack frame and declaration. An application stack
// frame or an identically named test in another file cannot establish progress.
function tapFailure(check: Check, root: string, caller: string): Failure | undefined {
  if (check.exit !== 1) return
  const lines = check.output.split(/\r?\n/)
  const index = lines.findIndex((line) => /^not ok \d+ - /.test(line))
  if (index < 0) return
  const test = lines[index].replace(/^not ok \d+ - /, "")
  const end = lines.indexOf("  ...", index)
  if (end < index || end - index > 120) return
  const block = lines.slice(index + 1, end)
  const location = block.map((line) => /^  location: '(.+):(\d+):\d+'$/.exec(line)).find(Boolean)
  if (!location || path.resolve(location[1]) !== path.resolve(root, caller)) return
  for (const line of block) {
    const frame = /^\s*(?:async )?TestContext\.<anonymous> \((file:\/\/\/.+):(\d+):\d+\)$/.exec(line)
    if (!frame) continue
    try {
      if (fileURLToPath(frame[1]) !== path.resolve(root, caller)) return
    } catch {
      return
    }
    return {
      test,
      definition: Number(location[2]),
      line: Number(frame[2]),
      assertion: block.includes("  code: 'ERR_ASSERTION'"),
      runtime: block.some((s) => /^  name: '(?:TypeError|ReferenceError)'$/.test(s)),
    }
  }
}

// Follow only straight-line statements and the body of an entered try. An
// operation in a sibling branch, a loop or a nested function is incomparable.
function completedCall(block: BlockStatement, failure: number, prior: number): Statement | undefined {
  const current = block.body.find((s) => s.loc && s.loc.start.line <= failure && s.loc.end.line >= failure)
  if (!current?.loc) return
  for (const s of block.body) {
    if (s === current) break
    if (s.loc?.start.line !== prior || s.loc.end.line !== prior || s.loc.end.line >= current.loc.start.line) continue
    const expr =
      s.type === "ExpressionStatement"
        ? s.expression
        : s.type === "VariableDeclaration" && s.declarations.length === 1
          ? s.declarations[0].init
          : undefined
    if (expr?.type === "AwaitExpression" || expr?.type === "CallExpression") return s
  }
  if (current.type === "BlockStatement") return completedCall(current, failure, prior)
  if (
    current.type === "TryStatement" &&
    current.block.loc &&
    current.block.loc.start.line <= failure &&
    failure <= current.block.loc.end.line
  )
    return completedCall(current.block, failure, prior)
}

export function lostPublicCall(root: string, caller: string, source: string, base: Check, proposed: Check) {
  const before = tapFailure(base, root, caller),
    after = tapFailure(proposed, root, caller)
  if (
    !before?.assertion ||
    !after?.runtime ||
    before.test !== after.test ||
    before.definition !== after.definition ||
    before.line === after.line
  )
    return
  // A newly passing public case is separate progress. Don't discard it on the
  // strength of a different case alone.
  const passed = (text: string) => [...text.matchAll(/^ok \d+ - (.+)$/gm)].map((m) => m[1])
  const priorPassed = new Set(passed(base.output))
  if (passed(proposed.output).some((test) => !priorPassed.has(test))) return
  try {
    const ast = parse(source, { ecmaVersion: "latest", sourceType: "module", locations: true })
    const calls = ast.body.filter((s) => s.loc?.start.line === before.definition && s.type === "ExpressionStatement")
    if (calls.length !== 1 || calls[0].type !== "ExpressionStatement") return
    const call = calls[0].expression
    if (
      call.type !== "CallExpression" ||
      call.arguments[0]?.type !== "Literal" ||
      call.arguments[0].value !== before.test
    )
      return
    const body = call.arguments.at(-1)
    if (
      !body ||
      (body.type !== "ArrowFunctionExpression" && body.type !== "FunctionExpression") ||
      body.body.type !== "BlockStatement"
    )
      return
    const completed = completedCall(body.body, before.line, after.line)
    if (completed) return { test: before.test, file: caller, line: after.line, assertionLine: before.line }
  } catch {
    /* Unsupported syntax cannot establish a completed call. */
  }
}
