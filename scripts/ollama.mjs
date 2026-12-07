import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export function run(program, args, options = {}) {
  const result = spawnSync(program, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${program} exited with ${result.status ?? result.signal}`);
}

export async function ensureOllama(start) {
  const windows = process.platform === "win32";
  let executable = "ollama";
  const installed = () => spawnSync(executable, ["--version"], { stdio: "ignore" }).status === 0;
  if (!installed()) {
    if (windows) {
      executable = join(process.env.LOCALAPPDATA ?? homedir(), "Programs", "Ollama", "ollama.exe");
      if (!installed()) run("winget", ["install", "--id", "Ollama.Ollama", "--exact", "--source", "winget"]);
    } else {
      const staging = mkdtempSync(join(tmpdir(), "sovereign-ollama-"));
      try {
        const installer = join(staging, "install.sh");
        run("curl", ["--fail", "--show-error", "--silent", "--location", "https://ollama.com/install.sh", "--output", installer]);
        run("sh", [installer]);
      } finally {
        rmSync(staging, { recursive: true, force: true });
      }
    }
    if (!installed()) throw new Error("The Ollama installation did not provide a working CLI.");
  }
  if (!start) return;
  const ready = async () => {
    try {
      const response = await fetch("http://127.0.0.1:11434/api/version", { signal: AbortSignal.timeout(1000) });
      return response.ok && typeof (await response.json()).version === "string";
    } catch { return false; }
  };
  if (await ready()) return;
  const service = spawn(executable, ["serve"], {
    detached: true, stdio: "ignore", windowsHide: true,
    env: { ...process.env, OLLAMA_HOST: "127.0.0.1:11434" },
  });
  service.unref();
  for (let i = 0; i < 30; i++) {
    if (await ready()) return;
    if (service.exitCode !== null) break;
    await delay(500);
  }
  throw new Error("Ollama did not become ready at 127.0.0.1:11434.");
}
