// The native launcher, container and desktop backend all set the endpoint file.
// Capture the launcher's decision before loading any workspace configuration.
export const sovereign = Boolean(process.env.SOVEREIGN_BACKEND_ENDPOINT_FILE || process.env.SOVEREIGN_AGENT_MODE)
