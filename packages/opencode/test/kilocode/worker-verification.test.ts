import { expect, test } from "bun:test"
import { Effect } from "effect"
import { workerCheckScope, workerVerification } from "@/kilocode/sovereign/worker-verification"

test("duplicate worker check returns a bounded diagnostic and a changed checkpoint can run again", async () => {
  const scope = { checks: [{name: "test", command: "run-check"}], kind: "suite" as const }
  const guard = workerVerification()
  let tree = "first"
  let calls = 0
  const checkpoint = Effect.sync(() => tree)
  const execute = Effect.sync(() => {
    calls++
    return { title: "Incomplete", output: "failure", metadata: { checks: [
      { name: "test", passed: false, output: "FAIL (timed out after 120000 ms)\nopen handle" },
    ] } }
  })
  const pair = await Effect.runPromise(Effect.all([guard(checkpoint, execute, scope), guard(checkpoint, execute, scope)], { concurrency: 2 }))
  expect(calls).toBe(1)
  expect(pair[0].output).toContain("distinct correction")
  expect(pair[1].output).toContain("unchanged checkpoint first")
  expect(pair[1].output).toContain("open handle")
  tree = "second"
  await Effect.runPromise(guard(checkpoint, execute, scope))
  expect(calls).toBe(2)
})


test("only the registered command in the project working directory shares its check receipt", () => {
  const root = process.cwd()
  const checks = [{ name: "test", command: "run-check" }]
  expect(workerCheckScope("bash", { command: "run-check", workdir: "." }, checks, root)?.checks).toEqual(checks)
  expect(workerCheckScope("bash", { command: "run-check", workdir: "subdir" }, checks, root)).toBeUndefined()
  expect(workerCheckScope("bash", { command: "run-check && build" }, checks, root)).toBeUndefined()
})

test("a different passing check leaves the first command's failed shell receipt available to the suite", async () => {
  const guard = workerVerification()
  const checks = [{ name: "build", command: "build" }, { name: "test", command: "test" }]
  const checkpoint = Effect.succeed("same-tree")
  const execute = (exit: number) => Effect.succeed({ title: "command", output: "observed", metadata: { exit } })
  await Effect.runPromise(guard(checkpoint, execute(1), { kind: "shell", checks: [checks[1]] }))
  const passed = await Effect.runPromise(guard(checkpoint, execute(0), { kind: "shell", checks: [checks[0]] }))
  expect(passed.title).toBe("command")
  const blocked = await Effect.runPromise(guard(checkpoint, Effect.die("suite ran"), { kind: "suite", checks }))
  expect(blocked.output).toContain("Exit code 1")
})
