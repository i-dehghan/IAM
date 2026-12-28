import type { JsonTransport } from "../../../shared/application/json-port";
export function createManagementClient(transport: JsonTransport, bearer: string) {
  return <T = unknown>(path: string, method = "GET", body?: Record<string, unknown>) =>
    transport.request<T>("/api/v1" + path, { method, bearer, body });
}
