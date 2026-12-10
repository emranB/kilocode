import { createHash, randomBytes } from "node:crypto"
import { open, writeFile } from "node:fs/promises"
import path from "node:path"
import { registeredPublicTest } from "./edit-build"
import type { ImmutableInputs } from "./immutable-inputs"

const comparison = /^(\s*)([A-Za-z_]\w*)\(\s*(([A-Za-z_]\w*)\([\w\s,&+*\-]*\))\s*==\s*([A-Za-z_]\w*|-?\d+[uUlL]*)\s*\);\s*$/

export interface CComparisonTrace {
  command: string
  file: string
  sourceHash: string
  firstLine: number
  steps: { line: number; actual: string; expected: string; passed: boolean }[]
}

// Only pair a partial public result with the implementation read on that snapshot.
export function hasCheckedComparisons(
  checkpoint: { tree: string; source: string; cComparisons?: CComparisonTrace } | undefined,
  tree: string | undefined,
  command: string | undefined,
  inputs: ImmutableInputs | undefined,
  observedHash: string | undefined,
) {
  const trace = checkpoint?.cComparisons
  if (!checkpoint || !trace || checkpoint.tree !== tree || trace.command !== command) return false
  if (inputs?.[trace.file] !== trace.sourceHash || !observedHash) return false
  return trace.steps.at(-1)?.passed === false && trace.steps.some(step => step.passed) &&
    createHash("sha256").update(checkpoint.source).digest("hex") === observedHash
}

// A shorter trace alone proves nothing. Require the same observed prefix up to
// a comparison that previously passed and now fails on the same expected value.
export function regressedComparison(previous?: CComparisonTrace, current?: CComparisonTrace) {
  if (!previous || !current) return
  if (previous.command !== current.command || previous.file !== current.file || previous.sourceHash !== current.sourceHash) return
  if (previous.firstLine !== current.firstLine || !current.steps.length || current.steps.length >= previous.steps.length) return
  const index = current.steps.length - 1
  for (let i = 0; i <= index; i++) {
    const before = previous.steps[i]
    const now = current.steps[i]
    if (!before.passed || before.line !== now.line || before.expected !== now.expected) return
    if (i < index && (!now.passed || before.actual !== now.actual)) return
  }
  const failed = current.steps[index]
  if (failed.passed) return
  return `${current.file}:${failed.line} previously returned ${previous.steps[index].actual}, expected ${failed.expected}. ` +
    `It now returns ${failed.actual}. The earlier check reached ${previous.file}:${previous.steps.at(-1)!.line}.`
}

function location(text: string, cwd: string) {
  for (const line of text.split("\n")) {
    const match = /(?:^|\s)([^\s:'"]+\.c):(\d{1,6}):\s*(.*)/.exec(line)
    if (!match) continue
    const file = path.isAbsolute(match[1]) ? path.relative(cwd, match[1]) : match[1]
    if (!/^(?:[\w.-]+\/)*[\w.-]+\.c$/.test(file) || file.split("/").includes("..")) continue
    return { file, line: Number(match[2]), message: match[3] }
  }
}

async function pinned(stage: string, file: string, inputs: ImmutableInputs) {
  if (!Object.hasOwn(inputs, file)) return
  await using handle = await open(path.join(stage, file), "r")
  const stat = await handle.stat()
  if (!stat.isFile() || stat.size > 256_000) return
  const data = await handle.readFile()
  if (createHash("sha256").update(data).digest("hex") === inputs[file]) return data
}

export async function cAssertionTrace(
  stage: string,
  cwd: string,
  command: string,
  original: { exit: number | null; output: string },
  inputs: ImmutableInputs,
  replay: () => Promise<{ exit: number | null; output: string; outputPath?: string }>,
): Promise<{ text: string; comparisons: CComparisonTrace | undefined } | undefined> {
  const site = location(original.output, cwd)
  const driver = /^node ((?:[\w.-]+\/)*[\w.-]+\.[cm]?js)$/.exec(command)?.[1]
  if (!original.exit || !site || !driver || driver.split("/").includes("..")) return
  const manifest = await pinned(stage, "sovereign.verify.json", inputs)
  if (!manifest || registeredPublicTest(manifest.toString()) !== command || !(await pinned(stage, driver, inputs))) return
  const data = await pinned(stage, site.file, inputs)
  if (!data) return
  const lines = data.toString().split("\n")
  const failed = comparison.exec(lines[site.line - 1] ?? "")
  if (!failed || !site.message.replace(/\s/g, "").includes((failed[3] + "==" + failed[5]).replace(/\s/g, ""))) return

  const token = "c_trace_" + randomBytes(8).toString("hex")
  const expressions = new Map<number, string>()
  for (let i = Math.max(0, site.line - 40); i < site.line; i++) {
    const match = comparison.exec(lines[i])
    if (!match || match[3].length > 180 || match[2] !== failed[2] || match[4] !== failed[4] ||
        lines[i - 1]?.trimEnd().endsWith("\\")) continue
    const [, indent, macro, call, , expected] = match
    expressions.set(i + 1, call + " == " + expected)
    const a = token + "_a"
    const b = token + "_b"
    const equal = token + "_equal"
    const common = "(__typeof__(" + a + " + " + b + "))"
    lines[i] = indent + [
      "do {",
      `__auto_type ${a} = (${call}); __auto_type ${b} = (${expected});`,
      `int ${equal} = ${common}${a} == ${common}${b};`,
      `${token}_num(${a})(${token}_left, ${a}); ${token}_num(${b})(${token}_right, ${b});`,
      `${token}_record(${i + 1}, ${equal}); ${macro}(${equal});`,
      "} while (0);",
    ].join(" ")
  }
  if (!expressions.has(site.line)) return
  const types = ["_Bool", "char", "signed char", "unsigned char", "short", "unsigned short", "int",
    "unsigned int", "long", "unsigned long", "long long", "unsigned long long"]
  // The compiler selects the integer printer. Other C types cannot generate a trace.
  const header = [
    "#include <inttypes.h>", "#include <stdio.h>",
    `static inline void ${token}_s(char *out, intmax_t x) { snprintf(out,32,"%" PRIdMAX,x); }`,
    `static inline void ${token}_u(char *out, uintmax_t x) { snprintf(out,32,"%" PRIuMAX,x); }`,
    "#define " + token + "_num(x) _Generic((x)," + types.map(t => t + ":" + token +
      (t.startsWith("unsigned") || t === "_Bool" ? "_u" : "_s")).join(",") + ")",
    `static _Thread_local char ${token}_left[32], ${token}_right[32];`,
    `static inline void ${token}_record(unsigned line, int equal) {`,
    "  static _Thread_local char history[8][96];",
    "  static _Thread_local unsigned next, count, reported;",
    `  snprintf(history[next],96,"%u %s %s %d",line,${token}_left,${token}_right,equal);`,
    "  next = (next + 1) % 8;",
    "  if (count < 8) ++count;",
    "  if (equal || reported) return;",
    "  reported = 1;",
    `  for (unsigned i=0; i<count; ++i) fprintf(stderr,"${token} %s\\n",history[(next+8-count+i)%8]);`,
    "}", "#line 1",
  ].join("\n")
  // The stage is a private projection owned by this check. Keep the original receipt and bytes.
  const file = path.join(stage, site.file)
  try {
    await writeFile(file, header + "\n" + lines.join("\n"))
    const result = await replay()
    const repeated = location(result.output, cwd)
    if (result.exit !== original.exit || repeated?.file !== site.file || repeated.line !== site.line) return
    const pattern = new RegExp("^" + token + " (\\d+) (-?\\d+) (-?\\d+) ([01])$", "gm")
    const rows = Array.from(result.output.matchAll(pattern)).slice(-8)
    const last = rows.at(-1)
    if (!last || +last[1] !== site.line || last[4] !== "0" || rows.some(r => !expressions.has(+r[1]))) return
    const trace = rows.map(r => `${site.file}:${r[1]} ${expressions.get(+r[1])} returned ${r[2]}, expected ${r[3]}`)
    if (result.outputPath) trace.push("Replay output: " + result.outputPath)
    // A full ring can omit earlier visits. A repeated line can represent a
    // different loop iteration. Keep both in the display but out of comparisons.
    const steps = rows.map(row => ({ line: Number(row[1]), actual: row[2], expected: row[3], passed: row[4] === "1" }))
    const comparable = rows.length < 8 && new Set(steps.map(step => step.line)).size === steps.length
    const comparisons = comparable ? {
      command,
      file: site.file,
      sourceHash: inputs[site.file],
      firstLine: expressions.keys().next().value!,
      steps,
    } : undefined
    return { text: "Public C comparison replay:\n" + trace.join("\n"), comparisons }
  } finally {
    await writeFile(file, data)
  }
}
