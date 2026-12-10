import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { checkedProposalContent, checkedRegionContent, advancedPublicUnit, lostPublicAssertions } from "@/kilocode/sovereign/edit-build"
import { repairDrafts, rejectedFragments, syntaxRepairContent } from "@/kilocode/sovereign/repair-drafts"
import { sourceDigest } from "@/kilocode/sovereign/source-edit"
import { checkedUnitLocations } from "@/kilocode/sovereign/unit-progress"
import { improvedPublicCandidate } from "@/kilocode/sovereign/candidate-check"

const sha = (s: string) => sourceDigest(Buffer.from(s))

test("atomic replacements remain individually pageable only on the authorized base", () => {
  const base = "north\r\nsouth\r\n"
  const scope = { workspace: "/map", user: "turn", command: "check", file: "directions.txt", baseHash: sha(base), checkpoint: "original" }
  const store = repairDrafts()
  const values = ["α".repeat(400) + "\nwest\n", "east\n".repeat(400)]
  const response = JSON.stringify({regions: values.map(sourceCode => ({startLine: 1, endLine: 2, sourceCode}))})
  let reason = ""
  expect(checkedRegionContent(base, response, scope.file, error => { reason = error })).toBeUndefined()
  store.remember(scope, "proposal", reason, rejectedFragments(base, response, scope.file))
  const view = () => store.view(scope, 1024)!
  const rows = () => JSON.parse(view().message.split("\n").at(-1)!).drafts
  const drafts = rows()
  expect(drafts.map((d: {sha256: string}) => d.sha256)).toEqual(values.map(sha))
  expect(drafts[0].id).not.toBe(drafts[1].id)
  expect(drafts[0].rejection).toContain("overlap")
  for (const [index, text] of values.entries()) {
    const postimage = checkedRegionContent(base, JSON.stringify({regions:[{startLine: 1, endLine: 2, sourceCode: text}]}))!
    expect(store.rejects(scope, postimage)).toBe(true)
    const {id, excerpt} = drafts[index]
    let recovered = excerpt
    while (recovered.length < text.length) {
      const query = JSON.stringify({readDraft: {id, offset: recovered.length}})
      expect(view().read(query)).toBe("page")
      expect(view().read(query)).toBe("invalid")
      recovered += rows()[index].excerpt
    }
    expect(recovered).toBe(text)
  }
  for (const field of ["workspace", "user", "command", "file", "baseHash", "checkpoint"]) {
    expect(store.view({...scope, [field]: "different"}, 1024)).toBeUndefined()
  }
  expect(view().read(JSON.stringify({readDraft: {id: drafts[0].id, offset: 0}, edits: []}))).toBe("invalid")
  expect(view().read(JSON.stringify({readDraft: {id: drafts[0].sha256, offset: 0}}))).toBe("invalid")

  const exact = JSON.stringify({edits: [{before: "north", after: "N"}, {before: "north", after: "S"}]})
  expect(checkedProposalContent(exact, base, true, error => { reason = error })).toBeUndefined()
  store.remember(scope, "second", reason, rejectedFragments(base, exact, scope.file))
  expect(rows().map((row: {excerpt: string}) => row.excerpt)).toEqual(["N", "S"])
  expect(store.rejects(scope, base.replace("north", "S"))).toBe(true)
  expect(view().read(JSON.stringify({readDraft: {id: drafts[0].id, offset: 0}}))).toBe("page")
  expect(rows().at(-1).receipt).toBe("proposal")
})

test.skipIf(process.platform !== "linux")("a later exception proves only completed assertions in the pinned statement list", async () => {
  const stage = await mkdtemp(path.join(tmpdir(), "public-unit-"))
  try {
    const caller = [
      "import unittest", "class Fold(unittest.TestCase):", "    def test_values(self):",
      "        if self.enabled:", "            self.assertEqual(self.input, 1)",
      "        self.assertEqual(self.fold(1), 2)", "        self.assertEqual(self.fold(3), 4)", "",
    ].join("\n")
    const file = "test_fold.py"
    const command = "python -m unittest test_fold"
    const name = "test_values (test_fold.Fold)"
    const pins = {[file]: sha(caller)}
    await writeFile(path.join(stage, file), caller)
    const output = (kind: string, line: number) => [
      kind + ": " + name, "Traceback (most recent call last):", '  File "/map/' + file + '", line ' + line + ', in test_values',
      caller.split("\n")[line - 1], kind === "ERROR" ? "KeyError: empty" : "AssertionError: 0 != 2",
      "------", "Ran 1 test in 0.001s", "", kind === "ERROR" ? "FAILED (errors=1)" : "FAILED (failures=1)",
    ].join("\n")
    const locations = (kind: string, line: number) => checkedUnitLocations(stage, "/map", command, output(kind, line), pins)
    const first = await locations("FAIL", 6), later = await locations("ERROR", 7)
    const condition = await locations("ERROR", 4)
    expect(condition?.[name].progress).toEqual({command, callerHash: pins[file], completed: []})
    expect(advancedPublicUnit(condition, first)).toBe(true)
    expect(later?.[name].progress?.completed).toEqual([6])
    expect(advancedPublicUnit(first, later)).toBe(true)
    expect(advancedPublicUnit(later, first)).toBe(false)
    const other = {...first![name], line: 5}
    const earlier = {...first, other}
    const mixed = {...later, other: {...other, kind: "ERROR" as const}}
    expect(advancedPublicUnit(earlier, mixed)).toBe(true)
    expect(advancedPublicUnit(mixed, earlier)).toBe(false)
    const changed = {[name]: {...first![name], progress: {...first![name].progress!, callerHash: sha("edited")}}}
    expect(advancedPublicUnit(later, changed)).toBe(false)
    expect(lostPublicAssertions(later, first)).toEqual([file + ":6"])
    expect(lostPublicAssertions(later, await locations("FAIL", 5))).toEqual([])
    const candidate = {index: 0, original: {exit: 1, output: "", unit: {failures: [name], locations: later!, diagnostic: "empty"}}}
    expect(improvedPublicCandidate("/map", pins, [candidate], [name], first)).toBe(candidate)
    await writeFile(path.join(stage, file), caller.replace("self.fold(1)", "2"))
    expect(await locations("ERROR", 7)).toBeUndefined()
  } finally {
    await rm(stage, {recursive: true, force: true})
  }
})

test("only an explicit matching continuation uses rejected source coordinates", () => {
  const base = "first\nlast"
  const draft = {id: "draft-id", text: "first\ninserted\nunclosed ("}
  const fix = {replacements: [{line: 3, source: "closed()"}]}
  expect(syntaxRepairContent(base, draft, JSON.stringify(fix), [3])).toBeUndefined()
  expect(syntaxRepairContent(base, draft, JSON.stringify({...fix, continueDraft: "different"}), [3])).toBeUndefined()
  expect(syntaxRepairContent(base, draft, JSON.stringify({...fix, continueDraft: draft.id}), [3])).toBe("first\ninserted\nclosed()")
  expect(syntaxRepairContent(base, draft, JSON.stringify({sourceCode: "fresh"}), [3])).toBe("fresh")
  expect(syntaxRepairContent(base, draft, JSON.stringify({...fix, sourceCode: "fresh", continueDraft: draft.id}), [3])).toBeUndefined()
})
