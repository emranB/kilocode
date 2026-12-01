import { describe, expect, it } from "bun:test"
import { TelemetryProxy } from "../../src/services/telemetry/telemetry-proxy"
import { TelemetryEventName } from "../../src/services/telemetry/types"

describe("Sovereign telemetry", () => {
  it("keeps telemetry disabled and sends zero requests", async () => {
    let requests = 0
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        requests++
        return Response.json({ enabled: true })
      },
    })
    try {
      const proxy = TelemetryProxy.getInstance()
      proxy.configure(server.url.href, "test")
      proxy.setHostEnabled(true)
      TelemetryProxy.capture(Object.values(TelemetryEventName)[0]!)
      expect(await proxy.setLevel(true)).toBe(false)
      expect(await proxy.level()).toBe(false)
      expect(requests).toBe(0)
    } finally {
      server.stop(true)
    }
  })
})
