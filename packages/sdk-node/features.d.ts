import type { ProductContext, PlanEntitlements } from "./index.js";
export interface TransportOptions {
  origin: string;
  transport?: typeof fetch;
  timeoutMs?: number;
}
export interface BffOptions extends Omit<TransportOptions, "origin"> {
  origin?: string;
  csrfToken: () => string | Promise<string>;
}
export interface Organization {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  authorization_mode: "centralized" | "identity_only";
}
export interface Application {
  id: string;
  organization_id: string;
  name: string;
  redirect_uris: string[];
  logout_uris: string[];
  enabled: boolean;
  auth_type: "public" | "confidential" | "machine";
  machine_target_id: string | null;
  machine_scopes: string[];
  secret_rotated_at: string | null;
  platform_managed: boolean;
}
export interface Member {
  id: string;
  email: string | null;
  username: string | null;
  name: string;
  mobile: string | null;
  email_verified_at: string | null;
  org_admin: boolean;
  enabled: boolean;
}
export interface Role {
  id: string;
  name: string;
  permissions: string[];
}
export interface Assignment {
  identity_id: string;
  role_id: string;
}
export interface ApiKeySummary {
  id: string;
  application_id: string;
  label: string;
  preview: string;
  scopes: string[];
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string | null;
  use_count: string;
}
export interface IssuedApiKey {
  id: string;
  key: string;
  expiresAt: string;
}
export interface Session {
  id: string;
  uid: string;
  login_ts: string;
  expires_at: string;
}
export interface Identity {
  id: string;
  email?: string | null;
  name?: string;
  platformAdmin: boolean;
  client: string;
}
export type AccessContext = Pick<
  ProductContext,
  | "subject"
  | "application"
  | "organizationId"
  | "authorizationMode"
  | "planEntitlements"
  | "roles"
  | "permissions"
>;
export interface AccessDecision extends AccessContext {
  aclAllowed: boolean | null;
  planAllowed: boolean;
  allowed: boolean;
}
export interface ModuleDecision {
  subject: string;
  application: string;
  organizationId: string;
  authorizationMode: AccessContext["authorizationMode"];
  module: string;
  planEntitlements: PlanEntitlements;
  planAllowed: boolean;
}
export interface PlanSnapshot {
  name: string;
  currency: "IRR" | "USD" | "EUR";
  priceMinor: number;
  billingInterval: "one_time" | "monthly" | "yearly";
  modules: { code: string; name: string }[];
  enabled: boolean;
}
export interface ProductPlan {
  id: string;
  application_id: string;
  code: string;
  version: number;
  name: string;
  currency: PlanSnapshot["currency"];
  price_minor: string;
  billing_interval: PlanSnapshot["billingInterval"];
  modules: PlanSnapshot["modules"];
  enabled: boolean;
}
export type PlanRevision = Omit<
  ProductPlan,
  "id" | "application_id" | "code"
> & { created_at: string };
export interface AuditEvent {
  id: string;
  organization_id: string | null;
  actor_id: string | null;
  action: string;
  subject: string | null;
  created_at: string;
}
export interface ProviderStatus {
  enterprise: {
    mode: "OIDC";
    configured: boolean;
    liveVerified: false;
    providers: {
      id: string;
      label: string;
      organizationId: string;
      enabled: boolean;
      mode: "mixed" | "enterprise_only";
      allowJitProvisioning: boolean;
      logoutConfigured: boolean;
      deprovisionConfigured: boolean;
      directoryReadConfigured: boolean;
      linked: number;
      deprovisioned: number;
      logoutReceipts: number;
      deprovisionReceipts: number;
      logoutUri: string | null;
    }[];
  };
  google: { configured: boolean; callback: string; liveVerified: false };
  sms: {
    mode: string;
    configured: boolean;
    transport: "remote" | "local";
    queue: { state: string; count: number }[];
    liveVerified: false;
  };
  email: {
    mode: string;
    configured: boolean;
    queue: { state: string; count: number }[];
    liveVerified: false;
  };
  captcha: { mode: string; configured: boolean; liveVerified: false };
}
export interface Group {
  id: string;
  name: string;
  members: number;
  roles: number;
}
export interface Invitation {
  id: string;
  email: string;
  expires_at: string;
  created_at: string;
  used_at: string | null;
}
export interface SaasPlan {
  id: string;
  name: string;
  max_members: number;
  max_apps: number;
  max_keys: number;
  max_checks: number;
}
export interface SaasOverview {
  id: string;
  name: string;
  slug: string;
  plan_id: string | null;
  brand_name: string | null;
  brand_color: string | null;
  max_members: number | null;
  max_apps: number | null;
  max_keys: number | null;
  max_checks: number | null;
  members: number;
  apps: number;
  keys: number;
  monthly_checks: string;
  domains: {
    hostname: string;
    verified_at: string | null;
    expires_at: string;
  }[];
}
export interface EntitlementPolicy {
  application_id: string;
  organization_id: string;
  catalog_application_id: string;
  version: number;
  permission_modules: { permission: string; module: string }[];
}
export interface OperatorOffer extends Omit<ProductPlan, "enabled"> {
  organization_name: string;
  application_name: string;
}
export interface ContractSubscription {
  id: string;
  plan_id: string;
  plan_version: number;
  name: string;
  starts_at: string;
  ends_at: string;
  contract_reference: string;
  revoked_at: string | null;
  modules: { code: string; name: string }[];
  status: "active" | "scheduled" | "expired" | "revoked";
}
export interface BillingBinding {
  id: string;
  billing_organization_id: string;
  billing_resource: string;
  billing_client_id: string;
  billing_plan_id: string;
  customer_ref: string;
  plan_id: string;
  plan_version: number;
  currency: PlanSnapshot["currency"];
  period_days: number;
  disabled_at: string | null;
  fulfilled_count: number;
}
export interface BillingBindingInput {
  billingOrganizationId: string;
  billingResource: string;
  billingClientId: string;
  billingPlanId: string;
  planId: string;
  planVersion: number;
  periodDays: number;
}
export interface EntitlementDetails {
  policy: EntitlementPolicy | null;
  billingBindings: BillingBinding[];
  permissions: { code: string }[];
  subscriptions: ContractSubscription[];
}
type Signal = AbortSignal;
type Ok = { ok: true };
type Id = { id: string };
type Mode = Organization["authorization_mode"];
export interface BffClient {
  identity: {
    me(signal?: Signal): Promise<Identity>;
    profile(signal?: Signal): Promise<ProductContext>;
  };
  sessions: {
    list(signal?: Signal): Promise<Session[]>;
    revokeAll(signal?: Signal): Promise<Ok>;
  };
  acl: {
    permissions(signal?: Signal): Promise<AccessContext>;
    check(permission: string, signal?: Signal): Promise<AccessDecision>;
    roles(org: string, app: string, signal?: Signal): Promise<Role[]>;
    createRole(
      org: string,
      app: string,
      input: { name: string; permissions: string[] },
      signal?: Signal,
    ): Promise<Id>;
    assignments(
      org: string,
      app: string,
      signal?: Signal,
    ): Promise<Assignment[]>;
    assign(
      org: string,
      app: string,
      input: { identityId: string; roleId: string; enabled?: boolean },
      signal?: Signal,
    ): Promise<Ok>;
  };
  groups: {
    list(org: string, signal?: Signal): Promise<Group[]>;
    create(org: string, name: string, signal?: Signal): Promise<Id>;
    setMember(
      org: string,
      group: string,
      input: { identityId: string; enabled: boolean },
      signal?: Signal,
    ): Promise<Ok>;
    setRole(
      org: string,
      group: string,
      input: { roleId: string; enabled: boolean },
      signal?: Signal,
    ): Promise<Ok>;
    override(
      org: string,
      app: string,
      input: { identityId: string; code: string; decision: boolean | null },
      signal?: Signal,
    ): Promise<Ok>;
  };
  tenants: {
    list(signal?: Signal): Promise<Organization[]>;
    create(input: { slug: string; name: string }, signal?: Signal): Promise<Id>;
    applications(org: string, signal?: Signal): Promise<Application[]>;
    authorizationMode(org: string, signal?: Signal): Promise<{ mode: Mode }>;
    setAuthorizationMode(
      org: string,
      input: { mode: Mode; expectedMode: Mode },
      signal?: Signal,
    ): Promise<{ mode: Mode }>;
  };
  oauthClients: {
    scopes(
      org: string,
      app: string,
      signal?: Signal,
    ): Promise<{ code: string }[]>;
    configureLoginUi(
      org: string,
      app: string,
      origin: string | null,
      signal?: Signal,
    ): Promise<{ origin: string | null }>;
  };
  users: {
    invitations(org: string, signal?: Signal): Promise<Invitation[]>;
    invite(
      org: string,
      email: string,
      signal?: Signal,
    ): Promise<{ accepted: true; id: string }>;
    revokeInvitation(org: string, id: string, signal?: Signal): Promise<Ok>;
    list(org: string, signal?: Signal): Promise<Member[]>;
    setEnabled(
      org: string,
      id: string,
      enabled: boolean,
      signal?: Signal,
    ): Promise<Ok>;
  };
  apiKeys: {
    list(org: string, signal?: Signal): Promise<ApiKeySummary[]>;
    revoke(org: string, id: string, signal?: Signal): Promise<Ok>;
  };
  entitlements: {
    checkModule(module: string, signal?: Signal): Promise<ModuleDecision>;
    activePlans(signal?: Signal): Promise<ProductPlan[]>;
    catalog(org: string, app: string, signal?: Signal): Promise<ProductPlan[]>;
    history(
      org: string,
      app: string,
      id: string,
      signal?: Signal,
    ): Promise<PlanRevision[]>;
    createPlan(
      org: string,
      app: string,
      input: PlanSnapshot & { code: string },
      signal?: Signal,
    ): Promise<ProductPlan>;
    revisePlan(
      org: string,
      app: string,
      id: string,
      input: PlanSnapshot & { expectedVersion: number },
      signal?: Signal,
    ): Promise<ProductPlan>;
    operatorCatalog(signal?: Signal): Promise<OperatorOffer[]>;
    details(
      org: string,
      app: string,
      signal?: Signal,
    ): Promise<EntitlementDetails>;
    grant(
      org: string,
      app: string,
      input: {
        planId: string;
        planVersion: number;
        startsAt: string;
        endsAt: string;
        contractReference: string;
      },
      signal?: Signal,
    ): Promise<Id>;
    revoke(org: string, app: string, id: string, signal?: Signal): Promise<Id>;
    bindBilling(
      org: string,
      app: string,
      input: BillingBindingInput,
      signal?: Signal,
    ): Promise<Id>;
    disableBilling(
      org: string,
      app: string,
      id: string,
      signal?: Signal,
    ): Promise<Id>;
    configurePolicy(
      org: string,
      app: string,
      input: {
        catalogApplicationId: string;
        expectedVersion: number;
        mappings: { permission: string; module: string }[];
      },
      signal?: Signal,
    ): Promise<{
      application_id: string;
      organization_id: string;
      catalog_application_id: string;
      version: number;
      permission_modules: { permission: string; module: string }[];
    }>;
  };
  saas: {
    plans(signal?: Signal): Promise<SaasPlan[]>;
    overview(org: string, signal?: Signal): Promise<SaasOverview>;
    assignPlan(org: string, planId: string, signal?: Signal): Promise<Ok>;
    updatePlan(
      input: {
        id: string;
        name: string;
        members: number;
        apps: number;
        keys: number;
        checks: number;
      },
      signal?: Signal,
    ): Promise<Ok>;
    branding(
      org: string,
      input: { name: string; color: string },
      signal?: Signal,
    ): Promise<Ok>;
    domainRequest(
      org: string,
      hostname: string,
      signal?: Signal,
    ): Promise<{
      hostname: string;
      recordName: string;
      recordType: "TXT";
      value: string;
    }>;
    domainVerify(
      org: string,
      hostname: string,
      signal?: Signal,
    ): Promise<{
      verified: true;
      hostname: string;
      routing: "operator-configuration-required";
    }>;
  };
  account: {
    mfaStatus(
      signal?: Signal,
    ): Promise<{ enabled: boolean; recoveryCodesRemaining: number }>;
  };
  audit: { list(org: string, signal?: Signal): Promise<AuditEvent[]> };
  notifications: { providerStatus(signal?: Signal): Promise<ProviderStatus> };
}
export function createBffClient(options: BffOptions): BffClient;
