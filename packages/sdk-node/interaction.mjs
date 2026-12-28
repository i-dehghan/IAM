import { createTransport, segment } from "./transport.mjs";
export { ImbriaError } from "./transport.mjs";
/** The operator-approved renderer uses the signed HttpOnly interaction cookie only. */
export function createInteractionClient({ origin, uid, transport, timeoutMs }) {
  const r = createTransport({
    origin,
    transport,
    timeoutMs,
    credentials: "include",
  });
  const root = "/interaction/" + segment(uid) + "/api/v1/";
  const post = (name, body, signal) => r(root + name, "POST", body, signal);
  return Object.freeze({
    details: (signal) => r(root + "details", "GET", undefined, signal),
    password: (input, signal) => post("password", input, signal),
    requestOtp: (input, signal) => post("otp/request", input, signal),
    verifyOtp: (code, signal) => post("otp/verify", { code }, signal),
    verifyMfa: (code, signal) => post("mfa/verify", { code }, signal),
    consent: (accept, signal) => post("consent", { accept }, signal),
    google: (input = {}, signal) => post("google", input, signal),
    enterprise: (input = {}, signal) => post("enterprise", input, signal),
    cancel: (signal) => post("cancel", {}, signal),
  });
}
/** Public one-use account actions are hosted at Imbria's exact origin.
 * Cross-site account action UI is not permitted by central policy. */
export function createPublicAccountClient({ origin, transport, timeoutMs }) {
  const r = createTransport({
    origin,
    transport,
    timeoutMs,
    credentials: "same-origin",
    enforceSameOrigin: true,
  });
  return Object.freeze({
    acceptInvitation: (input, signal) =>
      r("/api/v1/account/invite/accept", "POST", input, signal),
    requestPasswordReset: (input, signal) =>
      r("/api/v1/account/password/reset/request", "POST", input, signal),
    completePasswordReset: (input, signal) =>
      r("/api/v1/account/password/reset/complete", "POST", input, signal),
    requestSignup: (input, signal) =>
      r("/api/v1/saas/signup", "POST", input, signal),
    acceptSignup: (input, signal) =>
      r("/api/v1/saas/signup/accept", "POST", input, signal),
  });
}
