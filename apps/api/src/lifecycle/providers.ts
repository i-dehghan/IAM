import {
  Controller,
  Get,
  Req,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import { TokenGuard, type ApiRequest } from "../directory/management.js";
import { IdentityService } from "../identity/service.js";
import { Database } from "../platform/db.js";
import { config, remoteSms } from "../platform/config.js";
import { enterpriseProviderInventory } from "../federation/enterprise-config.js";
@Controller("api/v1/providers")
@UseGuards(TokenGuard)
export class ProviderStatusController {
  constructor(
    private identities: IdentityService,
    private db: Database,
  ) {}
  @Get("status")
  async status(@Req() r: ApiRequest) {
    const u = await this.identities.user(r.principal.id);
    if (r.principal.client !== "imbria-console" || !u?.platform_admin)
      throw new ForbiddenException();
    const [sms, email, events, links] = await Promise.all([
      this.db.query(
        "SELECT state,count(*)::int AS count FROM otp_delivery GROUP BY state",
      ),
      this.db.query(
        "SELECT state,count(*)::int AS count FROM account_notices GROUP BY state",
      ),
      this.db.query("SELECT organization_id,provider_id,authority,kind,count(*)::int AS count FROM enterprise_revocation_receipts GROUP BY organization_id,provider_id,authority,kind"),
      this.db.query(`SELECT s.organization_id,s.provider_id,s.authority,count(*)::int AS linked,
        count(*) FILTER(WHERE r.deprovisioned_at IS NOT NULL)::int AS deprovisioned
        FROM enterprise_subjects s LEFT JOIN enterprise_subject_revocations r
        ON (r.organization_id,r.provider_id,r.authority,r.subject_digest)=(s.organization_id,s.provider_id,s.authority,s.subject_digest)
        GROUP BY s.organization_id,s.provider_id,s.authority`),
    ]);
    const enterprise=enterpriseProviderInventory().map(p=>{
      const match=(row:Record<string,unknown>)=>row.organization_id===p.organizationId&&row.provider_id===p.id&&row.authority===p.authority;
      const link=links.find(match);
      const accepted=events.filter(match);
      return {id:p.id,label:p.label,organizationId:p.organizationId,enabled:p.enabled,mode:p.mode,allowJitProvisioning:p.allowJitProvisioning,
        logoutConfigured:p.backchannelLogout,deprovisionConfigured:!!p.deprovisioner,directoryReadConfigured:!!p.directoryReader,
        linked:Number(link?.linked??0),deprovisioned:Number(link?.deprovisioned??0),
        logoutReceipts:accepted.filter(x=>x.kind==="logout").reduce((n,x)=>n+Number(x.count),0),
        deprovisionReceipts:accepted.filter(x=>x.kind!=="logout").reduce((n,x)=>n+Number(x.count),0),
        logoutUri:p.backchannelLogout?config.origin+"/federation/enterprise/"+p.id+"/backchannel-logout":null};
    });
    return {
      enterprise:{mode:"OIDC",configured:enterprise.some(p=>p.enabled),liveVerified:false,providers:enterprise},
      google: {
        configured: config.googleEnabled,
        callback: config.origin + "/federation/google/callback",
        liveVerified: false,
      },
      sms: {
        mode: config.otpMode,
        configured:
          config.otpMode === "kavenegar" &&
          !!(remoteSms || (process.env.KAVENEGAR_API_KEY && process.env.KAVENEGAR_TEMPLATE)),
        transport: remoteSms ? "remote" : "local",
        queue: sms,
        liveVerified: false,
      },
      email: {
        mode: config.emailMode,
        configured: config.emailMode === "smtp",
        queue: email,
        liveVerified: false,
      },
      captcha: {
        mode: config.captchaMode,
        configured: config.captchaMode === "turnstile",
        liveVerified: false,
      },
    };
  }
}
