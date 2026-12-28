import { config } from "../platform/config.js";

// Never register the inbox OIDC client or expose the shell in production.
export const INBOX_CLIENT = "imbria-sandbox-inbox";
export const inboxEnabled = () =>
  !config.production && config.otpMode === "sandbox";
