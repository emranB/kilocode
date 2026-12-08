// Bound to the verifier's private namespace alongside the pinned Playwright
// runtime. Preserve the original operation and exception, including timeout.
const { chromium } = require("/run/playwright")
const patched = new WeakSet()
const pages = new WeakMap()
let observed = false

function localAddress(value) {
  try {
    const url = new URL(value)
    if (["http:", "https:"].includes(url.protocol) && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
      return { path: url.pathname.slice(0, 140), query: url.href.split("#")[0].includes("?") }
  } catch {}
}

function append(events, record) {
  if (events.length === 6) events.shift()
  events.push(record)
}

async function report(locator, error) {
  if (observed || error?.name !== "TimeoutError") return
  const page = locator.page()
  const location = localAddress(page.url())
  if (!location) return
  observed = true
  process.stderr.write(
    "[sovereign browser page] " + JSON.stringify({ location, events: pages.get(page)?.events || [] }) + "\n",
  )
  const snapshot = await page.locator("body").ariaSnapshot({ timeout: 750 })
  const controls = []
  for (const line of snapshot.slice(0, 96000).split("\n")) {
    // Values and non-interactive page text are not needed for locator feedback.
    const match =
      /^\s*-\s+(button|checkbox|combobox|link|menuitem|option|radio|slider|spinbutton|switch|tab|textbox)\b(?:\s+("(?:\\.|[^"\\])*"))?/.exec(
        line,
      )
    if (!match) continue
    let name = ""
    if (match[2]) {
      try {
        name = JSON.parse(match[2]).slice(0, 120)
      } catch {}
    }
    controls.push({ role: match[1], name })
    if (controls.length === 24) break
  }
  process.stderr.write("[sovereign browser controls] " + JSON.stringify(controls) + "\n")
  const role = /getByRole\(['"]([a-z]+)['"]/.exec(String(error.message))?.[1]
  const names = [...new Set(controls.filter((control) => control.role === role).map((control) => control.name))].slice(
    0,
    3,
  )
  const associations = []
  for (const name of names) {
    const shapes = await page.getByRole(role, { name, exact: true }).evaluateAll((elements) =>
      elements.slice(0, 2).map((element) => {
        const describe = (node) => ({
          tag: node.localName,
          children: Array.from(node.children)
            .slice(0, 5)
            .map((child) => child.localName),
        })
        const labelledBy = (element.getAttribute("aria-labelledby") || "")
          .trim()
          .split(/\s+/)
          .slice(0, 3)
          .map((id) => id && element.ownerDocument.getElementById(id))
          .filter(Boolean)
        return {
          control: describe(element),
          labels: Array.from(element.labels || [])
            .slice(0, 3)
            .map(describe),
          labelledBy: labelledBy.map(describe),
          hasAriaLabel: element.hasAttribute("aria-label"),
        }
      }),
    )
    if (shapes.length) associations.push({ role, name, shapes })
  }
  if (associations.length)
    process.stderr.write("[sovereign accessible name sources] " + JSON.stringify(associations) + "\n")
}

function observePage(page) {
  if (pages.has(page)) return pages.get(page).ready
  const events = []
  // Chromium includes a URL, line and column for parser exceptions even when
  // the corresponding Playwright Error has no JavaScript stack.
  const ready = (async () => {
    const session = await page.context().newCDPSession(page)
    session.on("Runtime.exceptionThrown", ({ exceptionDetails: fault }) => {
      const address = localAddress(fault.url)
      if (!address || !Number.isSafeInteger(fault.lineNumber) || fault.lineNumber < 0) return
      const detail = fault.exception?.description?.split("\n")[0] || fault.text
      append(events, {
        type: "exception",
        ...address,
        line: fault.lineNumber + 1,
        column: fault.columnNumber + 1,
        detail: String(detail).slice(0, 180),
      })
    })
    await session.send("Runtime.enable")
  })().catch(() => {})
  pages.set(page, { events, ready })
  page.on("response", (response) => {
    const address = localAddress(response.url())
    if (!address) return
    const request = response.request()
    if (request.isNavigationRequest() || response.status() >= 400)
      append(events, { type: request.resourceType(), method: request.method(), ...address, status: response.status() })
  })
  page.on("pageerror", (error) => {
    if (localAddress(page.url()))
      append(events, { type: "pageerror", name: error.name, message: error.message.slice(0, 180) })
  })
  const proto = Object.getPrototypeOf(page.locator("body"))
  if (patched.has(proto)) return ready
  patched.add(proto)
  for (const name of ["waitFor", "click", "check", "uncheck", "fill", "selectOption"]) {
    const method = proto[name]
    if (typeof method !== "function") continue
    proto[name] = async function (...args) {
      try {
        return await method.apply(this, args)
      } catch (error) {
        try {
          await report(this, error)
        } catch {}
        throw error
      }
    }
  }
  return ready
}

const launch = chromium.launch
chromium.launch = async function (...args) {
  const browser = await launch.apply(this, args)
  const newContext = browser.newContext
  browser.newContext = async function (...args) {
    const context = await newContext.apply(this, args)
    context.on("page", observePage)
    const createPage = context.newPage
    context.newPage = async function (...args) {
      const page = await createPage.apply(this, args)
      await observePage(page)
      return page
    }
    return context
  }
  const newPage = browser.newPage
  browser.newPage = async function (...args) {
    const page = await newPage.apply(this, args)
    await observePage(page)
    return page
  }
  return browser
}
