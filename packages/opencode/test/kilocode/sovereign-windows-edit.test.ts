import { expect, test } from "bun:test"
import { link, mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { bind, candidates, listing, openReadable, readable } from "../../src/kilocode/sovereign/filesystem"

test.if(process.platform === "win32")("NTFS creation stays exclusive across approval and preserves existing writes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "sovereign-bound-create-"))
  const file = path.join(root, "notes.txt")
  try {
    {
      await using denied = await bind(root, "create", file)
      expect(denied.exists).toBe(false)
    }
    expect(await listing(root, root)).toEqual([])
    {
      await using grant = await bind(root, "write", file)
      await expect(rename(root, root + "-moved")).rejects.toThrow()
      await writeFile(file, "competing")
      await expect(grant.commit(Buffer.from("wrong"))).rejects.toThrow()
    }
    expect(await readFile(file, "utf8")).toBe("competing")
    await expect(bind(root, "create", file)).rejects.toThrow()
    {
      await using grant = await bind(root, "write", file)
      expect(grant.exists).toBe(true)
      expect((await grant.read()).toString()).toBe("competing")
      await grant.commit(Buffer.from("approved"))
    }
    expect(await readFile(file, "utf8")).toBe("approved")
    {
      await using dir = await bind(root, "mkdir", "reports")
      await dir.commit()
      await expect(dir.commit()).rejects.toThrow()
    }
    expect(await candidates(root, { operation: "create", leaf: "summary.txt", parent: "reports" }))
      .toEqual([path.join("reports", "summary.txt")])
    {
      await using child = await bind(root, "create", "reports/summary.txt")
      await child.commit(Buffer.from("complete"))
    }
    expect(await readFile(path.join(root, "reports/summary.txt"), "utf8")).toBe("complete")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test.if(process.platform === "win32")(
  "NTFS edits retain identity and streams, and keep the approved target pinned",
  async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "sovereign-bound-edit-"))
    const file = path.join(root, "item.txt")
    try {
      await writeFile(file, "original")
      await writeFile(file + ":notes", "saved stream")
      const id = (await stat(file, { bigint: true })).ino
      {
        await using input = await openReadable(root, file)
        expect(await input.readFile("utf8")).toBe("original")
        await expect(writeFile(file, "other")).rejects.toThrow()
        await expect(rename(file, file + ".moved")).rejects.toThrow()
        await expect(rename(root, root + ".moved")).rejects.toThrow()
      }
      {
        await using denied = await bind(root, "edit", file)
        expect((await denied.read()).toString()).toBe("original")
      }
      expect(await readFile(file, "utf8")).toBe("original")
      {
        await using edit = await bind(root, "edit", file)
        await expect(writeFile(file, "concurrent")).rejects.toThrow()
        await expect(rename(file, file + ".moved")).rejects.toThrow()
        await expect(rename(root, root + ".moved")).rejects.toThrow()
        await edit.commit(Buffer.from("new"))
        await expect(edit.commit(Buffer.from("replay"))).rejects.toThrow()
      }
      expect(await readFile(file, "utf8")).toBe("new")
      expect(await readFile(file + ":notes", "utf8")).toBe("saved stream")
      expect((await stat(file, { bigint: true })).ino).toBe(id)
      {
        await using edit = await bind(root, "edit", file)
        await edit.commit(Buffer.alloc(0))
      }
      expect((await stat(file)).size).toBe(0)
      expect(await listing(root, root)).toEqual(["item.txt"])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  },
)

test.if(process.platform === "win32")(
  "NTFS reads and edits reject protected entries, hard links, and reparse points",
  async () => {
    const box = await mkdtemp(path.join(os.tmpdir(), "sovereign-bound-policy-"))
    const root = path.join(box, "work")
    const outside = path.join(box, "other")
    try {
      await mkdir(root)
      await mkdir(outside)
      await mkdir(path.join(root, ".git"))
      await writeFile(path.join(outside, "note"), "external")
      await writeFile(path.join(root, ".git", "config"), "protected")
      await symlink(outside, path.join(root, "junction"), "junction")
      await link(path.join(outside, "note"), path.join(root, "linked"))
      for (const name of [".git/config", "junction/note", "linked", "../other/note", "linked:notes"]) {
        await expect(readable(root, name)).rejects.toThrow()
        await expect(openReadable(root, name)).rejects.toThrow()
        await expect(bind(root, "edit", name)).rejects.toThrow()
        await expect(bind(root, "write", name)).rejects.toThrow()
      }
      await expect(bind(root, "mkdir", "junction/subdir")).rejects.toThrow()
      expect(await readFile(path.join(outside, "note"), "utf8")).toBe("external")
    } finally {
      await rm(box, { recursive: true, force: true })
    }
  },
)
