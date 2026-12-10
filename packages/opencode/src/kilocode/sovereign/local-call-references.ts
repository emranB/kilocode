import { parse, type AnyNode } from "acorn"

type Site = { path: string; line: number }
type Call = { line: number; column: number; directlyAwaited: boolean }
type SymbolUses = {
  declaration?: { line: number; start: number; end: number; functionStart: number }
  calls: (Call & { offset: number })[]
  ambiguous?: boolean
}
type Reference = {
  path: string
  name: string
  declarationLine: number
  callCount: number
  selectedBodyLines?: number[]
  calls: Call[]
}

// Limit this observation to a single lexical declaration and direct calls in its scope.
// An alias, assignment, shadowing declaration, or unsupported use leaves the binding unresolved.
export function localCallReferences(
  files: Record<string, string | null>,
  editable: readonly string[],
  selected: readonly Site[],
) {
  const result: Reference[] = []
  for (const file of new Set(selected.map((s) => s.path))) {
    if (!editable.includes(file) || !Object.hasOwn(files, file) || !/\.[cm]?js$/.test(file)) continue
    const source = files[file]
    if (typeof source !== "string") continue
    let tree: ReturnType<typeof parse>
    try {
      tree = parse(source, {
        ecmaVersion: "latest",
        sourceType: "module",
        locations: true,
      })
    } catch {
      continue
    }

    const lines = new Set(selected.filter((s) => s.path === file).map((s) => s.line))
    const symbols = new Map<string, SymbolUses>()
    const bodyOwners = new Map<number, number>()
    const parents: AnyNode[] = []
    function visit(node: AnyNode) {
      const parent = parents.at(-1),
        outer = parents.at(-2),
        block = parents.at(-3)
      if (node.type === "FunctionDeclaration" || node.type === "FunctionExpression" || node.type === "ArrowFunctionExpression") {
        // A nested callback owns its own lines. Its boundaries can share a line with the outer function.
        for (const line of lines) {
          if (!node.loc || line < node.loc.start.line || line > node.loc.end.line) continue
          if (node.body.loc && line > node.body.loc.start.line && line < node.body.loc.end.line)
            bodyOwners.set(line, node.start)
          else bodyOwners.delete(line)
        }
      }
      if (node.type === "Identifier" && node.loc) {
        const name = node.name
        const symbol: SymbolUses = symbols.get(name) ?? { calls: [] }
        symbols.set(name, symbol)
        const callable =
          parent?.type === "FunctionDeclaration" && parent.id === node
            ? parent
            : parent?.type === "VariableDeclarator" &&
                parent.id === node &&
                (parent.init?.type === "ArrowFunctionExpression" || parent.init?.type === "FunctionExpression") &&
                outer?.type === "VariableDeclaration" &&
                outer.kind === "const"
              ? parent.init
              : undefined
        const scope = parent?.type === "FunctionDeclaration" ? outer : block
        if (callable && (scope?.type === "BlockStatement" || scope?.type === "Program")) {
          if (symbol.declaration) symbol.ambiguous = true
          symbol.declaration = {
            line: node.loc.start.line,
            functionStart: callable.start,
            start: scope.start,
            end: scope.end,
          }
        } else if (parent?.type === "CallExpression" && parent.callee === node) {
          symbol.calls.push({
            line: node.loc.start.line,
            column: node.loc.start.column + 1,
            offset: node.start,
            directlyAwaited: outer?.type === "AwaitExpression" && outer.argument === parent,
          })
        } else symbol.ambiguous = true
      }
      parents.push(node)
      for (const value of Object.values(node)) {
        for (const child of Array.isArray(value) ? value : [value]) {
          if (child && typeof child === "object" && "type" in child && typeof child.type === "string")
            visit(child as AnyNode)
        }
      }
      parents.pop()
    }
    visit(tree)
    const eligible = [...symbols].flatMap(([name, { declaration, ambiguous, calls }]) => {
      if (
        !declaration ||
        ambiguous ||
        !calls.length ||
        calls.some((c) => c.offset < declaration.start || c.offset >= declaration.end)
      )
        return []
      return [{ name, declaration, calls }]
    })
    const selectedSymbols = new Map<(typeof eligible)[number], number[]>()
    for (const line of lines) {
      if ([...symbols.values()].filter((symbol) => symbol.calls.some((call) => call.line === line)).length > 1) continue
      const matches = eligible.filter(
        (symbol) => symbol.declaration.line === line || symbol.calls.some((call) => call.line === line),
      )
      if (matches.length > 1) continue
      const symbol = matches[0] ?? eligible.find((s) => s.declaration.functionStart === bodyOwners.get(line))
      if (!symbol) continue
      const bodyLines = selectedSymbols.get(symbol) ?? []
      if (!matches.length) bodyLines.push(line)
      selectedSymbols.set(symbol, bodyLines)
    }
    for (const [symbol, bodyLines] of selectedSymbols) {
      // A referenced site selected by the model remains visible even for a frequently called function.
      const calls = [
        ...symbol.calls.filter((c) => lines.has(c.line)),
        ...symbol.calls.filter((c) => !lines.has(c.line)),
      ]
        .slice(0, 8)
        .sort((a, b) => a.offset - b.offset)
        .map(({ offset, ...site }) => site)
      result.push({
        path: file,
        name: symbol.name,
        declarationLine: symbol.declaration.line,
        ...(bodyLines.length ? { selectedBodyLines: bodyLines } : {}),
        callCount: symbol.calls.length,
        calls,
      })
    }
  }
  return result
}
