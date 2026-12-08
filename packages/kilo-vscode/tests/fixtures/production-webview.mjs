import { fileURLToPath } from "node:url"
import { chromium } from "playwright-core"

// Run after bundle:production to exercise the same file served by the packaged extension.
const dist = fileURLToPath(new URL("../../dist/", import.meta.url))
export async function withWebview(run) {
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
    await run(page, errors)
  } finally {
    await browser.close()
  }
}
