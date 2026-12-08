import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { run, ensureOllama } from "./ollama.mjs";

const scripts = fileURLToPath(new URL(".", import.meta.url));
const backend = resolve(scripts, "..");
const root = resolve(backend, "../..");
const [action, ...flags] = process.argv.slice(2);
const docker = action?.endsWith(".docker");
const build = action?.startsWith("build");
if (!["build", "run", "build.docker", "run.docker"].includes(action) ||
    flags.length > 1 || flags.some(flag => !/^--ollama=(true|false)$/.test(flag))) {
  throw new Error("Usage: build or run with optional --ollama=true|false (default false)");
}
const ollama = flags.includes("--ollama=true");
const host = process.platform === "win32" ? "windows" : "linux";
const cli = join(backend, "packages/opencode/dist/@kilocode", `cli-${host}-x64/bin`, host === "windows" ? "kilo.exe" : "kilo");

const state = process.env.SOVEREIGN_STATE_DIR || join(homedir(), ".local/share/sovereign-backend");

function password() {
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const credentials = join(state, "agent.env");
  if (!existsSync(credentials)) {
    try {
      writeFileSync(credentials, "KILO_SERVER_PASSWORD=" + randomBytes(32).toString("hex") + "\n", { mode: 0o600, flag: "wx" });
    } catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const match = /^KILO_SERVER_PASSWORD=(.+)$/m.exec(readFileSync(credentials, "utf8"));
  if (!match) throw new Error("Missing backend password in " + credentials);
  return match[1].trim();
}

async function startNative(args, env) {
  const auth = Buffer.from("kilo:" + env.KILO_SERVER_PASSWORD).toString("base64");
  async function ready() {
    try {
      const response = await fetch("http://127.0.0.1:4096/global/health", {
        headers: { Authorization: "Basic " + auth }, signal: AbortSignal.timeout(1000),
      });
      return response.ok && (await response.json()).healthy;
    } catch { return false; }
  }
  if (await ready()) throw new Error("A backend is already using port 4096. Stop it before launching a new build.");
  const log = join(state, "backend.log");
  const fd = openSync(log, "a", 0o600);
  let child;
  try {
    child = spawn(cli, args, { env, detached: true, windowsHide: true, stdio: ["ignore", fd, fd] });
    await new Promise((ok, fail) => { child.once("spawn", ok); child.once("error", fail); });
  } finally { closeSync(fd); }
  for (let i = 0; i < 120 && child.exitCode === null; i++) {
    if (await ready()) { child.unref(); return; }
    await delay(500);
  }
  if (child.exitCode === null) child.kill();
  throw new Error("Backend startup failed. See " + log);
}

if (docker) {
  const compose = ["compose", "-f", join(scripts, "compose.yaml")];
  if (process.env.SOVEREIGN_GPU === "0") compose.push("-f", join(scripts, "compose.cpu.yaml"));
  const env = { ...process.env, SOVEREIGN_OLLAMA_URL: ollama ? "http://ollama:11434" :
    process.env.SOVEREIGN_OLLAMA_URL || "http://host.docker.internal:11434" };
  if (build) {
    const compiled = process.env.SOVEREIGN_CLI_DIR;
    if (compiled) {
      if (!existsSync(join(compiled, "kilo"))) throw new Error("Missing Linux executable in SOVEREIGN_CLI_DIR.");
      // BuildKit can package an already qualified binary instead of recompiling it.
      const override = JSON.stringify({ services: { agent: { build: { additional_contexts: { compiled: resolve(compiled) } } } } });
      run("docker", [...compose, "-f", "-", "build", "workspace", "agent"], { cwd: root, env, input: override, stdio: ["pipe", "inherit", "inherit"] });
    } else {
      run("docker", [...compose, "build", "workspace", "agent"], { cwd: root, env });
    }
    if (ollama) run("docker", [...compose, "--profile", "ollama", "pull", "ollama"], { env });
  } else {
    if (host === "linux") {
      run("bash", [join(scripts, "Linux/ubuntu22.04/install-workspace-worker.sh")], { env });
      compose.push("-f", join(scripts, "compose.workspace-linux.yaml"));
    }
    for (const name of ["state", "data"]) mkdirSync(join(state, name), { recursive: true });
    env.KILO_SERVER_PASSWORD = password();
    env.SOVEREIGN_STATE_DIR = state;
    if (ollama) run("docker", [...compose, "--profile", "ollama", "up", "-d", "--wait", "ollama"], { env });
    run("docker", [...compose, "up", "-d", "--no-build", "--wait", "agent"], { env });
  }
} else {
  if (ollama) await ensureOllama(!build);
  if (build) {
    run("bun", ["install", "--frozen-lockfile"], { cwd: backend });
    run("bun", ["run", "script/build.ts", "--target=" + (host === "windows" ? "win32-x64" : "linux-x64"), "--skip-install"],
      { cwd: join(backend, "packages/opencode") });
  } else {
    if (!existsSync(cli)) throw new Error("Build the native backend before starting it.");
    const config = execFileSync(process.execPath, [join(root, "src/local-config.mjs")], { encoding: "utf8" });
    mkdirSync(join(state, "state"), { recursive: true });
    const args = ["serve", "--hostname", "127.0.0.1", "--port", "4096"];
    const env = {
      ...process.env, KILO_SERVER_PASSWORD: password(),
      SOVEREIGN_AUTO_SWITCH_FILE: join(state, "state/auto-switch"),
      SOVEREIGN_BACKEND_ENDPOINT_FILE: join(state, "state/sovereign-backend-endpoint"), KILO_CONFIG_CONTENT: config, SOVEREIGN_VERIFY: "1", SOVEREIGN_PARALLEL_MODULE: join(root, "src/plugins/parallel.mjs"),
    };
    if (process.env.SOVEREIGN_BACKGROUND === "1") await startNative(args, env);
    else if (process.platform === "linux") process.execve(cli, [cli, ...args], env);
    else run(cli, args, { env });
  }
}
