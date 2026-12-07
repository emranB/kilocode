import { isAbsolute, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

// V8 can report a promise callback overflow while a test is awaiting a callback
// that will never arrive. Require the complete terminal diagnostic in the check's cwd.
function terminalCallbackOverflow(text: string, directory: string) {
  const frame = /(?:^|\n)Exception in PromiseRejectCallback:\r?\n((?:file:\/\/\/|\/|[A-Za-z]:[\\/])[^\r\n]+?):[1-9]\d*(?::[1-9]\d*)?\r?\n[^\r\n]+\r?\n[ \t]*\^+[ \t]*\r?\n(?:[ \t]*\r?\n)*RangeError: Maximum call stack size exceeded$/.exec(text.trimEnd());
  if (!frame) return false;
  let file = frame[1];
  if (file.startsWith("file://")) {
    try { file = fileURLToPath(file); } catch { return false; }
  }
  const local = relative(directory, file);
  return !!local && !isAbsolute(local) && local !== ".." && !local.startsWith(".." + sep);
}

// A failed test followed by silence can leave a listener keeping its runner alive.
// Quiet tests have no deadline. Every additional byte resets the observation clock.
export function failedTestWatchdog(command: string | readonly string[], value = process.env.SOVEREIGN_FAILED_TEST_IDLE_MS, directory = process.cwd()) {
  const argv = typeof command === "string" ? command.trim().split(/\s+/) : command;
  if (!/^(?:.*[\\/])?node(?:\.exe)?$/i.test(argv[0]?.replace(/^["']|["']$/g, "") ?? "") ||
      !argv.includes("--test") || (typeof command === "string" && /[|;&<>]/.test(command))) return;
  const duration = value === undefined ? 60000 : Number(value);
  if (!Number.isSafeInteger(duration) || duration < 0) throw new Error("Invalid SOVEREIGN_FAILED_TEST_IDLE_MS");
  if (duration === 0) return;
  let lastBytes = -1;
  let changedAt = 0;
  let sawFailure = false;
  let runtimeFault = false;
  return {
    pollMs: Math.min(1000, duration),
    inspect(bytes: number, excerpt: () => string, now: number) {
      if (bytes !== lastBytes) {
        lastBytes = bytes;
        changedAt = now;
        const text = excerpt().replace(/\u001b\[[0-9;]*m/g, "");
        runtimeFault = terminalCallbackOverflow(text, directory);
        sawFailure ||= text.split(/\r?\n/).some(line => !/\s#\s*(?:todo|skip)\b/i.test(line) &&
          /^(?:✖ .+ \([\d.]+(?:ms|[µμun]?s)\)|not ok \d+ - .+)$/.test(line));
      }
      if ((sawFailure || runtimeFault) && now - changedAt >= duration) {
        const reason = sawFailure ? "Test runner reported a failed test" : "Node reported a promise callback stack overflow before the test verdict";
        return reason + " and produced no further output for " + duration +
          " ms. Verification stopped before the command exited.";
      }
    },
  };
}
