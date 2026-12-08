import { loadRequiredLanguageParsers } from "@kilocode/kilo-indexing/tree-sitter"

// A snippet consisting solely of an existing C function is an exact range
// edit when the checked module has other definitions and project includes.
export async function inspectCModule(file: string, source: string, proposal: string) {
  if (!file.endsWith(".c") || !/^\s*#\s*include\s*"/m.test(source) ||
      source.length > 131072 || proposal.length > 131072) return
  const language = (await loadRequiredLanguageParsers([file])).c
  if (!language) return
  const before = language.parser.parse(source)
  const after = language.parser.parse(proposal)
  try {
    if (!before || !after || before.rootNode.hasError) return
    if (after.rootNode.hasError) {
      if (/^\s*#\s*(?:if|else|elif)\b/m.test(proposal)) return
      const opening = after.rootNode.descendantsOfType("{").length
      const closing = after.rootNode.descendantsOfType("}").filter(node => node && !node.isMissing).length
      if (opening > closing) return {kind:"incomplete" as const}
      return
    }
    if (/^\s*#/m.test(proposal)) return
    const nodes = after.rootNode.namedChildren.filter(node => node && node.type !== "comment")
    const next = nodes.length === 1 && nodes[0]?.type === "function_definition" ? nodes[0] : undefined
    const name = next?.childForFieldName("declarator")?.descendantsOfType("identifier")[0]?.text
    if (!name) return
    const functions = before.rootNode.namedChildren.filter(node => node?.type === "function_definition")
    if (functions.length < 2) return
    const old = functions.find(node => node?.childForFieldName("declarator")?.descendantsOfType("identifier")[0]?.text === name)
    if (old) return { kind:"fragment" as const, name, start: old.startPosition.row + 1, end: old.endPosition.row + 1 }
  } finally {
    before?.delete()
    after?.delete()
    language.parser.delete()
    language.query.delete()
  }
}

export type NativeFunctionScope = { start: number; end: number; lines: Set<number>; guards: number[] }

// Keep model proposals inside the single parsed body that emitted the public diagnostic.
export async function nativeFunctionScope(file: string, source: string, failures: ReadonlySet<number>) {
  if (!/\.(?:cc|cpp|cxx)$/i.test(file) || !failures.size || source.length > 64_000) return
  const language = (await loadRequiredLanguageParsers([file])).cpp
  if (!language) return
  const tree = language.parser.parse(source)
  try {
    if (!tree || tree.rootNode.hasError) return
    const body = tree.rootNode.descendantsOfType("function_definition").map(fn => fn?.childForFieldName("body"))
      .find(node => node && [...failures].every(line => node.startPosition.row < line && line <= node.endPosition.row + 1))
    if (!body || body.endPosition.row - body.startPosition.row > 90 || source.slice(body.startIndex,body.endIndex) !== body.text) return
    const lines = new Set<number>()
    for (let line = body.startPosition.row + 1; line <= body.endPosition.row + 1; line++) lines.add(line)
    const guards = new Set<number>()
    for (const item of body.descendantsOfType("throw_statement")) {
      if (!item || !failures.has(item.startPosition.row + 1)) continue
      for (let parent = item.parent; parent && parent.type !== "function_definition"; parent = parent.parent) {
        if (parent.type === "if_statement") {
          guards.add(parent.startPosition.row + 1)
          break
        }
      }
    }
    return { start:body.startIndex, end:body.endIndex, lines, guards:[...guards] } satisfies NativeFunctionScope
  } finally {
    tree?.delete()
    language.parser.delete()
    language.query.delete()
  }
}

export async function nativeBodyAlternatives(file: string, source: string, scope: NativeFunctionScope, response: string, seen: Set<string>) {
  let parsed
  try { parsed = JSON.parse(response) } catch { return [] }
  if (!Array.isArray(parsed?.bodies) || !parsed.bodies.length || parsed.bodies.length > 3) return []
  const language = (await loadRequiredLanguageParsers([file])).cpp
  if (!language) return []
  const proposals = new Set<string>()
  try {
    for (const value of parsed.bodies) {
      if (typeof value !== "string" || value.length > 16_000) continue
      const body = value.trim()
      if (!body.startsWith("{") || !body.endsWith("}")) continue
      const candidate = source.slice(0,scope.start) + body + source.slice(scope.end)
      if (candidate === source || seen.has(candidate)) continue
      const tree = language.parser.parse(candidate)
      try {
        if (!tree || tree.rootNode.hasError) continue
        const sameBody = tree.rootNode.descendantsOfType("function_definition").some(fn => {
          const node = fn?.childForFieldName("body")
          return node?.startIndex === scope.start && node.text === body
        })
        if (sameBody) proposals.add(candidate)
      } finally {
        tree?.delete()
      }
    }
    return [...proposals]
  } finally {
    language.parser.delete()
    language.query.delete()
  }
}
