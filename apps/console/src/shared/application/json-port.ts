/** Browser application port. Identity and business rules remain authoritative on the server. */
export interface JsonRequest {
  method?: string;
  bearer?: string;
  body?: Record<string, unknown>;
}
export interface JsonTransport {
  request<T>(path: string, command?: JsonRequest, fallback?: string): Promise<T>;
}
