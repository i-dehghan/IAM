import {
  Injectable,
  BadRequestException,
  UnauthorizedException,
  ForbiddenException,
} from "@nestjs/common";
import { randomBytes, createHmac } from "node:crypto";
import * as OTPAuth from "otpauth";
import { Database, type Sql } from "../platform/db.js";
import { readSecrets } from "../platform/config.js";
import { encryptCode, decryptCode } from "../notification/service.js";
import { IdentityService, verifyPassword, audit } from "./service.js";
import { identityRevocation } from "../federation/enterprise-session-fence.js";
const key = (id: string) => "mfa:" + id;
const recoveryDigest = (id: string, code: string) =>
  createHmac("sha256", readSecrets().otpKey)
    .update("mfa-recovery:" + id + ":" + code)
    .digest("hex");
export const validMfaCode = /^(?:\d{6}|[A-Za-z0-9_-]{22})$/;
function totp(secret: string, label = "account") {
  return new OTPAuth.TOTP({
    issuer: "IAM",
    label,
    algorithm: "SHA1",
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secret),
  });
}
function counter(ciphertext: string, id: string, code: string) {
  if (!/^\d{6}$/.test(code)) return null;
  const timestamp = Date.now(),
    delta = totp(decryptCode(key(id), ciphertext)).validate({
      token: code,
      window: 1,
      timestamp,
    });
  return delta === null ? null : Math.floor(timestamp / 30000) + delta;
}
export async function revokeIdentitySessions(q: Sql, id: string) {
  await q.query("DELETE FROM oidc_records WHERE payload->>'accountId'=$1", [
    id,
  ]);
  await q.query("UPDATE mfa_pending_login SET used=true WHERE identity_id=$1", [
    id,
  ]);
  await q.query("UPDATE otp_challenges SET used=true WHERE identity_id=$1", [
    id,
  ]);
}
@Injectable()
export class MfaService {
  constructor(
    private db: Database,
    private identities: IdentityService,
  ) {}
  async enabled(id: string) {
    return !!(
      await this.db.query(
        "SELECT 1 FROM mfa_credentials WHERE identity_id=$1",
        [id],
      )
    ).length;
  }
  async status(id: string) {
    const enabled = await this.enabled(id);
    const [r] = await this.db.query(
      "SELECT count(*)::int AS count FROM mfa_recovery_codes WHERE identity_id=$1 AND used_at IS NULL",
      [id],
    );
    return { enabled, recoveryCodesRemaining: Number(r.count) };
  }
  private async password(id: string, password: string, ip: string) {
    await this.identities.throttle("mfa-password-ip:" + ip, 20, 300);
    await this.identities.throttle("mfa-password-id:" + id, 6, 300);
    const u = await this.identities.user(id);
    if (!u || !(await verifyPassword(password, u.password_hash)))
      throw new UnauthorizedException("Invalid password");
    return u;
  }
  async begin(id: string, password: string, ip: string) {
    const u = await this.password(id, password, ip);
    if (await this.enabled(id))
      throw new BadRequestException("MFA already enabled");
    const secret = new OTPAuth.Secret({ size: 20 }).base32;
    await this.db.query(
      "INSERT INTO mfa_enrollments(identity_id,ciphertext,expires_at) VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(identity_id) DO UPDATE SET ciphertext=excluded.ciphertext,expires_at=excluded.expires_at",
      [id, encryptCode(key(id), secret)],
    );
    return { secret, uri: totp(secret, u.email).toString() };
  }
  async confirm(id: string, code: string, ip: string) {
    await this.identities.throttle("mfa-confirm:" + id, 6, 300);
    await this.identities.throttle("mfa-confirm-ip:" + ip, 30, 300);
    const codes = Array.from({ length: 10 }, () =>
      randomBytes(16).toString("base64url"),
    );
    const result = await this.db.tx(async (q) => {
      const [pending] = await q.query(
        "SELECT * FROM mfa_enrollments WHERE identity_id=$1 AND expires_at>now() FOR UPDATE",
        [id],
      );
      if (!pending) return false;
      const n = counter(pending.ciphertext, id, code);
      if (n === null) return false;
      const inserted = await q.query(
        "INSERT INTO mfa_credentials(identity_id,ciphertext,last_counter) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING identity_id",
        [id, pending.ciphertext, n],
      );
      if (!inserted.length) return false;
      await q.query("DELETE FROM mfa_enrollments WHERE identity_id=$1", [id]);
      await q.query("DELETE FROM mfa_recovery_codes WHERE identity_id=$1", [
        id,
      ]);
      for (const c of codes)
        await q.query(
          "INSERT INTO mfa_recovery_codes(identity_id,digest) VALUES($1,$2)",
          [id, recoveryDigest(id, c)],
        );
      await revokeIdentitySessions(q, id);
      await audit(q, "mfa.enabled", id, null, id);
      return true;
    });
    if (!result) throw new UnauthorizedException("Invalid MFA enrollment code");
    return { enabled: true, recoveryCodes: codes };
  }
  private async consume(q: Sql, id: string, code: string) {
    const [cred] = await q.query(
      "SELECT * FROM mfa_credentials WHERE identity_id=$1 FOR UPDATE",
      [id],
    );
    if (!cred) return false;
    if (/^\d{6}$/.test(code)) {
      const n = counter(cred.ciphertext, id, code);
      if (n === null || n <= Number(cred.last_counter)) return false;
      await q.query(
        "UPDATE mfa_credentials SET last_counter=$2 WHERE identity_id=$1",
        [id, n],
      );
      return true;
    }
    if (!validMfaCode.test(code)) return false;
    const [r] = await q.query(
      "UPDATE mfa_recovery_codes SET used_at=now() WHERE identity_id=$1 AND digest=$2 AND used_at IS NULL RETURNING digest",
      [id, recoveryDigest(id, code)],
    );
    return !!r;
  }
  async disable(id: string, password: string, code: string, ip: string) {
    await this.password(id, password, ip);
    await this.identities.throttle("mfa-disable:" + id, 5, 300);
    const ok = await this.db.tx(async (q) => {
      if (!(await this.consume(q, id, code))) return false;
      await q.query("DELETE FROM mfa_credentials WHERE identity_id=$1", [id]);
      await q.query("DELETE FROM mfa_enrollments WHERE identity_id=$1", [id]);
      await q.query("DELETE FROM mfa_recovery_codes WHERE identity_id=$1", [
        id,
      ]);
      await revokeIdentitySessions(q, id);
      await audit(q, "mfa.disabled", id, null, id);
      return true;
    });
    if (!ok) throw new UnauthorizedException("Invalid MFA code");
    return { enabled: false };
  }
  async prepare(uid: string, id: string, client: string, method: string, authenticatedAt?: number) {
    if (!(await this.enabled(id))) return false;
    await this.db.query(
      "INSERT INTO mfa_pending_login(interaction_id,identity_id,client_id,primary_amr,expires_at,authenticated_at) VALUES($1,$2,$3,$4,now()+interval '5 minutes',$5) ON CONFLICT(interaction_id) DO UPDATE SET identity_id=excluded.identity_id,client_id=excluded.client_id,primary_amr=excluded.primary_amr,expires_at=excluded.expires_at,authenticated_at=excluded.authenticated_at,used=false",
      [uid, id, client, method, authenticatedAt??null],
    );
    return true;
  }
  async pending(uid: string, client: string) {
    return !!(
      await this.db.query(
        "SELECT 1 FROM mfa_pending_login WHERE interaction_id=$1 AND client_id=$2 AND expires_at>now() AND used=false",
        [uid, client],
      )
    ).length;
  }
  async verifyLogin(uid: string, client: string, code: string, ip: string) {
    await this.identities.throttle("mfa-login-ip:" + ip, 35, 300);
    const [pending] = await this.db.query(
      "SELECT identity_id FROM mfa_pending_login WHERE interaction_id=$1 AND client_id=$2 AND expires_at>now() AND used=false",
      [uid, client],
    );
    if (!pending) throw new UnauthorizedException("MFA login expired");
    await this.identities.throttle(
      "mfa-login-user:" + pending.identity_id,
      8,
      300,
    );
    if (!(await this.identities.allowed(pending.identity_id, client)))
      throw new ForbiddenException();
    const result = await this.db.tx(async (q) => {
      const [r] = await q.query(
        "SELECT * FROM mfa_pending_login WHERE interaction_id=$1 AND client_id=$2 AND expires_at>now() AND used=false FOR UPDATE",
        [uid, client],
      );
      if (!r) return;
      const external=await identityRevocation(q,r.identity_id);
      const authTime=external?Number(r.authenticated_at):undefined;
      if(external&&(external.deprovisioned_at||!Number.isSafeInteger(authTime)||Number(authTime)<=Number(external.logout_before)))return;
      if(!(await this.consume(q, r.identity_id, code)))return;
      await q.query(
        "UPDATE mfa_pending_login SET used=true WHERE interaction_id=$1",
        [uid],
      );
      await audit(q, "login.mfa", r.identity_id, null, client);
      return {
        id: r.identity_id as string,
        authTime,
        amr: [
          r.primary_amr,
          /^\d{6}$/.test(code) ? "otp" : "recovery_code",
          "mfa",
        ] as string[],
      };
    });
    if (!result) throw new UnauthorizedException("Invalid or expired MFA code");
    return result;
  }
}
