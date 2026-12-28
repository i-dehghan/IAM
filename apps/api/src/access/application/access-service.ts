import { Injectable, ForbiddenException } from "@nestjs/common";
import { accessPolicy, permissionDecision, moduleDecision, type ProductPrincipal } from "../domain/policy.js";
import { AccessSnapshotPort } from "./ports.js";
export abstract class IssuerPort { abstract readonly value: string; }
@Injectable()
export class AccessService {
  constructor(private readonly snapshots: AccessSnapshotPort, private readonly issuer: IssuerPort) {}
  // One snapshot covers membership, application status, identity, roles and
  // explicit denies. Neither caller-provided tenant IDs nor platform roles
  // may widen the application token's authorization.
  private async applicationContext(p: ProductPrincipal) {
    if (
      !p.scopes.includes("openid") ||
      ["imbria-console", "imbria-account", "imbria-developer", "imbria-sandbox-inbox"].includes(
        p.client,
      )
    )
      throw new ForbiddenException("Application user token required");
    const context = await this.snapshots.load(p.id, p.client);
    if (!context) throw new ForbiddenException();
    return accessPolicy(context);
  }
  async permissions(p: ProductPrincipal) {
    const context = await this.applicationContext(p);
    return {
      subject: p.id,
      application: p.client,
      organizationId: context.organization_id,
      authorizationMode: context.mode,
      planEntitlements: context.plan,
      roles: context.roles as { id: string; name: string }[],
      permissions: context.permissions as string[],
    };
  }
  async accessDecision(p: ProductPrincipal, permission: string) {
    const context = await this.applicationContext(p);
    const decision = permissionDecision(context, permission);
    return {
      subject:p.id,application:p.client,organizationId:context.organization_id,
      authorizationMode:context.mode,roles:context.roles,permissions:context.permissions,
      planEntitlements:context.plan,...decision,
    };
  }
  async moduleDecision(p: ProductPrincipal,module: string) {
    const context=await this.applicationContext(p);
    return {subject:p.id,application:p.client,organizationId:context.organization_id,
      authorizationMode:context.mode,module,planEntitlements:context.plan,
      planAllowed:moduleDecision(context,module)};
  }
  async profile(p: ProductPrincipal) {
    const context = await this.applicationContext(p);
    return {
      issuer: this.issuer.value,
      subject: p.id,
      application: p.client,
      organizationId: context.organization_id,
      authorizationMode: context.mode,
      planEntitlements: context.plan,
      tokenExpiresAt: p.expiresAt,
      roles: context.roles as { id: string; name: string }[],
      permissions: context.permissions as string[],
      ...(p.scopes.includes("profile")
        ? {
            name: context.name,
            username: context.username,
          }
        : {}),
      ...(p.scopes.includes("email")
        ? {
            email: context.email,
            emailVerified: !!context.email_verified_at,
          }
        : {}),
      ...(p.scopes.includes("phone")
        ? {
            mobile: context.mobile,
            // A stored mobile or a sandbox OTP is not durable proof of ownership.
            mobileVerified: false,
          }
        : {}),
    };
  }
}
