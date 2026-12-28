import { Injectable } from "@nestjs/common";
import { Database } from "../../platform/db.js";
import type { AccessSnapshot } from "../domain/policy.js";
import { AccessSnapshotPort } from "../application/ports.js";

@Injectable()
export class PostgresAccessSnapshot extends AccessSnapshotPort {
  constructor(private readonly db: Database) { super(); }
  async load(subject: string, application: string): Promise<AccessSnapshot | null> {
    const [context] = await this.db.query<AccessSnapshot>(
      `WITH target AS (
        SELECT a.id,a.organization_id,o.authorization_mode,
          CASE WHEN es.identity_id IS NULL THEN i.name ELSE 'Enterprise member' END AS name,
          CASE WHEN es.identity_id IS NULL THEN i.username ELSE NULL END AS username,
          CASE WHEN es.identity_id IS NULL THEN i.email ELSE NULL END AS email,
          CASE WHEN es.identity_id IS NULL THEN i.email_verified_at ELSE NULL END AS email_verified_at,
          CASE WHEN es.identity_id IS NULL THEN i.mobile ELSE NULL END AS mobile
        FROM applications a JOIN memberships m ON m.organization_id=a.organization_id AND m.identity_id=$1
        JOIN organizations o ON o.id=a.organization_id JOIN identities i ON i.id=m.identity_id
        LEFT JOIN enterprise_subjects es ON es.identity_id=i.id
        WHERE a.id=$2 AND a.enabled AND o.enabled AND m.enabled AND i.enabled
      ), plan_policy AS (
        SELECT p.catalog_application_id,p.permission_modules
        FROM application_plan_policies p JOIN target t ON t.id=p.application_id AND t.organization_id=p.organization_id
      ), active_subscriptions AS (
        SELECT s.id,s.plan_id,s.plan_version,v.name,v.modules,s.starts_at,s.ends_at
        FROM business_plan_subscriptions s
        JOIN target t ON t.id=s.application_id AND t.organization_id=s.organization_id
        JOIN plan_policy p ON p.catalog_application_id=s.catalog_application_id
        JOIN product_plan_versions v ON v.plan_id=s.plan_id AND v.version=s.plan_version
        WHERE s.revoked_at IS NULL AND s.starts_at<=now() AND s.ends_at>now() AND v.enabled
      ), assigned_roles AS (
        SELECT r.id,r.name FROM assignments x JOIN roles r ON r.id=x.role_id
        JOIN target t ON t.id=r.application_id WHERE x.identity_id=$1
        UNION
        SELECT r.id,r.name FROM access_group_members gm JOIN access_groups g ON g.id=gm.group_id
        JOIN access_group_roles gr ON gr.group_id=g.id JOIN roles r ON r.id=gr.role_id
        JOIN target t ON t.id=r.application_id AND t.organization_id=g.organization_id
        WHERE gm.identity_id=$1
      ), grants AS (
        SELECT rp.code FROM assigned_roles r JOIN role_permissions rp ON rp.role_id=r.id
        JOIN target t ON t.id=rp.application_id
        UNION
        SELECT ao.code FROM access_overrides ao JOIN target t ON t.id=ao.application_id
        WHERE ao.identity_id=$1 AND ao.allowed
      ), effective AS (
        SELECT DISTINCT grants.code FROM grants WHERE NOT EXISTS(
          SELECT 1 FROM access_overrides d WHERE d.identity_id=$1
          AND d.application_id=$2 AND d.code=grants.code AND NOT d.allowed
        )
      )
      SELECT target.*,
        CASE WHEN target.authorization_mode='centralized' THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name,id) FROM assigned_roles),'[]'::jsonb) ELSE '[]'::jsonb END AS roles,
        CASE WHEN target.authorization_mode='centralized' THEN COALESCE((SELECT jsonb_agg(code ORDER BY code) FROM effective),'[]'::jsonb) ELSE '[]'::jsonb END AS acl_permissions,
        (SELECT to_jsonb(p) FROM plan_policy p) AS plan_policy,
        COALESCE((SELECT jsonb_agg(s) FROM active_subscriptions s),'[]'::jsonb) AS active_subscriptions
      FROM target`,
      [subject, application],
    );
    return context ?? null;
  }
}
