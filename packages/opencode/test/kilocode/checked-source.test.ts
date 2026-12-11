import { expect, test } from "bun:test"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { directory } from "@/kilocode/sovereign/filesystem"
import { sourceCheckpoint, restoration } from "@/kilocode/sovereign/checked-source"
import { packageOutput } from "@/kilocode/sovereign/packages"
import { SessionID } from "@/session/schema"
import type { Tool } from "@/tool/tool"

test.if(process.platform === "linux")(
  "a checked source restoration is bound to its session, command, file and single changed target",
  async () => {
    await using box = await packageOutput()
    await using dir = await directory(box.root)
    const names = ["a.js", "b.js"]
    const command = "node --test check.mjs"
    const history: unknown[] = [{ info: { role: "user", id: "u" }, parts: [] }]
    function tool(name: string, input: object, metadata: object) {
      history.push({
        info: { role: "assistant", parentID: "u" },
        parts: [{ type: "tool", tool: name, state: { status: "completed", input, metadata } }],
      })
    }
    tool(
      "background_process",
      { action: "verify_parallel" },
      { parallel: { directory: box.root, status: "branch-failed", commands: [command], failures: [{ command: "node check.mjs --sample" }], editableFiles: names } },
    )
    const ctx = {
      sessionID: SessionID.descending(),
      messages: history,
      filesystem: { root: box.root, read: () => true, packageWrite: () => true },
    } as unknown as Tool.Context
    const save = (failure: string) =>
      sourceCheckpoint(ctx, box.root, command)!(dir.handle.fd, {
        exit: 1,
        outputPath: "public-check",
        contract: { failure },
      })
    const change = (name: string, text: string) => writeFile(path.join(box.root, name), text)
    await change(names[0], "export const x=1")
    await change(names[1], "// unchanged")
    expect(sourceCheckpoint(ctx, box.root, "node different.mjs")).toBeUndefined()
    const sample = "node check.mjs --sample"
    const baseline = await sourceCheckpoint(ctx, box.root, sample)!(dir.handle.fd, { exit: 1, outputPath: "sample-check" })
    expect(baseline?.checkedSource.command).toBe(sample)
    const before = await save("Expected 3; got 1")
    expect(before?.restoreChecked).toBeUndefined()
    tool("bash", { command }, before!)
    await change(names[0], "export const broken =")
    expect((await save("Expected 3; got 2"))?.restoreChecked).toBeUndefined()
    const after = await save("SyntaxError: unexpected token")
    expect(after?.restoreChecked?.filePath).toBe(names[0])
    tool("bash", { command }, after!)
    const token = before!.checkedSource.files[names[0]]
    expect((await restoration(ctx, box.root, names[0], token)).text).toBe("export const x=1")
    await expect(
      restoration({ ...ctx, sessionID: SessionID.descending() }, box.root, names[0], token),
    ).rejects.toThrow()
    await expect(restoration(ctx, box.root, names[1], token)).rejects.toThrow()
    await change(names[1], "// external")
    await expect(restoration(ctx, box.root, names[0], token)).rejects.toThrow(/changed/)
    history.pop()
    expect((await save("SyntaxError: unexpected token"))?.restoreChecked).toBeUndefined()
    await change(names[1], "// unchanged")
    const client = await sourceCheckpoint(ctx, box.root, command)!(dir.handle.fd, {
      exit: 1,
      outputPath: "public-browser",
      contract: {
        failure: "locator.waitFor: Timeout",
        page: {
          location: { path: "/", query: false },
          events: [
            { type: "exception", path: "/client.js", line: 8, column: 4, detail: "SyntaxError: unexpected token" },
          ],
        },
      },
    })
    expect(client?.restoreChecked?.filePath).toBe(names[0])
  },
)
