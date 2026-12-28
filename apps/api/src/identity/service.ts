import {
  Injectable,
  UnauthorizedException,
  HttpException,
} from "@nestjs/common";
import {
  randomBytes,
  randomUUID,
  scrypt as cb,
  timingSafeEqual,
  createHmac,
  randomInt,
} from "node:crypto";
import { promisify } from "node:util";
import { Database, Sql } from "../platform/db.js";
import { config, readSecrets } from "../platform/config.js";
import { INBOX_CLIENT, inboxEnabled } from "../sandbox-inbox/policy.js";
import { NotificationService } from "../notification/service.js";
import { normalizeMobile } from "./domain/mobile.js";
import { enterpriseAccess, enterpriseIdentity } from "../federation/enterprise-policy.js";
const scrypt = promisify(cb);
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return (
    salt + ":" + ((await scrypt(password, salt, 64)) as Buffer).toString("hex")
  );
}
const dummy = "00000000000000000000000000000000:" + "00".repeat(64);
export async function verifyPassword(password: string, encoded: string) {
  const [salt, digest] = encoded.split(":");
  const actual = (await scrypt(password, salt, 64)) as Buffer;
  const expected = Buffer.from(digest ?? "", "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export { normalizeMobile } from "./domain/mobile.js";
export async function audit(
  q: Sql,
  action: string,
  actor: string | null,
  org: string | null,
  subject: string | null,
) {
  await q.query(
    "WITH event AS (INSERT INTO audit_events(id,action,actor_id,organization_id,subject) VALUES($1,$2,$3,$4,$5) RETURNING id,created_at) INSERT INTO audit_outbox(event_id,created_at) SELECT id,created_at FROM event",
    [randomUUID(), action, actor, org, subject],
  );
}
export interface Identity {
  id: string;
  email: string;
  name: string;
  username: string | null;
  mobile: string | null;
  enabled: boolean;
  platform_admin: boolean;
  password_hash: string;
  email_verified_at: Date | null;
  credential_changed_at: Date | null;
}
@Injectable()
export class IdentityService {
  constructor(
    private db: Database,
    private notification: NotificationService,
  ) {}
  async user(id: string) {
    return (
      await this.db.query<Identity>(
        "SELECT * FROM identities WHERE id=$1 AND enabled=true",
        [id],
      )
    )[0];
  }
  async lookup(identifier: string) {
    const mobile = normalizeMobile(identifier);
    return (
      await this.db.query<Identity>(
        "SELECT * FROM identities WHERE email=$1 OR mobile=$2 OR username=$1",
        [identifier.trim().toLowerCase(), mobile ?? null],
      )
    )[0];
  }
  async allowed(id: string, client: string) {
    if (["iam-console", "iam-account", "iam-developer"].includes(client))
      return false;
    const u = await this.user(id);
    if (!u) return false;
    const external = await enterpriseAccess(this.db, id, client);
    if (external !== undefined) return external;
    if (client === INBOX_CLIENT) return inboxEnabled() && u.platform_admin;
    if (client === "imbria-account") return true;
    if (client === "imbria-developer")
      return !!(
        await this.db.query(
          "SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.identity_id=$1 AND m.enabled AND m.org_admin AND o.enabled",
          [id],
        )
      ).length;
    if (client === "imbria-console")
      return (
        u.platform_admin ||
        !!(
          await this.db.query(
            "SELECT 1 FROM memberships m JOIN organizations o ON o.id=m.organization_id WHERE m.identity_id=$1 AND m.enabled AND m.org_admin AND o.enabled",
            [id],
          )
        ).length
      );
    return !!(
      await this.db.query(
        "SELECT 1 FROM applications a JOIN organizations o ON o.id=a.organization_id JOIN memberships m ON m.organization_id=o.id WHERE a.id=$1 AND a.enabled AND o.enabled AND m.enabled AND m.identity_id=$2",
        [client, id],
      )
    ).length;
  }
  async throttle(bucket: string, limit: number, seconds: number) {
    const digest = createHmac("sha256", readSecrets().otpKey)
      .update(bucket)
      .digest("hex");
    const [r] = await this.db.query(
      "INSERT INTO auth_limits(bucket,count,expires_at) VALUES($1,1,now()+$2*interval '1 second') ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN auth_limits.expires_at<=now() THEN 1 ELSE auth_limits.count+1 END,expires_at=CASE WHEN auth_limits.expires_at<=now() THEN excluded.expires_at ELSE auth_limits.expires_at END RETURNING count",
      [digest, seconds],
    );
    if (Number(r.count) > limit)
      throw new HttpException("Try again later", 429);
  }
  async password(
    identifier: string,
    password: string,
    client: string,
    ip: string,
  ) {
    await this.throttle("password-ip:" + ip, 40, 300);
    const u = await this.lookup(identifier);
    // Email, mobile (including Persian digits), and username are aliases of
    // the same identity. An attacker must not get a fresh quota per alias.
    await this.throttle(
      "password-id:" + (u?.id ?? normalizeMobile(identifier) ?? identifier.trim().toLowerCase()),
      8,
      300,
    );
    const valid = await verifyPassword(password, u?.password_hash ?? dummy);
    if (!valid || !u?.enabled || (await enterpriseIdentity(this.db, u.id)) || !(await this.allowed(u.id, client))) {
      await audit(this.db, "login.failed", null, null, null);
      throw new UnauthorizedException(
        "Invalid credentials or application access",
      );
    }
    await audit(this.db, "login.password", u.id, null, client);
    return u;
  }
  private digest(uid: string, code: string) {
    return createHmac("sha256", readSecrets().otpKey)
      .update(uid + ":" + code)
      .digest("hex");
  }
  async requestOtp(
    uid: string,
    identifier: string,
    client: string,
    ip: string,
  ) {
    if (client === INBOX_CLIENT || config.otpMode === "disabled")
      throw new UnauthorizedException("OTP unavailable");
    const mobile = normalizeMobile(identifier);
    if (!mobile) throw new UnauthorizedException("Invalid mobile");
    await this.throttle("otp-ip:" + ip, 20, 300);
    await this.throttle("otp-mobile:" + mobile, 1, 60);
    const u = await this.lookup(mobile);
    if (!u?.enabled || (await enterpriseIdentity(this.db, u.id)) || !(await this.allowed(u.id, client))) return;
    const code = String(randomInt(0, 1000000)).padStart(6, "0");
    const digest = this.digest(uid, code);
    if (config.otpMode === "test" && process.env.IAM_TEST_DB !== "memory")
      throw new UnauthorizedException("OTP unavailable");
    if (config.otpMode === "kavenegar" && !config.databaseUrl)
      throw new UnauthorizedException(
        "Real OTP requires dedicated PostgreSQL and a worker",
      );
    await this.db.tx(async (q) => {
      await q.query(
        "INSERT INTO otp_challenges(interaction_id,identity_id,digest,expires_at) VALUES($1,$2,$3,now()+interval '3 minutes') ON CONFLICT(interaction_id) DO UPDATE SET identity_id=excluded.identity_id,digest=excluded.digest,expires_at=excluded.expires_at,attempts=0,used=false",
        [uid, u.id, digest],
      );
      if (config.otpMode !== "test")
        await this.notification.enqueue(q, uid, mobile, code, digest);
    });
    if (config.otpMode === "test") return code;
  }
  async verifyOtp(uid: string, code: string, client: string, ip: string) {
    if (client === INBOX_CLIENT) throw new UnauthorizedException("OTP unavailable");
    await this.throttle("verify-ip:" + ip, 40, 300);
    const found = await this.db.query(
      "UPDATE otp_challenges SET attempts=attempts+1,used=(digest=$2 OR attempts>=4) WHERE interaction_id=$1 AND used=false AND expires_at>now() AND attempts<5 RETURNING identity_id,digest",
      [uid, this.digest(uid, code)],
    );
    const r = found[0];
    if (
      !r ||
      r.digest !== this.digest(uid, code) ||
      (await enterpriseIdentity(this.db, r.identity_id)) ||
      !(await this.allowed(r.identity_id, client))
    )
      throw new UnauthorizedException("Invalid or expired code");
    await audit(this.db, "login.otp", r.identity_id, null, client);
    return (await this.user(r.identity_id))!;
  }
}
