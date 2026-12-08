import assert from "node:assert/strict"
import { withWebview } from "./production-webview.mjs"

await withWebview(async (page, errors) => {
  const sid = process.argv[2] ?? "ses_production_stop"
  await page.evaluate((sid) => {
    const send = (data) => window.postMessage(data, window.origin)
    const session = {
      id: sid,
      title: "Stop qualification",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    }
    send({ type: "ready", serverInfo: { port: 1 } })
    send({ type: "workStyleLoaded", style: "skipped" })
    send({ type: "sessionsLoaded", sessions: [session] })
    send({ type: "openSession", sessionID: sid })
    send({ type: "messagesLoaded", sessionID: sid, messages: [] })
    send({ type: "sessionStatus", sessionID: sid, status: "busy" })
  }, sid)
  try {
    await page.getByRole("button", { name: "Stop", exact: true }).click({ timeout: 8000 })
  } catch (error) {
    throw new Error(
      JSON.stringify({
        errors,
        text: (await page.locator("body").innerText()).slice(0, 700),
        messages: await page.evaluate(() => window.messagesToHost.map((message) => message.type)),
      }),
      { cause: error },
    )
  }
  const messages = await page.evaluate(() => window.messagesToHost.filter((message) => message.type === "abort"))
  assert.deepEqual(messages, [{ type: "abort", sessionID: sid, scope: "tree" }])
  console.log("CHAT_STOP " + JSON.stringify(messages[0]))
})
