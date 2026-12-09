import { expect, test } from "bun:test"
import { modelReadOutput, readDigest, replaceSource, sourceDigest } from "../../src/kilocode/sovereign/source-edit"
import { exactReplacementPresent } from "../../src/kilocode/session/exact-replacement"

const header = "<path>/workspace/source</path>\n<type>file</type>\n"
const end = "\n</content>\n\n(End of file - total 5 lines)"

test("only complete, faithfully displayed UTF-8 bytes produce a source-bound read hash", () => {
  const bytes = Buffer.from("one\r\ntwo\r\n")
  expect(readDigest(bytes, bytes.length, "one\ntwo")).toBe(sourceDigest(bytes))
  expect(readDigest(bytes, bytes.length, "one")).toBeUndefined()
  expect(readDigest(bytes, bytes.length + 1, "one\ntwo")).toBeUndefined()
  expect(readDigest(Buffer.from([0xff]), 1, "�")).toBeUndefined()
  expect(sourceDigest(Buffer.from("one\ntwo\n"))).not.toBe(sourceDigest(bytes))
})

test("a read page presents contiguous source with indentation, blank lines and literal numeric labels intact", () => {
  const output = header + "<content>\n2: \n3: 3: literal\n4:   export { value };\n5: </content>" + end
  const source = "\n3: literal\n  export { value };\n</content>"
  expect(modelReadOutput(output)).toBe(
    "File: /workspace/source\n(End of file - total 5 lines)\nSource lines 2-5 follow:\n" + source,
  )
  expect(replaceSource("first\n" + source, source, "changed")).toBe("first\nchanged")
})

test("a copy through the end of a read contains just source, even with a navigation footer or a genuine delimiter", () => {
  const source = "const a = '<content>';\n</content>\n"
  const rows = source
    .split("\n")
    .map((line, i) => 7 + i + ": " + line)
    .join("\n")
  const page = modelReadOutput(
    header + "<content>\n" + rows + "\n</content>\n\n(Showing lines 7-9 of 18. Use offset=10 to continue.)",
  )
  expect(page.split("Source lines 7-9 follow:\n")[1]).toBe(source)
  expect(modelReadOutput(header + "<content>\n1: export {};\n</content>\n\n(End of file - total 1 lines)")).toEndWith(
    "follow:\nexport {};",
  )
  expect(modelReadOutput(header + "<content>\n\n</content>\n\n(End of file - total 0 lines)")).toEndWith(
    "Source lines follow:\n",
  )
})

test("byte pages, directory listings and incomplete numbered receipts keep their original output", () => {
  for (const text of [
    '{"byteOffset":0,"base64":"MA=="}',
    "<path>/w</path>\n<type>directory</type>\n<entries>\n1: literal\n</entries>",
    header + "<content>\n4: first\n6: stale" + end,
    header + "<content>\n1: first",
    "Identical result. See the most recent copy of this observation.",
  ])
    expect(modelReadOutput(text)).toBe(text)
})

test("rejects fully or partially numbered edit anchors, including stale and duplicate locations", () => {
  const source = "import { f };\n\nexport { f };\n// end\nexport { f };"
  for (const oldString of ["import { f };\n3: export { f };\n4: // end", "3: export { f };", "4: export { f };"]) {
    expect(() => replaceSource(source, oldString, "updated")).toThrow("possible read display prefix")
    expect(() => replaceSource(source, oldString, "updated", true)).toThrow("possible read display prefix")
  }
  expect(() => replaceSource(source, "export { f };", "update")).toThrow("Found multiple matches")
  expect(() => replaceSource(source, "import { f };\nexport { f };", "update")).toThrow("Could not find oldString")
  expect(replaceSource(source, "\n\nexport { f };\n// end", "\n\nfixed\n// end")).toBe(
    "import { f };\n\nfixed\n// end\nexport { f };",
  )
})

test("numeric prefixes in genuine source and literal replacement bytes win even when a line number agrees", () => {
  const source = "value\n3: value\nvalue\n"
  expect(replaceSource(source, "3: value", "3: $&")).toBe("value\n3: $&\nvalue\n")
  expect(replaceSource("2: x\n2: x", "2: x", "4: $&", true)).toBe("4: $&\n4: $&")
  expect(() => replaceSource("3: value\n3: value", "3: value", "x")).toThrow("Found multiple matches")
})

test("uniform CRLF reads round-trip, mixed line endings and missing anchors are checked literally", () => {
  expect(replaceSource("a\r\n\r\nb\r\n", "a\n\nb", "a\n  changed")).toBe("a\r\n  changed\r\n")
  expect(() => replaceSource("a\r\nb\nc", "a\nb", "x")).toThrow("Could not find oldString")
  expect(() => replaceSource("a\r\nb", "a\nb", "a\r\nb")).toThrow("No changes")
  expect(() => replaceSource("already applied", "3: missing", "applied")).toThrow(exactReplacementPresent)
  expect(() => replaceSource("a", "", "x")).toThrow("oldString cannot be empty")
})
test("a stale edit exposes matching current source without applying an approximate replacement", () => {
  const source = "export function get(log) {\n  log.record(410, 'gone');\n}"
  expect(() => replaceSource(source, "log.record(410);", "log.record(200);")).toThrow(
    '"source":"  log.record(410, \'gone\');"',
  )
  expect(() => replaceSource(source, "totally unrelated value", "new")).not.toThrow(/Existing source lines/)
})

test("the model receives the authorized revision separately from displayed file lines", () => {
  const digest = "1".repeat(64)
  const output = "<path>/p/art.txt</path>\n<type>file</type>\n<content>\n3: brush\n</content>\n\n(Showing lines 3-3 of 5. Use offset=4 to continue.)"
  const display = {type: "file", path: "/p/art.txt", sourceHash: digest}
  const projected = modelReadOutput(output, display)
  expect(projected).toContain("Observed file SHA-256: " + digest)
  expect(projected).toEndWith("Source lines 3-3 follow:\nbrush")
  for (const other of [{...display, type: "directory"}, {...display, path: "/p/other"}, {...display, sourceHash: "untrusted"}])
    expect(modelReadOutput(output, other)).toBe(modelReadOutput(output))
  expect(modelReadOutput("not an authorized file display", display)).toBe("not an authorized file display")
})
