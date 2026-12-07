import { randomUUID } from "node:crypto"
import { renameSync, writeFileSync } from "node:fs"
import * as vscode from "vscode"
import { modelSuite } from "@opencode-ai/core/util/sovereign-routing"

export function readModelSuite() {
  const cfg = vscode.workspace.getConfiguration("kilo-code.new")
  return modelSuite(cfg.get("sovereignModelSuite"), cfg.get("sovereignAutoSwitch", true))
}

export function watchModelSuite(file: string) {
  const temporary = file + "." + randomUUID()
  const write = () => {
    writeFileSync(temporary, JSON.stringify(readModelSuite()), { mode: 0o600 })
    renameSync(temporary, file)
  }
  write()
  return vscode.workspace.onDidChangeConfiguration(event => {
    if (event.affectsConfiguration("kilo-code.new.sovereignAutoSwitch") ||
        event.affectsConfiguration("kilo-code.new.sovereignModelSuite")) {
      try { write() } catch (error) { console.error("Could not update model routing", error) }
    }
  })
}
