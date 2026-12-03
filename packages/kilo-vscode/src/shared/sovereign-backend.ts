export interface SovereignBackend {
  name: string
  status: "disconnected" | "connecting" | "connected" | "error"
  error?: string
}
