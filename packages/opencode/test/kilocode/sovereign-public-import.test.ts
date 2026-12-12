import { expect, test } from "bun:test"
import { mkdir, symlink, writeFile } from "node:fs/promises"
import path from "node:path"
import { tmpdir } from "../fixture/fixture"
import { missingPublicImport } from "@/kilocode/sovereign/public-import"
import { sourceDigest } from "@/kilocode/sovereign/source-edit"

test.if(process.platform === "linux")(
  "only direct imports from the changed module constrain its explicit exports",
  async () => {
    await using tmp = await tmpdir()
    const caller = "checks/run.mjs"
    await mkdir(path.join(tmp.path, "checks"))
    const target = path.join(tmp.path, "glass.mjs")
    const source = "export default 1\nconst glass = 2\nexport { glass as lens }\nexport const old = true"
    const imports = 'import { lens as focus } from "../glass.mjs"\nimport { old } from "./glass.mjs"'
    const pins = { [caller]: sourceDigest(Buffer.from(imports)) }
    await writeFile(path.join(tmp.path, caller), imports)
    const inspect = (after: string, before = source) =>
      missingPublicImport(tmp.path, target, before, after, pins, () => true)
    expect((await inspect("const lens = 4"))?.diagnostic).toContain(
      'run.mjs:1 imports "lens" as "focus". The current export is at glass.mjs:3',
    )
    for (const proposal of [
      "export const lens = 4",
      'export { default as lens } from "./optics.mjs"',
      'export * as lens from "./optics.mjs"',
      'export * from "./optics.mjs"',
      "export const { focus: lens } = { focus: 4 }",
    ])
      expect(await inspect(proposal)).toBeUndefined()
    expect(await inspect("export default 4", "export const old = true")).toBeUndefined()
    expect(await inspect("const lens = 4", "export * from './optics.mjs'")).toBeUndefined()

    const forward = 'export { lens as focus } from "../glass.mjs"'
    await writeFile(path.join(tmp.path, caller), forward)
    pins[caller] = sourceDigest(Buffer.from(forward))
    expect((await inspect("export const focus = 4"))?.diagnostic).toContain('run.mjs:1 re-exports "lens" as "focus"')

    const useDefault = 'import focus from "../glass.mjs"'
    await writeFile(path.join(tmp.path, caller), useDefault)
    pins[caller] = sourceDigest(Buffer.from(useDefault))
    // A bare export star never forwards default.
    expect((await inspect('export * from "./optics.mjs"'))?.diagnostic).toContain('imports "default" as "focus"')
    expect(await inspect('export { lens as default } from "./optics.mjs"')).toBeUndefined()
  },
)

test.if(process.platform === "linux")(
  "uncertain bindings and unreadable, stale or unpinned callers supply no diagnostic",
  async () => {
    await using tmp = await tmpdir()
    const caller = "use.mjs",
      file = path.join(tmp.path, caller)
    const target = path.join(tmp.path, "glass.mjs")
    const pins: Record<string, string> = {}
    const before = "export function lens() {}"
    const inspect = (readable = true, module = target) =>
      missingPublicImport(tmp.path, module, before, "const lens = 1", pins, () => readable)
    const required = 'import { lens } from "./glass.mjs"'
    await writeFile(file, required)
    expect(await inspect()).toBeUndefined()
    pins[caller] = sourceDigest(Buffer.from(required))
    expect(await inspect(false)).toBeUndefined()
    for (const name of ["glass.cjs", "glass.js", "glass.ts"])
      expect(await inspect(true, path.join(tmp.path, name))).toBeUndefined()
    for (const text of [
      'import * as ns from "./glass.mjs"',
      'await import("./glass.mjs")',
      "const hint = 'import { lens } from \"./glass.mjs\"'",
      'import { lens } from "optics"',
      'import { lens } from "./other/glass.mjs"',
      'import type { lens } from "./glass.mjs"',
    ]) {
      await writeFile(file, text)
      pins[caller] = sourceDigest(Buffer.from(text))
      expect(await inspect()).toBeUndefined()
    }
    await writeFile(file, required)
    expect(await inspect()).toBeUndefined() // Same path, changed since pinning.
    await symlink(file, path.join(tmp.path, "linked.mjs"))
    pins["linked.mjs"] = sourceDigest(Buffer.from(required))
    expect(await inspect()).toBeUndefined()
  },
)
