import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

// Run after bundle:production to exercise the same file served by the packaged extension.
const dist = fileURLToPath(new URL("../../dist/", import.meta.url))
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
try {
  const page = await browser.newPage()
  const origin = "http://127.0.0.1:17891"
  const errors = []
  page.on("pageerror", (error) => errors.push(error.message))
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><link rel="stylesheet" href="/webview.css"><div id="root"></div><script src="/webview.js"></script></html>',
      })
    if (/^\/[\w.-]+\.(js|css|woff2?|ttf)$/.test(url.pathname))
      return route.fulfill({ path: dist + url.pathname.slice(1) })
    return route.fulfill({ status: 404 })
  })
  await page.addInitScript(() => {
    let state
    window.messagesToHost = []
    window.acquireVsCodeApi = () => ({
      postMessage: (message) => window.messagesToHost.push(message),
      getState: () => state,
      setState: (next) => {
        state = next
      },
    })
  })
  await page.goto(origin)
  await page.waitForFunction(() => window.messagesToHost.some((message) => message.type === "webviewReady"))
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
} finally {
  await browser.close()
}
