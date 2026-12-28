import type { JsonTransport, JsonRequest } from "../application/json-port";
/** Fetch is isolated here for feature application clients; no token persistence. */
export const fetchTransport: JsonTransport = {
  async request<T>(path: string, command: JsonRequest = {}, fallback = "درخواست ناموفق بود"): Promise<T> {
    const response = await fetch(path, {
      method: command.method ?? "GET",
      headers: {
        ...(command.bearer ? { Authorization: "Bearer " + command.bearer } : {}),
        ...(command.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(command.body !== undefined ? { body: JSON.stringify(command.body) } : {}),
    });
    const value = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(typeof value?.message === "string" ? value.message : fallback);
    return value as T;
  },
};
