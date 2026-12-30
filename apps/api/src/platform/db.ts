import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { PGlite } from "@electric-sql/pglite";
import { Pool } from "pg";
import { mkdirSync } from "node:fs";
import { config } from "./config.js";
export interface Sql {
  query<T extends Record<string, any> = Record<string, any>>(
    sql: string,
    params?: any[],
  ): Promise<T[]>;
}
const migration = `
CREATE TABLE IF NOT EXISTS organizations (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, name text NOT NULL, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS saas_plans (id text PRIMARY KEY,name text NOT NULL,max_members integer NOT NULL CHECK(max_members>0),max_apps integer NOT NULL CHECK(max_apps>0),max_keys integer NOT NULL CHECK(max_keys>0),max_checks integer NOT NULL CHECK(max_checks>0),enabled boolean NOT NULL DEFAULT true);
INSERT INTO saas_plans(id,name,max_members,max_apps,max_keys,max_checks) VALUES('starter','Starter',25,5,10,10000),('team','Team',250,30,100,100000) ON CONFLICT DO NOTHING;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS plan_id text REFERENCES saas_plans(id);
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS brand_name text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS brand_color text;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS authorization_mode text NOT NULL DEFAULT 'centralized' CHECK (authorization_mode IN ('centralized','identity_only'));
CREATE TABLE IF NOT EXISTS saas_usage (organization_id uuid REFERENCES organizations(id),month date NOT NULL,checks bigint NOT NULL DEFAULT 0,PRIMARY KEY(organization_id,month));
CREATE TABLE IF NOT EXISTS organization_domains (hostname text PRIMARY KEY,organization_id uuid NOT NULL REFERENCES organizations(id),challenge_digest text NOT NULL,expires_at timestamptz NOT NULL,verified_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS identities (id uuid PRIMARY KEY, email text UNIQUE NOT NULL, mobile text UNIQUE, name text NOT NULL, password_hash text NOT NULL, enabled boolean NOT NULL DEFAULT true, platform_admin boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE identities ADD COLUMN IF NOT EXISTS username text;
ALTER TABLE identities ADD COLUMN IF NOT EXISTS email_verified_at timestamptz;
ALTER TABLE identities ADD COLUMN IF NOT EXISTS credential_changed_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS identities_username_idx ON identities(username) WHERE username IS NOT NULL;
CREATE TABLE IF NOT EXISTS external_identities (issuer text NOT NULL, subject text NOT NULL, identity_id uuid NOT NULL REFERENCES identities(id), PRIMARY KEY(issuer,subject), UNIQUE(issuer,identity_id));
-- Durable deny guard survives a missing operator file. Deliberately reserve
-- a registered or not-yet-registered application ID; this table never grants access.
CREATE TABLE IF NOT EXISTS enterprise_application_guards (
  application_id text PRIMARY KEY, organization_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS enterprise_subjects (
  organization_id uuid NOT NULL REFERENCES organizations(id), provider_id text NOT NULL,
  authority text NOT NULL, subject_digest text NOT NULL,
  identity_id uuid UNIQUE NOT NULL REFERENCES identities(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,provider_id,authority,subject_digest)
);
CREATE TABLE IF NOT EXISTS enterprise_federation_transactions (
  state_digest text PRIMARY KEY, interaction_id text NOT NULL, application_id text NOT NULL,
  organization_id uuid NOT NULL, provider_id text NOT NULL, config_fingerprint text NOT NULL,
  verifier text NOT NULL, nonce text NOT NULL, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS enterprise_federation_expires_idx ON enterprise_federation_transactions(expires_at);
ALTER TABLE enterprise_federation_transactions ADD COLUMN IF NOT EXISTS started_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS enterprise_federation_finishes (
  finish_digest text PRIMARY KEY, interaction_id text NOT NULL, application_id text NOT NULL,
  organization_id uuid NOT NULL, provider_id text NOT NULL, config_fingerprint text NOT NULL,
  identity_id uuid NOT NULL REFERENCES identities(id), expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS enterprise_federation_finish_expires_idx ON enterprise_federation_finishes(expires_at);
ALTER TABLE enterprise_federation_finishes ADD COLUMN IF NOT EXISTS authenticated_at bigint;
CREATE TABLE IF NOT EXISTS enterprise_subject_revocations (
  organization_id uuid NOT NULL REFERENCES organizations(id), provider_id text NOT NULL,
  authority text NOT NULL, subject_digest text NOT NULL,
  deprovisioned_at timestamptz, logout_before bigint NOT NULL DEFAULT 0 CHECK(logout_before>=0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,provider_id,authority,subject_digest)
);
CREATE TABLE IF NOT EXISTS enterprise_revocation_receipts (
  organization_id uuid NOT NULL REFERENCES organizations(id), provider_id text NOT NULL,
  authority text NOT NULL, kind text NOT NULL CHECK(kind IN ('deprovision','scim','logout')), event_digest text NOT NULL,
  subject_digest text NOT NULL, fingerprint text NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,provider_id,authority,kind,event_digest)
);
CREATE TABLE IF NOT EXISTS enterprise_session_leases (
  session_uid text PRIMARY KEY, identity_id uuid NOT NULL REFERENCES identities(id),
  auth_time bigint NOT NULL CHECK(auth_time>0), expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS enterprise_session_identity_idx ON enterprise_session_leases(identity_id);
CREATE TABLE IF NOT EXISTS enterprise_product_sessions (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id), provider_id text NOT NULL,
 authority text NOT NULL, application_id text NOT NULL, reader_client_id text NOT NULL, reader_resource text NOT NULL,
 identity_id uuid NOT NULL REFERENCES identities(id), credential_digest text NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, acknowledged_at timestamptz,
 UNIQUE(organization_id,provider_id,authority,application_id,credential_digest),
 CHECK(acknowledged_at IS NULL OR revoked_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS enterprise_product_session_identity_idx ON enterprise_product_sessions(organization_id,provider_id,authority,identity_id);
CREATE INDEX IF NOT EXISTS enterprise_product_session_pending_idx ON enterprise_product_sessions(organization_id,provider_id,authority,application_id,reader_client_id,reader_resource,revoked_at,id) WHERE acknowledged_at IS NULL AND revoked_at IS NOT NULL;


CREATE TABLE IF NOT EXISTS federation_transactions (state text PRIMARY KEY, interaction_id text NOT NULL, verifier text NOT NULL, nonce text NOT NULL, expires_at timestamptz NOT NULL, linked_identity uuid REFERENCES identities(id), verified boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS sandbox_messages (id uuid PRIMARY KEY, interaction_id text NOT NULL, recipient text NOT NULL, ciphertext text NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS memberships (organization_id uuid REFERENCES organizations(id), identity_id uuid REFERENCES identities(id), org_admin boolean NOT NULL DEFAULT false, enabled boolean NOT NULL DEFAULT true, PRIMARY KEY(organization_id,identity_id));
CREATE TABLE IF NOT EXISTS applications (id text PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id), name text NOT NULL, redirect_uris jsonb NOT NULL, logout_uris jsonb NOT NULL, enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE applications ADD COLUMN IF NOT EXISTS login_ui_origin text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS auth_type text NOT NULL DEFAULT 'public' CHECK(auth_type IN ('public','confidential','machine'));
ALTER TABLE applications ADD COLUMN IF NOT EXISTS client_secret_ciphertext text;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS machine_target_id text REFERENCES applications(id);
ALTER TABLE applications ADD COLUMN IF NOT EXISTS machine_scopes jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE applications ADD COLUMN IF NOT EXISTS secret_rotated_at timestamptz;
-- Dedicated trusted cross-service machines are provisioned only by the platform operator.
ALTER TABLE applications ADD COLUMN IF NOT EXISTS platform_managed boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS applications_org_id_idx ON applications(organization_id,id);
CREATE TABLE IF NOT EXISTS product_plans (id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations(id), application_id text NOT NULL, code text NOT NULL, latest_version integer NOT NULL CHECK(latest_version>0), UNIQUE(application_id,code), FOREIGN KEY(organization_id,application_id) REFERENCES applications(organization_id,id));
CREATE TABLE IF NOT EXISTS product_plan_versions (plan_id uuid NOT NULL REFERENCES product_plans(id),version integer NOT NULL CHECK(version>0),name text NOT NULL,currency text NOT NULL CHECK(currency IN ('IRR','USD','EUR')),price_minor bigint NOT NULL CHECK(price_minor>=0 AND price_minor<=9007199254740991),billing_interval text NOT NULL CHECK(billing_interval IN ('one_time','monthly','yearly')),modules jsonb NOT NULL,enabled boolean NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(plan_id,version));
CREATE INDEX IF NOT EXISTS product_plans_scope_idx ON product_plans(organization_id,application_id);
CREATE UNIQUE INDEX IF NOT EXISTS product_plans_catalog_idx ON product_plans(id,application_id);
CREATE TABLE IF NOT EXISTS application_plan_policies (
  application_id text PRIMARY KEY, organization_id uuid NOT NULL,
  catalog_application_id text NOT NULL REFERENCES applications(id),
  version integer NOT NULL CHECK(version>0), permission_modules jsonb NOT NULL,
  FOREIGN KEY(organization_id,application_id) REFERENCES applications(organization_id,id)
);
CREATE TABLE IF NOT EXISTS business_plan_subscriptions (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, application_id text NOT NULL REFERENCES application_plan_policies(application_id),
  catalog_application_id text NOT NULL, plan_id uuid NOT NULL, plan_version integer NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
  contract_reference text NOT NULL, issued_by uuid NOT NULL REFERENCES identities(id), created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY(organization_id,application_id) REFERENCES applications(organization_id,id),
  FOREIGN KEY(plan_id,catalog_application_id) REFERENCES product_plans(id,application_id),
  FOREIGN KEY(plan_id,plan_version) REFERENCES product_plan_versions(plan_id,version)
);
CREATE INDEX IF NOT EXISTS business_plan_subscriptions_scope_idx ON business_plan_subscriptions(organization_id,application_id,starts_at,ends_at) WHERE revoked_at IS NULL;
-- A versioned, operator-authorized zero-charge Billing integration. No financial ledger in IAM.
CREATE TABLE IF NOT EXISTS billing_entitlement_bindings (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL, application_id text NOT NULL REFERENCES application_plan_policies(application_id),
  billing_organization_id uuid NOT NULL, billing_resource text NOT NULL, billing_client_id text NOT NULL,
  billing_plan_id uuid NOT NULL, customer_ref text NOT NULL, catalog_application_id text NOT NULL,
  plan_id uuid NOT NULL, plan_version integer NOT NULL, currency text NOT NULL CHECK(currency IN ('IRR','USD','EUR')),
  period_days integer NOT NULL CHECK(period_days BETWEEN 1 AND 366),
  created_by uuid NOT NULL REFERENCES identities(id), created_at timestamptz NOT NULL DEFAULT now(), disabled_at timestamptz,
  FOREIGN KEY(organization_id,application_id) REFERENCES applications(organization_id,id),
  FOREIGN KEY(billing_organization_id,billing_resource) REFERENCES applications(organization_id,id),
  FOREIGN KEY(billing_organization_id,billing_client_id) REFERENCES applications(organization_id,id),
  FOREIGN KEY(plan_id,catalog_application_id) REFERENCES product_plans(id,application_id),
  FOREIGN KEY(plan_id,plan_version) REFERENCES product_plan_versions(plan_id,version),
  UNIQUE(billing_organization_id,billing_resource,billing_client_id,billing_plan_id,customer_ref)
);
CREATE INDEX IF NOT EXISTS billing_entitlement_bindings_buyer_idx ON billing_entitlement_bindings(organization_id,application_id);
CREATE TABLE IF NOT EXISTS billing_entitlement_receipts (
  billing_organization_id uuid NOT NULL REFERENCES organizations(id), billing_subscription_id uuid NOT NULL,
  binding_id uuid NOT NULL REFERENCES billing_entitlement_bindings(id), request_digest text NOT NULL,
  entitlement_id uuid NOT NULL UNIQUE REFERENCES business_plan_subscriptions(id), created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(billing_organization_id,billing_subscription_id)
);


CREATE TABLE IF NOT EXISTS roles (id uuid PRIMARY KEY, application_id text REFERENCES applications(id), name text NOT NULL, UNIQUE(application_id,name), UNIQUE(id,application_id));
CREATE TABLE IF NOT EXISTS permissions (application_id text REFERENCES applications(id), code text NOT NULL, PRIMARY KEY(application_id,code));
CREATE TABLE IF NOT EXISTS role_permissions (role_id uuid, application_id text, code text, PRIMARY KEY(role_id,code), FOREIGN KEY(role_id,application_id) REFERENCES roles(id,application_id), FOREIGN KEY(application_id,code) REFERENCES permissions(application_id,code));
CREATE TABLE IF NOT EXISTS assignments (identity_id uuid REFERENCES identities(id), role_id uuid REFERENCES roles(id), PRIMARY KEY(identity_id,role_id));
CREATE TABLE IF NOT EXISTS developer_api_keys (id uuid PRIMARY KEY,organization_id uuid NOT NULL REFERENCES organizations(id),application_id text NOT NULL REFERENCES applications(id),label text NOT NULL,digest text UNIQUE NOT NULL,preview text NOT NULL,scopes jsonb NOT NULL,created_by uuid NOT NULL REFERENCES identities(id),created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,revoked_at timestamptz,last_used_at timestamptz,use_count bigint NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS developer_api_keys_org_idx ON developer_api_keys(organization_id,created_at DESC);
CREATE TABLE IF NOT EXISTS access_groups (id uuid PRIMARY KEY,organization_id uuid NOT NULL REFERENCES organizations(id),name text NOT NULL,UNIQUE(organization_id,name));
CREATE TABLE IF NOT EXISTS access_group_members (group_id uuid REFERENCES access_groups(id),identity_id uuid REFERENCES identities(id),PRIMARY KEY(group_id,identity_id));
CREATE TABLE IF NOT EXISTS access_group_roles (group_id uuid REFERENCES access_groups(id),role_id uuid REFERENCES roles(id),PRIMARY KEY(group_id,role_id));
CREATE TABLE IF NOT EXISTS access_overrides (identity_id uuid REFERENCES identities(id),application_id text,code text,allowed boolean NOT NULL,PRIMARY KEY(identity_id,application_id,code),FOREIGN KEY(application_id,code) REFERENCES permissions(application_id,code));
CREATE TABLE IF NOT EXISTS oidc_records (model text NOT NULL, id text NOT NULL, payload jsonb NOT NULL, expires_at timestamptz, PRIMARY KEY(model,id));
CREATE INDEX IF NOT EXISTS oidc_grant_idx ON oidc_records ((payload->>'grantId'));
CREATE INDEX IF NOT EXISTS oidc_uid_idx ON oidc_records ((payload->>'uid'));
CREATE INDEX IF NOT EXISTS oidc_account_idx ON oidc_records ((payload->>'accountId'));
CREATE TABLE IF NOT EXISTS captcha_consumptions (digest text PRIMARY KEY,expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS auth_limits (bucket text PRIMARY KEY, count integer NOT NULL, expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS otp_challenges (interaction_id text PRIMARY KEY, identity_id uuid NOT NULL REFERENCES identities(id), digest text NOT NULL, attempts integer NOT NULL DEFAULT 0, expires_at timestamptz NOT NULL, used boolean NOT NULL DEFAULT false);
CREATE TABLE IF NOT EXISTS otp_delivery (id uuid PRIMARY KEY, interaction_id text NOT NULL, challenge_digest text NOT NULL, recipient text NOT NULL, ciphertext text, expires_at timestamptz NOT NULL, state text NOT NULL CHECK(state IN ('pending','sending','sent','failed','unknown','expired')), created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz);
CREATE INDEX IF NOT EXISTS otp_delivery_pending_idx ON otp_delivery(state,created_at);
CREATE TABLE IF NOT EXISTS mfa_credentials (identity_id uuid PRIMARY KEY REFERENCES identities(id),ciphertext text NOT NULL,last_counter bigint NOT NULL,enabled_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS mfa_enrollments (identity_id uuid PRIMARY KEY REFERENCES identities(id),ciphertext text NOT NULL,expires_at timestamptz NOT NULL);
CREATE TABLE IF NOT EXISTS mfa_recovery_codes (identity_id uuid REFERENCES identities(id),digest text NOT NULL,used_at timestamptz,PRIMARY KEY(identity_id,digest));
CREATE TABLE IF NOT EXISTS mfa_pending_login (interaction_id text PRIMARY KEY,identity_id uuid NOT NULL REFERENCES identities(id),client_id text NOT NULL,primary_amr text NOT NULL,expires_at timestamptz NOT NULL,used boolean NOT NULL DEFAULT false);
ALTER TABLE mfa_pending_login ADD COLUMN IF NOT EXISTS authenticated_at bigint;
CREATE TABLE IF NOT EXISTS account_actions (id uuid PRIMARY KEY,digest text UNIQUE NOT NULL,kind text NOT NULL CHECK(kind IN ('invite','reset')),email text NOT NULL,organization_id uuid REFERENCES organizations(id),identity_id uuid REFERENCES identities(id),created_by uuid REFERENCES identities(id),expires_at timestamptz NOT NULL,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS account_actions_target_idx ON account_actions(kind,email,organization_id,expires_at);
CREATE TABLE IF NOT EXISTS saas_signup (action_id uuid PRIMARY KEY REFERENCES account_actions(id),slug text NOT NULL,name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS account_notices (id uuid PRIMARY KEY,action_id uuid NOT NULL REFERENCES account_actions(id),recipient text NOT NULL,kind text NOT NULL,ciphertext text,expires_at timestamptz NOT NULL,state text NOT NULL CHECK(state IN ('sandbox','pending','sending','sent','failed','unknown','expired')),created_at timestamptz NOT NULL DEFAULT now(),claimed_at timestamptz);
CREATE INDEX IF NOT EXISTS account_notices_dispatch_idx ON account_notices(state,created_at);
CREATE TABLE IF NOT EXISTS audit_events (id uuid PRIMARY KEY, organization_id uuid REFERENCES organizations(id), actor_id uuid, action text NOT NULL, subject text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS audit_org_time_idx ON audit_events(organization_id,created_at DESC);
CREATE TABLE IF NOT EXISTS audit_outbox (event_id uuid PRIMARY KEY REFERENCES audit_events(id), created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz);
CREATE INDEX IF NOT EXISTS audit_outbox_pending_idx ON audit_outbox(created_at,event_id) WHERE processed_at IS NULL;
-- A distinct delivery cursor/lease, never reuse the legacy local projection ACK.
ALTER TABLE audit_outbox ADD COLUMN IF NOT EXISTS remote_delivered_at timestamptz;
ALTER TABLE audit_outbox ADD COLUMN IF NOT EXISTS remote_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE audit_outbox ADD COLUMN IF NOT EXISTS remote_next_attempt_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE audit_outbox ADD COLUMN IF NOT EXISTS remote_lease_id uuid;
ALTER TABLE audit_outbox ADD COLUMN IF NOT EXISTS remote_lease_until timestamptz;
CREATE INDEX IF NOT EXISTS audit_outbox_remote_idx ON audit_outbox(remote_next_attempt_at,event_id) WHERE remote_delivered_at IS NULL;
CREATE TABLE IF NOT EXISTS audit_relay_binding (singleton boolean PRIMARY KEY CHECK(singleton), destination_id uuid NOT NULL, source_issuer text NOT NULL, source_instance_id uuid);

CREATE TABLE IF NOT EXISTS audit_projection (event_id uuid PRIMARY KEY REFERENCES audit_events(id),organization_id uuid,actor_id uuid,action text NOT NULL,subject text,occurred_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS audit_projection_org_time_idx ON audit_projection(organization_id,occurred_at DESC);
CREATE TABLE IF NOT EXISTS imbria_schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
INSERT INTO audit_outbox(event_id,created_at) SELECT id,created_at FROM audit_events WHERE NOT EXISTS(SELECT 1 FROM imbria_schema_migrations WHERE id='audit-outbox-v1') ON CONFLICT(event_id) DO NOTHING;
INSERT INTO imbria_schema_migrations(id) VALUES('audit-outbox-v1') ON CONFLICT DO NOTHING;

`;
@Injectable()
export class Database implements Sql, OnModuleDestroy {
  private pool?: Pool;
  private local?: PGlite;
  constructor() {
    if (config.databaseUrl) {
      this.pool = new Pool({
        connectionString: config.databaseUrl,
        max: 10,
        connectionTimeoutMillis: 3000,
        statement_timeout: 10000,
      });
      // pg emits an error on idle sockets interrupted by database failover.
      // An unhandled event would terminate the API instead of allowing the
      // pool to reconnect and readiness to recover. Never print credentials.
      this.pool.on("error", () => console.warn("PostgreSQL idle connection interrupted"));
    } else {
      mkdirSync(config.dataDir, { recursive: true });
      this.local = new PGlite(
        process.env.IAM_TEST_DB === "memory"
          ? "memory://"
          : config.dataDir + "/pg",
      );
    }
  }
  async migrate() {
    if (this.pool) {
      const c = await this.pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT pg_advisory_xact_lock(190728311)");
        const { rows: [externalStore] } = await c.query("SELECT to_regclass('audit_service_binding') IS NOT NULL AS audit, to_regclass('notification_instance') IS NOT NULL AS notification");
        if (externalStore.audit) throw new Error("Identity cannot adopt an audit service database");
        if (externalStore.notification) throw new Error("Identity cannot adopt a notification service database");
        // Bind a fresh private installation to its stable instance and issuer
        // inside the existing migration lock. A shared runtime cannot adopt
        // that database, and a private runtime cannot adopt an existing
        // unbound directory. This is a misconfiguration guard, not a way to
        // control a database administrator.
        await c.query(`CREATE TABLE IF NOT EXISTS imbria_deployment_binding (
          singleton boolean PRIMARY KEY CHECK(singleton),
          instance_id uuid NOT NULL,
          issuer text NOT NULL
        )`);
        const { rows: [binding] } = await c.query(
          "SELECT instance_id::text, issuer FROM imbria_deployment_binding WHERE singleton=true"
        );
        if (binding) {
          if (config.dataPlane !== "private" ||
              binding.instance_id !== config.instanceId ||
              binding.issuer !== config.origin + "/oidc")
            throw new Error("Database belongs to a different Imbria deployment");
        } else if (config.dataPlane === "private") {
          const { rows: [existing] } = await c.query(
            "SELECT to_regclass('identities') IS NOT NULL AS installed"
          );
          if (existing.installed)
            throw new Error("Private Imbria requires a new or explicitly restored bound database");
          await c.query(
            "INSERT INTO imbria_deployment_binding(singleton,instance_id,issuer) VALUES(true,$1,$2)",
            [config.instanceId, config.origin + "/oidc"]
          );
        }
        await c.query(migration);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    } else await this.local!.exec(migration);
  }
  async query<T extends Record<string, any>>(
    sql: string,
    params: any[] = [],
  ): Promise<T[]> {
    if (this.pool) return (await this.pool.query<T>(sql, params)).rows;
    return (await this.local!.query<T>(sql, params)).rows;
  }
  async tx<T>(fn: (q: Sql) => Promise<T>): Promise<T> {
    if (this.pool) {
      const c = await this.pool.connect();
      try {
        await c.query("BEGIN");
        const result = await fn({
          query: async (sql, params) => (await c.query(sql, params)).rows,
        });
        await c.query("COMMIT");
        return result;
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    }
    return this.local!.transaction((t) =>
      fn({
        query: async (sql, params) => (await t.query(sql, params)).rows as any,
      }),
    );
  }
  async onModuleDestroy() {
    await this.pool?.end();
    await this.local?.close();
  }
}
