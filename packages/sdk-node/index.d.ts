export interface PlanEntitlements {
  required: boolean;
  status: "not_required" | "active" | "inactive";
  subscription: null | {id:string;planId:string;version:number;name:string;startsAt:string;endsAt:string};
  modules: string[];
}
export interface ProductContext {
  issuer: string;
  subject: string;
  application: string;
  organizationId: string;
  tokenExpiresAt: number;
  authorizationMode: "centralized" | "identity_only";
  planEntitlements: PlanEntitlements;
  name?: string;
  username?: string | null;
  email?: string | null;
  emailVerified?: boolean;
  mobile?: string | null;
  mobileVerified?: boolean;
  roles: { id: string; name: string }[];
  permissions: string[];
}
export class ImbriaClient {
  constructor(options: {
    issuer: string;
    clientId: string;
    clientSecret?: string;
    transport?: typeof fetch;
  });
  discovery(): Promise<Record<string, unknown>>;
  productContext(
    token: string,
    expected: { subject: string; organizationId: string },
  ): Promise<ProductContext>;
  clientCredentials(
    resource: string,
    scopes: string[],
  ): Promise<{ access_token: string; token_type: string; expires_in?: number }>;
  introspect(
    token: string,
    expectedAudience?: string,
  ): Promise<Record<string, unknown>>;
  revoke(token: string): Promise<void>;
}
export { ImbriaClient as IamClient };
export function checkApiKey(options: {
  origin: string;
  apiKey: string;
  resource: string;
  permission: string;
  transport?: typeof fetch;
}): Promise<Record<string, unknown>>;
