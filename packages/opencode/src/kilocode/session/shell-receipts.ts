import { Context, Effect, Fiber } from "effect"
import type { Tool } from "@/tool/tool"

type Receipt = Pick<Tool.ExecuteResult, "title" | "metadata" | "output">
type Run = <A extends Receipt>(effect: Effect.Effect<A>) => Effect.Effect<A>

export const RunShell = Context.Reference<Run>("kilo/session/RunShell", { defaultValue: () => (effect) => effect })

export class ShellReceipts {
  private readonly active = new Map<Fiber.Fiber<unknown, unknown>, AbortSignal>()

  run(signal: AbortSignal, complete: (result: Receipt) => Effect.Effect<void>): Run {
    const active = this.active
    return (effect) =>
      Effect.gen(function* () {
        if (signal.aborted) return yield* Effect.interrupt
        const owner = yield* Effect.fiber
        const shell = yield* Effect.forkChild(effect)
        active.set(owner, signal)
        // On SDK cancellation the shell itself kills the process and drains its pipes.
        // Keep its sandbox scope alive until its normal result has been persisted.
        return yield* Fiber.join(shell).pipe(
          Effect.onInterrupt(() => (signal.aborted ? Fiber.join(shell).pipe(Effect.flatMap(complete)) : Effect.void)),
          Effect.ensuring(Effect.sync(() => active.delete(owner))),
        )
      })
  }

  waitForStopped() {
    return Effect.forEach(this.active, ([owner, signal]) => (signal.aborted ? Fiber.await(owner) : Effect.void), {
      discard: true,
    })
  }
}
