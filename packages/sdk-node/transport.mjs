export class ImbriaError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "ImbriaError";
    this.status = status;
    this.code = code;
  }
}
export function trustedOrigin(value) {
  const u = new URL(value);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))
    )
  )
    throw new TypeError(
      "Expected HTTPS origin (HTTP loopback for local development)",
    );
  return u.origin;
}
export function segment(value) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(value))
    throw new TypeError("Invalid route identifier");
  return value;
}
export function createTransport({
  origin,
  transport = fetch,
  credentials = "omit",
  token,
  timeoutMs = 8000,
  csrfToken,
  enforceSameOrigin = false,
}) {
  origin = trustedOrigin(origin);
  if (
    enforceSameOrigin &&
    typeof window !== "undefined" &&
    origin !== window.location.origin
  )
    throw new TypeError("BFF must be same-origin");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000)
    throw new TypeError("Invalid timeout");
  return async (
    path,
    method = "GET",
    body,
    signal,
    contentType = "application/json",
  ) => {
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new TypeError("Invalid route");
    const headers = { accept: "application/json" };
    if (token) {
      const t = await token();
      if (typeof t !== "string" || !/^[A-Za-z0-9._~-]+$/.test(t))
        throw new ImbriaError(0, "credential_required");
      headers.authorization = "Bearer " + t;
    }
    if (csrfToken && method !== "GET") {
      const csrf = await csrfToken();
      if (typeof csrf !== "string" || !csrf || /[\r\n]/.test(csrf))
        throw new ImbriaError(0, "csrf_required");
      headers["x-csrf-token"] = csrf;
    }
    if (body !== undefined) headers["content-type"] = contentType;
    const timeout = AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await transport(origin + path, {
        method,
        headers,
        credentials,
        redirect: "error",
        cache: "no-store",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        ...(body === undefined
          ? {}
          : {
              body:
                contentType === "application/x-www-form-urlencoded"
                  ? new URLSearchParams(body)
                  : JSON.stringify(body),
            }),
      });
    } catch (error) {
      if (signal?.aborted) throw new ImbriaError(0, "aborted");
      throw new ImbriaError(0, timeout.aborted ? "timeout" : "network_error");
    }
    if (!response.ok)
      throw new ImbriaError(
        response.status,
        {
          400: "invalid_request",
          401: "unauthenticated",
          403: "forbidden",
          404: "not_found",
          409: "conflict",
          429: "rate_limited",
          503: "unavailable",
        }[response.status] ?? "request_failed",
      );
    if (response.status === 204) return undefined;
    if (!response.headers.get("content-type")?.includes("json"))
      throw new ImbriaError(response.status, "invalid_response");
    try {
      return await response.json();
    } catch {
      throw new ImbriaError(response.status, "invalid_response");
    }
  };
}
