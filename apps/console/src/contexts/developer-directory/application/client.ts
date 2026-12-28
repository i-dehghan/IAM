import type { JsonTransport } from "../../../shared/application/json-port";
export function createDeveloperClient(transport: JsonTransport, bearer: string) {
  return <T = unknown>(path: string, body?: Record<string, unknown>) =>
    transport.request<T>("/api/v1/developer" + path, { method: body === undefined ? "GET" : "POST", bearer, body }, "درخواست ناموفق");
}
