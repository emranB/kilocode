import type { Node } from "web-tree-sitter"
import { loadRequiredLanguageParsers } from "@kilocode/kilo-indexing/tree-sitter"

function unmatchedTopLevelBrace(before: Node, after: Node, source: string, proposal: string) {
  const errors = after.namedChildren.filter(node => node?.hasError)
  const error = errors[0]
  if (errors.length !== 1 || !error?.isError || error.childCount !== 1 || error.child(0)?.type !== "}") return

  // Branches, substituted tokens and line splices can change delimiter pairing.
  const directives = (text: string) => text.split(/\r?\n/).filter(line => /^\s*(?:#|%:|\?\?=)/.test(line))
  const headers = directives(proposal)
  if (/\\\r?\n/.test(proposal) || headers.some(line => !/^\s*#\s*include\s*[<"]/.test(line)) ||
      headers.join("\n") !== directives(source).join("\n")) return

  // A standalone call or identifier from an included header may expand to a block boundary.
  const statements = (root: Node) => root.descendantsOfType("expression_statement")
    .map(node => node?.namedChild(0))
    .filter(node => node?.type === "identifier" || node?.type === "call_expression")
    .map(node => node!.text)
    .join("\n")
  if (statements(before) === statements(after)) return error.startPosition
}

// Inspect parsed source without invoking the project compiler or preprocessor.
export async function inspectCModule(file: string, source: string, proposal: string) {
  if (!file.endsWith(".c") || source.length > 131072 || proposal.length > 131072) return
  const language = (await loadRequiredLanguageParsers([file])).c
  if (!language) return
  const before = language.parser.parse(source)
  const after = language.parser.parse(proposal)
  try {
    if (!before || !after || before.rootNode.hasError) return
    if (after.rootNode.hasError) {
      const extra = unmatchedTopLevelBrace(before.rootNode, after.rootNode, source, proposal)
      if (extra) return { kind: "extraClose" as const, line: extra.row + 1, column: extra.column + 1 }
      if (!/^\s*#\s*include\s*"/m.test(source) || /^\s*#\s*(?:if|ifdef|ifndef|else|elif)\b/m.test(proposal)) return
      const opening = after.rootNode.descendantsOfType("{").length
      const closing = after.rootNode.descendantsOfType("}").filter(node => node && !node.isMissing).length
      if (opening > closing) return {kind:"incomplete" as const}
      return
    }
    if (!/^\s*#\s*include\s*"/m.test(source) || /^\s*#/m.test(proposal)) return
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

export type NativeFunctionScope = { name: string; signature:string; start: number; end: number; lines: Set<number>; guards: number[] }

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
    const fn = body.parent
    const name = fn?.childForFieldName("declarator")?.descendantsOfType("identifier")[0]?.text
    if (!fn || !name) return
    return { name, signature:source.slice(fn.startIndex,body.startIndex).trim(), start:body.startIndex, end:body.endIndex, lines, guards:[...guards] } satisfies NativeFunctionScope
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
      let body = value.trim()
      if (!body.startsWith("{")) {
        const parsed = language.parser.parse(body)
        try {
          const children = parsed?.rootNode.namedChildren.filter(node => node?.type !== "comment")
          const fn = children?.length === 1 && children[0]?.type === "function_definition" ? children[0] : undefined
          const name = fn?.childForFieldName("declarator")?.descendantsOfType("identifier")[0]?.text
          if (parsed?.rootNode.hasError || name !== scope.name) continue
          body = fn?.childForFieldName("body")?.text ?? ""
        } finally { parsed?.delete() }
      }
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

// Read only operator-pinned, policy-readable siblings that implement a declaration
// from a quoted header included by the approved target. Never expose a verifier's main.
export async function nativePublicApi(file:string, source:string, pinned:Record<string,string>, read:(relative:string)=>Promise<string|undefined>) {
  if (!/\.(?:cpp|cxx|cc)$/i.test(file)) return
  const prefix = file.includes("/") ? file.slice(0,file.lastIndexOf("/")+1) : ""
  const headers = [...source.matchAll(/^\s*#include\s*"([A-Za-z0-9_.-]+\.(?:h|hh|hpp|hxx))"/gm)]
    .map(match => prefix + match[1]).filter(name => Object.hasOwn(pinned,name)).slice(0,4)
  if (!headers.length) return
  const declarations = (await Promise.all(headers.map(read))).filter((text): text is string => !!text && text.length<8000).join("\n")
  if (!declarations) return
  const language = (await loadRequiredLanguageParsers([file])).cpp
  if (!language) return
  const definitions:string[]=[]
  let incomplete = false
  try {
    const original = language.parser.parse(source)
    try {
      const bodies = original?.rootNode.descendantsOfType("function_definition").map(fn => fn?.childForFieldName("body"))
      incomplete = !!bodies?.length && bodies.every(body => {
        const statements = body?.namedChildren.filter(node => node?.type!=="comment")
        return statements?.length === 1 && statements[0]?.type === "throw_statement"
      })
    } finally { original?.delete() }
    const siblings = Object.keys(pinned).filter(name => name.startsWith(prefix) && !name.slice(prefix.length).includes("/") && /\.(?:cc|cpp|cxx)$/i.test(name)).slice(0,6)
    for (const name of siblings) {
      const text = await read(name)
      if (!text || text.length>24_000 || !headers.some(header => text.includes('"'+header.slice(prefix.length)+'"'))) continue
      const tree = language.parser.parse(text)
      try {
        for (const fn of tree?.rootNode.descendantsOfType("function_definition") ?? []) {
          const id = fn?.childForFieldName("declarator")?.descendantsOfType("identifier")[0]?.text
          if (fn && id && id!=="main" && /^[A-Za-z_]\w*$/.test(id) && new RegExp("\\b"+id+"\\s*\\(").test(declarations) &&
              fn.text.length<=2000 && definitions.join("\n").length+fn.text.length<5600) definitions.push(fn.text)
        }
      } finally { tree?.delete() }
    }
    return {declarations,definitions,incomplete}
  } finally {language.parser.delete();language.query.delete()}
}
