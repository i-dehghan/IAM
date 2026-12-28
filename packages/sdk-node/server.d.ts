import type { BffClient, TransportOptions, IssuedApiKey } from "./features.js";
export { ImbriaClient, checkApiKey } from "./index.js";
export { ImbriaError } from "./transport.js";
export interface ServerClient extends BffClient {
  apiKeys: BffClient["apiKeys"] & {
    create(
      org: string,
      input: {
        label: string;
        applicationId: string;
        scopes: string[];
        days?: number;
      },
      signal?: AbortSignal,
    ): Promise<IssuedApiKey>;
    rotate(
      org: string,
      id: string,
      days?: number,
      signal?: AbortSignal,
    ): Promise<IssuedApiKey>;
  };
  users: BffClient["users"] & {
    create(
      org: string,
      input: {
        email: string;
        username?: string;
        name: string;
        password: string;
        mobile?: string;
        orgAdmin?: boolean;
      },
      signal?: AbortSignal,
    ): Promise<{ id: string }>;
  };
  oauthClients: BffClient["oauthClients"] & {
    create(
      org: string,
      input: {
        id: string;
        name: string;
        redirectUris: string[];
        logoutUris?: string[];
        authType?: "public" | "confidential";
      },
      signal?: AbortSignal,
    ): Promise<{
      id: string;
      authType: "public" | "confidential";
      clientSecret?: string;
    }>;
    createMachine(
      org: string,
      input: { id: string; name: string; targetId: string; scopes: string[] },
      signal?: AbortSignal,
    ): Promise<{ id: string; clientSecret: string; audience: string }>;
    rotateSecret(
      org: string,
      app: string,
      signal?: AbortSignal,
    ): Promise<{ id: string; clientSecret: string }>;
  };
  federation: {
    deprovision(
      provider: string,
      input: { subject: string; eventId: string },
      signal?: AbortSignal,
    ): Promise<void>;
    scimDisable(
      provider: string,
      id: string,
      signal?: AbortSignal,
    ): Promise<void>;
  };
}
export function createServerClient(
  options: TransportOptions & { token: () => string | Promise<string> },
): ServerClient;
