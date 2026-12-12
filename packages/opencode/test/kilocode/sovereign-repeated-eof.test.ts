import { expect, test } from "bun:test"
import { wholeFileProposal } from "@/kilocode/sovereign/confined-workers"

test("distinct checked EOF revisions of the same writable source can use the final full-file proposal", () => {
  const file = "module.mjs"
  const commands = [["node", "--check", file]]
  const command = commands[0]!.join(" ")
  const diagnostic = "SyntaxError: Unexpected end of input"
  const contract = { failure: diagnostic, sites: [], endOfInput: { file, line: 9 } }
  const previous = { snapshot: "first", receipt: "a", command, diagnostic, contract }
  const check = { ...previous, snapshot: "second", receipt: "b" }
  const files = { [file]: "export function run() {" }
  const propose = (current: Parameters<typeof wholeFileProposal>[1], writable = [file], rejection = false) =>
    wholeFileProposal(previous, current, writable, [], files, commands, false, rejection)

  expect(propose(check)).toMatchObject({ purpose: "independent-proposal", priorDraft: { candidate: "second", files } })
  expect(propose(previous)).toBeUndefined()
  expect(propose({ ...check, snapshot: previous.snapshot })).toBeUndefined()
  expect(propose({ ...check, receipt: previous.receipt })).toBeUndefined()
  expect(propose({ ...check, receipt: undefined })).toBeUndefined()
  expect(propose({ ...check, command: "node other.mjs" })).toBeUndefined()
  expect(propose({ ...check, contract: { ...contract, endOfInput: { file: "other.mjs", line: 9 } } }, [file, "other.mjs"])).toBeUndefined()
  expect(propose(check, [])).toBeUndefined()
  expect(propose(check, [file], true)).toBeUndefined()
  expect(propose({ ...check, contract: { ...contract, endOfInput: undefined } })).toBeUndefined()
})
