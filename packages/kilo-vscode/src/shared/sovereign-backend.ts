export interface SovereignBackend {
  endpoint?: string
  saved?: string[]
  status: "disconnected" | "connecting" | "connected" | "error"
  error?: string
}
