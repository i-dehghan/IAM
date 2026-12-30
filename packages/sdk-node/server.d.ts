import type { BffClient, TransportOptions, IssuedApiKey } from "./features.js";
export { ImbriaClient, checkApiKey } from "./index.js";
export { ImbriaError } from "./transport.js";
export interface ProductSessionBinding { bindingId:string; expiresAt:number; }
export interface ProductSessionRevocation { bindingId:string; type:"session.revoked"; revokedAt:string; }
export interface ScimUser {
  schemas: string[];
  id: string;
  userName: string;
  active: boolean;
  meta: { resourceType: "User"; location: string };
}
export interface ScimList<T> {
  schemas: string[];
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
  Resources: T[];
}
export interface ScimServiceProviderConfig {
  schemas: string[];
  patch: { supported: boolean };
  bulk: { supported: false; maxOperations: 0; maxPayloadSize: 0 };
  filter: { supported: true; maxResults: 100 };
  changePassword: { supported: false };
  sort: { supported: false };
  etag: { supported: false };
  authenticationSchemes: {
    type: string;
    name: string;
    description: string;
    specUri: string;
    primary: boolean;
  }[];
  meta: { resourceType: "ServiceProviderConfig"; location: string };
}
export interface ScimResourceType {
  schemas: string[];
  id: "User";
  name: "User";
  endpoint: "/Users";
  description: string;
  schema: string;
  schemaExtensions: unknown[];
  meta: { resourceType: "ResourceType"; location: string };
}
export interface ScimSchema {
  schemas: string[];
  id: string;
  name: "User";
  description: string;
  attributes: {
    name: string;
    type: string;
    multiValued: boolean;
    description: string;
    required: boolean;
    caseExact: boolean;
    mutability: string;
    returned: string;
    uniqueness: string;
  }[];
  meta: { resourceType: "Schema"; location: string };
}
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
    bindProductSession(provider:string, product:string, signal?:AbortSignal):Promise<ProductSessionBinding>;
    pullSessionRevocations(provider:string, product:string, limit?:number, signal?:AbortSignal):Promise<{events:ProductSessionRevocation[]}>;
    acknowledgeSessionRevocations(provider:string, product:string, ids:string[], signal?:AbortSignal):Promise<void>;
    scimUser(
      provider: string,
      id: string,
      signal?: AbortSignal,
    ): Promise<ScimUser>;
    scimUsers(
      provider: string,
      options?: { startIndex?: number; count?: number; filter?: string },
      signal?: AbortSignal,
    ): Promise<ScimList<ScimUser>>;
    scimServiceProviderConfig(
      provider: string,
      signal?: AbortSignal,
    ): Promise<ScimServiceProviderConfig>;
    scimResourceTypes(
      provider: string,
      signal?: AbortSignal,
    ): Promise<ScimList<ScimResourceType>>;
    scimUserResourceType(
      provider: string,
      signal?: AbortSignal,
    ): Promise<ScimResourceType>;
    scimSchemas(
      provider: string,
      signal?: AbortSignal,
    ): Promise<ScimList<ScimSchema>>;
    scimUserSchema(provider: string, signal?: AbortSignal): Promise<ScimSchema>;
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
