import { describe, expect, it } from "bun:test"
import { editPaths, previewEdit } from "../../src/kilo-provider/session-edits"

describe("streamed edit preview", () => {
  it("shows the growing replacement in the original document", () => {
    const original = "before\r\nanchor\r\nafter"
    expect(previewEdit("edit", { oldString: "anchor", newString: "re" }, original)).toBe("before\r\nre\r\nafter")
    expect(previewEdit("edit", { oldString: "anchor", newString: "replace" }, original)).toBe("before\r\nreplace\r\nafter")
  })

  it("does not guess ambiguous locations or interpret replacement syntax", () => {
    expect(previewEdit("edit", { oldString: "a", newString: "b" }, "a a")).toBeUndefined()
    expect(previewEdit("edit", { oldString: "a", newString: "$&", replaceAll: true }, "a a")).toBe("$& $&")
    expect(previewEdit("write", { content: "in progress" }, "original")).toBe("in progress")
  })
})

describe("session edit paths", () => {
  it("ignores read tools and returns every file from mutating tools", () => {
    const parts = [
      {
        type: "tool",
        tool: "read",
        state: { status: "completed", input: { filePath: "/workspace/app/vendor/readme.md" } },
      },
      {
        type: "tool",
        tool: "edit",
        state: { status: "completed", metadata: { filediff: { file: "/workspace/app/src/a.ts" } } },
      },
      {
        type: "tool",
        tool: "apply_patch",
        state: {
          status: "completed",
          metadata: {
            files: [
              { filePath: "/workspace/app/src/b.ts" },
              { filePath: "/workspace/app/src/old.ts", movePath: "/workspace/app/src/new.ts" },
            ],
          },
        },
      },
    ]

    expect(editPaths(parts, "/workspace")).toEqual([
      "/workspace/app/src/a.ts",
      "/workspace/app/src/b.ts",
      "/workspace/app/src/new.ts",
    ])
  })
})
