import { parsePatch } from "diff"

export interface ReviewFile {
  file: string
  patch: string
  status?: string
}

export interface ReviewLine {
  id: string
  kind: "addition" | "deletion"
  text: string
  line: number
}

export function parsed(file: ReviewFile) {
  const patches = parsePatch(file.patch)
  if (patches.length !== 1) throw new Error("Expected a single snapshot patch")
  return patches[0]
}

export function inlineReviewHunks(file: ReviewFile, decisions: Record<string, unknown>) {
  if (!file.patch || file.status !== "modified") return []
  return parsed(file).hunks.flatMap((hunk, index) => {
    const blocks: { line: number; removed: string[]; added: string[] }[] = []
    let next = hunk.newStart
    let block: (typeof blocks)[number] | undefined
    for (const [offset, text] of hunk.lines.entries()) {
      const kind = text[0]
      if (kind === " ") {
        block = undefined
        next++
      } else if (kind === "+" || kind === "-") {
        if (!decisions[index + ":" + offset]) {
          if (!block) {
            block = { line: next, removed: [], added: [] }
            blocks.push(block)
          }
          ;(kind === "+" ? block.added : block.removed).push(text.slice(1))
        } else {
          block = undefined
        }
        if (kind === "+") next++
      }
    }
    return blocks
  })
}

export function getReviewLines(file: ReviewFile): ReviewLine[] {
  if (!file.patch || file.status !== "modified") return []
  return parsed(file).hunks.flatMap((hunk, index) => {
    let old = hunk.oldStart
    let next = hunk.newStart
    return hunk.lines.flatMap((line, offset): ReviewLine[] => {
      switch (line[0]) {
        case " ": old++; next++; return []
        case "-": return [{ id: index + ":" + offset, kind: "deletion", text: line.slice(1), line: old++ }]
        case "+": return [{ id: index + ":" + offset, kind: "addition", text: line.slice(1), line: next++ }]
        default: return []
      }
    })
  })
}
