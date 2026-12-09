import { expect, test } from "bun:test"
import { managedTunnel } from "../../src/services/cli-backend/managed-tunnel"

const app = "C:\\Portable Sovereign\\VSCode-win32-x64\\resources\\app"
const endpoint = "http://127.0.0.1:11435"
const env = {
  SystemRoot: "C:\\Windows",
  SOVEREIGN_BACKEND_LAUNCHER: "C:\\Portable Sovereign\\Open-Sovereign-Ubuntu.ps1",
  SOVEREIGN_BACKEND_PEER: "model-host",
  SOVEREIGN_BACKEND_LABEL: endpoint,
}

test("uses the packaged launcher and the port selected at startup", () => {
  expect(managedTunnel(endpoint, app, env)).toEqual({
    launcher: env.SOVEREIGN_BACKEND_LAUNCHER,
    peer: "model-host",
    port: "11435",
    powershell: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
  })
  expect(managedTunnel("http://127.0.0.1", app, { ...env, SOVEREIGN_BACKEND_LABEL: "http://127.0.0.1:80" })?.port).toBe("80")
})

test("custom endpoints, other scripts and launches without a peer cannot start a tunnel", () => {
  for (const address of ["http://model-host:11435", endpoint + "/my-service", "http://127.0.0.1:11434"]) {
    expect(managedTunnel(address, app, env)).toBeUndefined()
  }
  expect(managedTunnel(endpoint, app, { ...env, SOVEREIGN_BACKEND_LAUNCHER: "C:\\Other\\Open-Sovereign-Ubuntu.ps1" })).toBeUndefined()
  expect(managedTunnel(endpoint, app, { ...env, SOVEREIGN_BACKEND_PEER: "" })).toBeUndefined()
  expect(managedTunnel(endpoint, app, { ...env, SOVEREIGN_BACKEND_LABEL: "Ubuntu Ollama" })).toBeUndefined()
})
