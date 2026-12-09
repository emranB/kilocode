import { spawn } from "node:child_process"
import { once } from "node:events"
import { lstat } from "node:fs/promises"
import { win32 } from "node:path"

export function managedTunnel(endpoint: string, appRoot: string, env: NodeJS.ProcessEnv) {
  const peer = env.SOVEREIGN_BACKEND_PEER
  const optedIn = env.SOVEREIGN_BACKEND_LAUNCHER
  const launchEndpoint = env.SOVEREIGN_BACKEND_LABEL ?? ""
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/.exec(launchEndpoint)?.[1]
  if (!port || Number(port) > 65535 || new URL(launchEndpoint).origin !== endpoint) return
  if (!peer || !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(peer)) return
  if (!optedIn || !win32.isAbsolute(optedIn) || !env.SystemRoot || !win32.isAbsolute(env.SystemRoot)) return
  const launcher = win32.resolve(appRoot, "../../..", "Open-Sovereign-Ubuntu.ps1")
  if (win32.relative(launcher, optedIn) !== "") return
  return {
    launcher,
    peer,
    port,
    powershell: win32.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe"),
  }
}

export async function recoverManagedTunnel(error: unknown, endpoint: string, appRoot: string) {
  if (process.platform !== "win32" || !(error instanceof Error)) return false
  if ((error.cause as NodeJS.ErrnoException | undefined)?.code !== "ECONNREFUSED") return false
  const tunnel = managedTunnel(endpoint, appRoot, process.env)
  if (!tunnel || !(await lstat(tunnel.launcher)).isFile()) return false
  // SSH keeps running after the launcher exits. A pipe inherited by SSH would leave Connect waiting.
  const child = spawn(tunnel.powershell,
    ["-NoProfile", "-NonInteractive", "-File", tunnel.launcher, "-Peer", tunnel.peer, "-TunnelOnly"], {
      cwd: win32.dirname(tunnel.launcher),
      env: { ...process.env, SOVEREIGN_TUNNEL_PORT: tunnel.port },
      stdio: "ignore",
      timeout: 90000,
      windowsHide: true,
    })
  const [status] = await once(child, "exit")
  return status === 0
}
