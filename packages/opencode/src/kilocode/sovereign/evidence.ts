import { basename } from "node:path"

export const experiment = () => {
  const mode = process.env.SOVEREIGN_REPAIR_EXPERIMENT
  return mode === "diagnostics" || mode === "focused" ? mode : undefined
}

export type Check = {
  name: string
  passed: boolean
  stalled?: boolean
  elapsedMs?: number
  reused?: boolean
  output: string
  raw?: string
  outputPath?: string
  outputBytes?: number
  processID?: string
  command?: string
  evidence?: Evidence
}
type Evidence = ReturnType<typeof evidence>

export function firstFault(lines: string[]) {
  return lines.find((line) => /: (?:fatal error|error|runtime error): /.test(line))
}

export function evidence(name: string, code: number | null, raw: string, root: string, reportedTestFailure = false) {
  const lines = raw
    .replaceAll(root + "/", "")
    .trim()
    .split(/\r?\n/)
  const excerpt = lines.slice(-16).join("\n").slice(-2000)
  const assertion = lines.find((line) => line.startsWith("Check failed at "))
  const fault = firstFault(lines)
  const detail = fault ?? assertion ?? lines.find((line) => /^(?:AssertionError|FAIL:|ERROR:)/.test(line)) ?? excerpt
  const location = detail.match(/(?:^|at )([^\s:]+\.\w+):(\d+)(?::(\d+))?/)
  const where = location ? basename(location[1]) + ":" + location[2] : undefined
  const expected = assertion?.match(/ == (\w+)\s*$/)?.[1]
  const start = lines.findLastIndex((line) => line.startsWith("PUBLIC_INIT "))
  const samples = lines.slice(start < 0 ? 0 : start + 1).filter((line) => line.startsWith("PUBLIC_SAMPLE "))
  const pending = lines.findLast((line) => line.startsWith("PUBLIC_INPUT "))
  const input = start < 0 ? undefined : [lines[start], ...samples, ...(fault && pending ? [pending] : [])].slice(-20)
  const actual = fault ? undefined : samples.at(-1)?.match(/ actual=(\S+)/)?.[1]
  const kind =
    (code === null && !reportedTestFailure) || code === 126 || code === 127
      ? "backend"
      : name === "build" || (fault && /: (?:fatal )?error: /.test(fault))
        ? "build"
        : "behavior"
  const identity = [
    name,
    kind,
    where,
    detail
      .replace(/.*Check failed at [^ ]+: /, "")
      .replace(/^.*?:\d+(?::\d+)?: /, "")
      .slice(0, 400),
  ].join("|")
  return {
    name,
    code,
    kind,
    identity,
    location: where,
    detail: detail.slice(0, 1200),
    expected,
    actual,
    input,
    excerpt,
    buildable: (name === "build" && code === 0) || lines.includes("PUBLIC_BUILD passed") || !!assertion,
    observed: lines.filter((line) => line.startsWith("PUBLIC_SAMPLE ")).length,
  }
}

// Extract only what the approved browser check recorded. A timed-out locator
// describes the expectation. Observations are separate and may be unavailable.
export function browserFailure(output: string) {
  const lines = output.split(/\r?\n/).map(line => line.trim())
  const locator = lines.find(line => /waiting for (?:getBy|locator\()/.test(line))
  if (!locator) return
  const observed = lines.findLast(line => line.startsWith("Observed accessibility tree before browser close: "))
  const location = lines.find(line => /(?:^at | > ).*\.[cm]?[jt]sx?:\d+/.test(line))
  return [locator.slice(0, 600), location?.slice(-240), observed?.slice(0, 1500) ??
    "The check did not record the observed accessible state."].filter(Boolean).join("\n")
}
