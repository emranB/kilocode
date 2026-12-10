import { expect, test } from "bun:test"
import { Effect } from "effect"
import { createHash } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { parentAssertion } from "@/kilocode/sovereign/parent-assertion"
import { ollamaChat } from "@/kilocode/provider/ollama-chat"

test("a native parent retry leads with the public comparison and the observed writable source", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "palette-public-"))
  try {
    const caller = "receipt.mjs", file = "palette.mjs", command = "node --test " + caller
    const source = 'export function color() { return "blue" }'
    const reference = 'import {color as sample} from "./palette.mjs"\nconst value = sample()\nassert.equal(value, "green")'
    await writeFile(path.join(root, caller), reference, {mode: 0o444})
    await writeFile(path.join(root, file), source)
    const sha = (s: string) => createHash("sha256").update(s).digest("hex")
    const failure = "expected: green actual: blue"
    const pins = { [caller]: sha(reference) }
    const checked = { root, command, exit: 1, failure, files: { [file]: sha(source) } }
    const metadata = { exit: 1, checkedSource: checked, contract: { failure,
      sites: [{ file: caller, line: 3, text: 'assert.equal(value, "green")' }] } }
    const part = { id: PartID.ascending(), sessionID: SessionID.make("ses_palette"), messageID: MessageID.make("msg_check"),
      type: "tool", tool: "bash", callID: "public-check", state: { status: "completed", input: {command},
      title: command, output: failure, metadata, time: { start: 1, end: 2 } } } as MessageV2.ToolPart
    const branch = { name: "colors", request: "Inspect colors", files: [file], context: [caller] }
    const render = (files = [file], allowed = (_file: string, _edit: boolean) => true) =>
      Effect.runPromise(parentAssertion(root, command, part, {
        branches: [{ ...branch, files }], plans: {colors: command.split(" ")},
        checks: { gate: ["node", caller], behavior: ["node", caller] },
      }, pins, allowed))
    const head = await render()
    expect(head).toContain("Current source from line 1")
    const instruction = "Inspect the reported cause. " + failure + "\nChecked source evidence: receipt.mjs:3"
    for (const model of ["gemma4:e4b-it-q4_K_M", "nemotron-nano:9b-v2-q4_K_M"]) {
      const send = async (extra?: string) => {
        let text = ""
        await ollamaChat(async (_url, init) => {
          text = JSON.parse(String(init.body)).messages.at(-1).content
          return Response.json({ message: { content: "ok" }, done: true })
        }, new URL("http://localhost/v1/chat/completions"), { body: JSON.stringify({
          model, think: false, messages: [{role: "user", content: [extra, instruction].filter(Boolean).join("\n")}],
        }) }, 8192, 128)
        return text
      }
      expect(await send()).toBe(instruction)
      const wire = await send(head)
      expect(wire.startsWith("Public check result: " + failure)).toBe(true)
      expect(wire).toContain("Read-only assertion: receipt.mjs:3")
      expect(wire).toContain("Writable implementation in the declared branch: palette.mjs")
      expect(wire).toContain(JSON.stringify(source))
      expect(wire).toContain("color as sample")
      expect(wire).toContain("value = sample()")
      expect(wire.endsWith(instruction)).toBe(true)
    }
    const evidenceOnly = head!.split("\n").slice(0, 2).join("\n")
    expect(await render([file, "other.mjs"])).toBe(evidenceOnly)
    expect(await render([file], (_name, edit) => !edit)).toBe(evidenceOnly)
    expect(await render([file], name => name !== caller)).toBeUndefined()
    checked.files[file] = sha("earlier revision")
    expect(await render()).toBe(evidenceOnly)
    const unpinned = await Effect.runPromise(parentAssertion(root, command, part, { branches: [branch],
      plans: {colors: command.split(" ")}, checks: {gate: ["node", caller], behavior: ["node", caller]} }, {},
      (name, edit) => !edit || name !== caller))
    expect(unpinned).toBe(evidenceOnly)
    pins[caller] = sha("different caller")
    expect(await render()).toBeUndefined()
  } finally {
    await rm(root, {recursive: true, force: true})
  }
})
