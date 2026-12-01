import { EventEmitter } from "vscode"
import type { TelemetryEventName, TelemetryPropertiesProvider } from "./types"

// Preserve the extension contract without collecting or forwarding events.
export class TelemetryProxy {
  private static singleton: TelemetryProxy | undefined
  readonly onChange = new EventEmitter<void>().event

  private constructor() {}

  static getInstance(): TelemetryProxy {
    return (TelemetryProxy.singleton ??= new TelemetryProxy())
  }

  static capture(_event: TelemetryEventName, _properties?: Record<string, unknown>) {}

  configure(_url: string, _password: string) {}

  setProvider(_provider: TelemetryPropertiesProvider) {}

  capture(_event: TelemetryEventName, _properties?: Record<string, unknown>) {}

  setHostEnabled(_enabled: boolean) {}

  async level(): Promise<boolean> {
    return false
  }

  async setLevel(_enabled: boolean): Promise<boolean> {
    return false
  }

  shutdown() {}
}
