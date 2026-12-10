import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { ollamaChat } from "@/kilocode/provider/ollama-chat"
import { candidateChange, checkedProposalMessage, evaluateCandidateCheck, validationFeedback } from "@/kilocode/sovereign/candidate-check"
import { changedPublicStatements, checkedProposalContent, checkedProposalSchema, checkedRegionsSchema, conditionalPythonExits, tracedPublicLines } from "@/kilocode/sovereign/edit-build"
import { directory, projection } from "@/kilocode/sovereign/filesystem"

const digest = (value: string) => createHash("sha256").update(value).digest("hex")

test.if(process.platform === "linux")("formatter region request carries the executed exit and the checked insertion result only on its checkpoint", async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), "formatter-test-"))
  const root = path.join(scratch, "workspace")
  const file = "formatter.py"
  const anchor = "    if not text:"
  const source = ["def label(text):", anchor, '        return ""', "    return text.strip()", ""].join("\n")
  const caller = [
    "import unittest", "from formatter import label", "class Samples(unittest.TestCase):",
    "    def test_label(self):", '        self.assertEqual(label(" moss "), "moss")',
    "    def test_empty(self):", "        with self.assertRaises(ValueError):", '            label("")', "",
  ].join("\n")
  const inserted = '    return "discarded"'
  const edit = (before: string, after: string) => JSON.stringify({edits: [{before, after}]})
  const candidate = checkedProposalContent(edit(anchor, inserted + "\n" + anchor), source, true)!
  const sha = digest(source)
  try {
    await mkdir(root)
    await writeFile(path.join(root, file), source)
    await writeFile(path.join(root, "samples.py"), caller)
    await using dir = await directory(root)
    await using stage = await projection(dir, AbortSignal.timeout(10000), () => true)
    const cwd = await realpath("/proc/self/fd/" + stage.handle.fd)
    const run = (...args: string[]) => Bun.spawnSync(["python3", "-B", ...args], {cwd})
    const baseline = run("-m", "unittest", "samples")
    expect(baseline.exitCode).toBe(1)
    expect(baseline.stderr.toString()).toContain("ValueError not raised")
    expect(baseline.stderr.toString()).not.toContain("FAIL: test_label")

    const fullOutput = path.join(scratch, "candidate.log")
    const rows = await evaluateCandidateCheck({root, session: "formatter", user: "repair", command: "python3 -m unittest samples",
      file, baseHash: sha, immutable: {"samples.py": digest(caller)}, contents: [candidate]}, stage.handle.fd, async () => {
      const result = run("-m", "unittest", "samples")
      const output = result.stderr.toString()
      await writeFile(fullOutput, output)
      return {exit: result.exitCode, output, outputPath: fullOutput}
    }, AbortSignal.timeout(10000))
    const replay = run("-I", path.resolve(import.meta.dir, "../../../kilo-sandbox/src/unittest_trace.py"), "samples", file)
    expect(replay.exitCode).toBe(0)
    const lines = new Set(tracedPublicLines(replay.stdout.toString(), file))
    expect([...lines]).toEqual([2, 3])
    const exits = conditionalPythonExits(source, [2], lines)
    const checkpoint = {tree: "checked-tree", file: path.join(root, file), sha}
    const receipt = "candidate-call"
    const entry = candidateChange(root, {...checkpoint, source, contents: [candidate]}, rows[0], receipt)
    expect(entry.change).toEqual({kind: "insertion", line: 2, context: [
      {line: 1, source: "def label(text):"}, {line: 2, source: anchor},
    ], inserted})
    expect(entry.exit).toBe(1)
    expect(entry.diagnostic).toContain("test_label")
    expect(entry.diagnostic).toContain("discarded")
    const issues: string[] = []
    expect(checkedProposalContent(edit("missing source", "pass"), source, true, error => issues.push(error))).toBeUndefined()
    expect(issues[0]).toContain("is absent from the original file")

    const trace = {...checkpoint, receipt, lines}
    const comparison = {...checkpoint, evidence: JSON.stringify(entry)}
    const schema = checkedRegionsSchema(source.split("\n").length)
    for (const identity of [checkpoint, {...checkpoint, sha: digest(source + "\n")}, {...checkpoint, tree: "other-tree"},
      {...checkpoint, file: path.join(root, "other.py")}]) {
      const feedback = validationFeedback({...checkpoint, reasons: issues}, identity.tree, identity.file, identity.sha)
      const message = checkedProposalMessage(root, {file: path.basename(identity.file)}, feedback,
        {...identity, trace, exits, comparison})
      const response = await ollamaChat(async (url, init) => {
        expect(url.pathname).toBe("/api/chat")
        const packet = JSON.parse(String(init.body))
        expect(packet.format).toEqual(schema)
        const text: string = packet.messages[0].content
        const [input] = text.split("\n")
        if (identity === checkpoint) {
          expect(JSON.parse(input).executionSource).toEqual({file, sourceHash: sha, snapshot: checkpoint.tree, receipt})
          expect(JSON.parse(input).executedConditionalExits).toEqual([2, 3])
          expect(text).toContain(issues[0])
          const prior = JSON.parse(text.split("\n").find(line => line.startsWith('{"candidate":'))!)
          expect(prior).toEqual(entry)
        } else {
          for (const marker of [sha, receipt, "executedConditionalExits", inserted, "test_label", issues[0]]) expect(text).not.toContain(marker)
        }
        return Response.json({done: true, message: {content: "{}"}})
      }, new URL("http://local/v1/chat/completions"), {body: JSON.stringify({model: "local", messages: [message],
        response_format: {type: "json_schema", json_schema: {schema}}})}, 4096, 256)
      expect(response.ok).toBe(true)
    }
  } finally {
    await rm(scratch, {recursive: true, force: true})
  }
})

test("checked edit schemas require a source anchor and permit an empty replacement", () => {
  for (const anchors of [undefined, ["prefix"]]) {
    const schema = JSON.parse(JSON.stringify(checkedProposalSchema(true, anchors)))
    const {before, after} = schema.properties.edits.items.properties
    expect(before).toEqual({type: "string", minLength: 1, ...(anchors && {enum: anchors})})
    expect(after).toEqual({type: "string"})
  }
  const apply = (before: string, after: string) =>
    checkedProposalContent(JSON.stringify({edits: [{before, after}]}), "prefix rest", true)
  expect(apply("", "new")).toBeUndefined()
  expect(apply("prefix ", "")).toBe("rest")
})

test("insertions at the edges cite an existing source line", () => {
  const context = [{line: 1, source: "body"}]
  expect(changedPublicStatements("body\r\n", "header\r\nbody\r\n"))
    .toEqual({kind: "insertion", line: 1, context, inserted: "header"})
  expect(changedPublicStatements("body\n", "body\n\nfooter"))
    .toEqual({kind: "insertion", line: 2, context, inserted: "\nfooter"})
})
