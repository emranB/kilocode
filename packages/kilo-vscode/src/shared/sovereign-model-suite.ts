import * as vscode from "vscode"
import { modelSuite } from "@opencode-ai/core/util/sovereign-routing"

export function readModelSuite() {
  const cfg = vscode.workspace.getConfiguration("kilo-code.new")
  return modelSuite(cfg.get("sovereignModelSuite"), cfg.get("sovereignAutoSwitch", true))
}
