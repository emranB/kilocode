export async function inspectPython(script: string, input: object) {
  try {
    const process = Bun.spawn(["/usr/bin/python3", "-I", "-S", "-c", script], {
      cwd: "/", env: {}, stdin: new Blob([JSON.stringify(input)]), stdout: "pipe", stderr: "ignore",
      signal: AbortSignal.timeout(5000),
    })
    const [output, code] = await Promise.all([new Response(process.stdout).text(), process.exited])
    if (code === 0) return JSON.parse(output)
  } catch {
    // Missing or invalid parser output cannot establish source evidence.
  }
}
