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
