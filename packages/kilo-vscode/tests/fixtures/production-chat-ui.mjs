import assert from "node:assert/strict"
import { withWebview } from "./production-webview.mjs"

await withWebview(async (page, errors) => {
  page.setDefaultTimeout(6000)
  const send = (data) => page.evaluate((message) => window.postMessage(message, window.origin), data)
  const sid = "ses_presentation"
  const models = ["gemma4:e4b-it-q4_K_M", "gemma4:26b-a4b-it-qat"]
  const suite = { suite: "gemma", models: [], strongest: "", autoEscalation: true, thinkMode: false }
  const cmd = "printf '%s\\n' alpha beta"
  const output = "alpha\nbeta"
  const session = { id: sid, title: "Command review", createdAt: new Date().toISOString() }
  for (const message of [
    { type: "ready", serverInfo: { port: 1 } },
    { type: "workStyleLoaded", style: "skipped" },
    { type: "sessionsLoaded", sessions: [session] },
    { type: "openSession", sessionID: sid },
    { type: "sovereignBackend", value: { status: "connected", endpoint: "127.0.0.1:11434" } },
    {
      type: "providersLoaded",
      ready: true,
      connected: ["ollama"],
      providers: {
        ollama: {
          id: "ollama",
          name: "Ollama",
          models: Object.fromEntries(models.map((id) => [id, { id, name: id }])),
        },
      },
      defaults: {},
      authMethods: {},
      authStates: {},
    },
    { type: "modelSuite", value: suite },
  ])
    await send(message)

  const messages = ["user", "assistant"].map((role, i) => ({
    model: { providerID: "ollama", modelID: models[i] },
    providerID: "ollama",
    modelID: models[i],
    id: "msg_" + i,
    role,
    sessionID: sid,
    createdAt: session.createdAt,
    time: { created: i + 1, completed: i + 2 },
    parts: (i
      ? [
          { type: "text", text: "Found **two topics**." },
          {
            type: "tool",
            tool: "bash",
            callID: "shell",
            state: { status: "completed", input: { command: cmd }, title: "List topics", output, metadata: {} },
          },
          {
            type: "tool",
            tool: "read",
            callID: "read",
            state: { status: "error", input: { filePath: "missing.txt" }, error: "File not found: missing.txt" },
          },
        ]
      : [{ type: "text", text: "Show the available topics." }]
    ).map((part, j) => ({
      ...part,
      id: "prt_" + i + j,
      sessionID: sid,
      messageID: "msg_" + i,
    })),
  }))
  await send({ type: "messagesLoaded", sessionID: sid, messages })
  const terminal = page.locator('[data-component="bash-output"]')
  await page.getByText("Show the available topics.").first().waitFor()
  await page.getByText("two topics", { exact: true }).first().waitFor()
  const code = terminal.locator('[data-slot="bash-section-code"]')
  await page.waitForFunction(() => document.querySelectorAll('[data-slot="bash-section-code"] code').length === 2)
  assert.equal((await code.first().textContent()).trim(), cmd)
  assert.equal((await code.last().textContent()).trim(), output)
  const failure = page.locator('[data-component="tool-error"]')
  await failure.getByText("File not found", { exact: true }).waitFor()
  await failure.getByText("missing.txt", { exact: true }).waitFor()
  await page.locator(".model-handoff").getByText("Model handoff").waitFor()
  for (const width of [320, 420, 900]) {
    await page.setViewportSize({ width, height: 740 })
    for (const section of await terminal.locator('[data-slot="bash-terminal"]').all()) {
      const head = await section.locator('[data-slot="bash-heading"]').boundingBox()
      const body = await section.locator('[data-slot="bash-section-code"]').boundingBox()
      assert.ok(head && body && head.y + head.height <= body.y + 1)
      assert.ok(body.x >= 0 && body.x + body.width <= width + 1)
    }
  }

  const shell = messages[1].parts[1]
  shell.state = { status: "running", input: { command: cmd }, metadata: { output: "alpha" } }
  await send({ type: "messagesLoaded", sessionID: sid, messages })
  await page.waitForFunction(
    () =>
      document.querySelector('[data-kind="output"] [data-slot="bash-section-code"]')?.textContent.trim() === "alpha",
  )
  shell.state = { status: "completed", input: { command: cmd }, output, metadata: {} }
  await send({ type: "messagesLoaded", sessionID: sid, messages })
  await page.waitForFunction(
    (expected) =>
      document.querySelector('[data-kind="output"] [data-slot="bash-section-code"]')?.textContent.trim() === expected,
    output,
  )

  const verify = {
    id: "prt_verify",
    messageID: "msg_1",
    sessionID: sid,
    type: "tool",
    tool: "background_process",
    callID: "verify",
    state: {
      status: "completed",
      title: "Verify project",
      output: "",
      input: { action: "verify_project" },
      metadata: {
        checks: [
          { name: "build", passed: true, output: "Build complete" },
          { name: "browser", passed: false, output: "Expected a checkbox" },
        ],
      },
    },
  }
  messages[1].parts.push(verify)
  await send({ type: "messagesLoaded", sessionID: sid, messages })
  const checks = page.locator(".sovereign-verification")
  await checks.getByText("Expected a checkbox").waitFor()
  await checks.getByText("build", { exact: true }).click()
  await checks.getByText("Build complete").waitFor()
  await page.setViewportSize({ width: 350, height: 640 })
  await page.locator(".sovereign-workspace-model button[aria-haspopup]").click()
  const panel = page.getByRole("region", { name: "Model suite" })
  assert.equal(await panel.getByRole("button", { name: "Gemma", exact: true }).getAttribute("aria-pressed"), "true")
  await panel.getByRole("button", { name: "Custom", exact: true }).click()
  await send({ type: "modelSuite", value: { ...suite, suite: "custom", models: ["ollama/" + models[0]] } })
  await panel.getByRole("button", { name: "Add escalation" }).click()
  await panel.getByRole("combobox", { name: "Escalation 1", exact: true }).selectOption("ollama/" + models[1])
  await panel.getByLabel("Think Mode").check()
  await send({
    type: "modelSuite",
    value: { ...suite, suite: "custom", models: ["ollama/" + models[0]], thinkMode: true },
  })
  assert.equal(
    await panel.getByRole("combobox", { name: "Escalation 1", exact: true }).inputValue(),
    "ollama/" + models[1],
  )
  assert.equal(await panel.getByLabel("Full Access").isChecked(), false)
  await panel.getByRole("button", { name: "Apply models" }).click()
  await page.waitForFunction(() =>
    window.messagesToHost.some((m) => m.type === "setModelSuite" && m.value.models.length === 2),
  )
  await page.keyboard.press("Escape")
  await panel.waitFor({ state: "hidden" })
  await send({
    type: "permissionRequest",
    permission: {
      id: "perm_test",
      sessionID: sid,
      toolName: "bash",
      patterns: [cmd],
      always: [],
      args: { command: cmd },
    },
  })
  const approval = page.locator('[data-slot="permission-command"]')
  await approval.waitFor()
  assert.ok((await approval.innerText()).includes("alpha beta"))
  await approval.getByRole("button").focus()
  assert.ok(await approval.getByRole("button").evaluate((el) => getComputedStyle(el).opacity !== "0"))
  assert.deepEqual(errors, [])
  console.log("Chat responses, command layout at three widths, model settings and keyboard dismissal passed.")
})
