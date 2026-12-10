import { parse, type AnyNode } from "acorn"

type Site = { path: string; line: number }
type Call = { line: number; column: number; directlyAwaited: boolean }
type SymbolUses = {
  declaration?: { line: number; start: number; end: number }
  calls: (Call & { offset: number })[]
  ambiguous?: boolean
}
type Reference = {
  path: string
  name: string
  declarationLine: number
  callCount: number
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
    const parents: AnyNode[] = []
    function visit(node: AnyNode) {
      const parent = parents.at(-1),
        outer = parents.at(-2),
        block = parents.at(-3)
      if (node.type === "Identifier" && node.loc) {
        const name = node.name
        const symbol: SymbolUses = symbols.get(name) ?? { calls: [] }
        symbols.set(name, symbol)
        const scope =
          parent?.type === "FunctionDeclaration" && parent.id === node
            ? outer
            : parent?.type === "VariableDeclarator" &&
                parent.id === node &&
                (parent.init?.type === "ArrowFunctionExpression" || parent.init?.type === "FunctionExpression") &&
                outer?.type === "VariableDeclaration" &&
                outer.kind === "const"
              ? block
              : undefined
        if (scope?.type === "BlockStatement" || scope?.type === "Program") {
          if (symbol.declaration) symbol.ambiguous = true
          symbol.declaration = {
            line: node.loc.start.line,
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
    const selectedSymbols = new Set<(typeof eligible)[number]>()
    for (const line of lines) {
      if ([...symbols.values()].filter((symbol) => symbol.calls.some((call) => call.line === line)).length > 1) continue
      const matches = eligible.filter(
        (symbol) => symbol.declaration.line === line || symbol.calls.some((call) => call.line === line),
      )
      if (matches.length === 1) selectedSymbols.add(matches[0])
    }
    for (const symbol of selectedSymbols) {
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
        callCount: symbol.calls.length,
        calls,
      })
    }
  }
  return result
}
