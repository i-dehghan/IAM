import { Injectable } from "@nestjs/common";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { Database, type Sql } from "../platform/db.js";
import { config, readSecrets } from "../platform/config.js";

export function encryptCode(uid: string, code: string) {
  const iv = randomBytes(12),
    cipher = createCipheriv(
      "aes-256-gcm",
      Buffer.from(readSecrets().otpKey, "hex"),
      iv,
    );
  cipher.setAAD(Buffer.from(uid));
  const data = Buffer.concat([cipher.update(code, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((x) => x.toString("base64url"))
    .join(".");
}
export function decryptCode(uid: string, ciphertext: string) {
  const [iv, tag, data] = ciphertext
    .split(".")
    .map((v) => Buffer.from(v, "base64url"));
  const d = createDecipheriv(
    "aes-256-gcm",
    Buffer.from(readSecrets().otpKey, "hex"),
    iv,
  );
  d.setAAD(Buffer.from(uid));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString("utf8");
}
@Injectable()
export class NotificationService {
  // The challenge and delivery record are written within Identity's transaction:
  // this avoids a persisted challenge with no corresponding delivery request.
  async enqueue(
    q: Sql,
    uid: string,
    mobile: string,
    code: string,
    digest: string,
  ) {
    const encrypted = encryptCode(uid, code);
    if (config.otpMode === "sandbox") {
      await q.query(
        "DELETE FROM sandbox_messages WHERE expires_at<=now() OR interaction_id=$1",
        [uid],
      );
      await q.query(
        "INSERT INTO sandbox_messages(id,interaction_id,recipient,ciphertext,expires_at) VALUES($1,$2,$3,$4,now()+interval '3 minutes')",
        [randomUUID(), uid, mobile, encrypted],
      );
      return;
    }
    if (config.otpMode !== "kavenegar")
      throw new Error("OTP transport disabled");
    // No raw OTP in messages or logs. Worker is the only sender.
    await q.query(
      "INSERT INTO otp_delivery(id,interaction_id,challenge_digest,recipient,ciphertext,expires_at,state) VALUES($1,$2,$3,$4,$5,now()+interval '3 minutes','pending')",
      [randomUUID(), uid, digest, mobile, encrypted],
    );
  }
}
type DeliveryResult = "sent" | "failed" | "unknown";
export interface SmsTransport {
  send(recipient: string, code: string, request?: { id: string; expiresAt: string }): Promise<DeliveryResult>;
}
export class KavenegarTransport implements SmsTransport {
  async send(recipient: string, code: string): Promise<DeliveryResult> {
    const key = process.env.KAVENEGAR_API_KEY,
      template = process.env.KAVENEGAR_TEMPLATE;
    if (!key || !template) return "failed";
    try {
      const r = await fetch(
        "https://api.kavenegar.com/v1/" +
          encodeURIComponent(key) +
          "/verify/lookup.json",
        {
          method: "POST",
          body: new URLSearchParams({
            receptor: recipient,
            token: code,
            template,
          }),
          signal: AbortSignal.timeout(8000),
        },
      );
      const response = (await r.json()) as any;
      if (r.ok && response.return?.status === 200 && response.entries?.length)
        return "sent";
      // An explicit provider rejection is definitive; a transport/server error
      // may have accepted the send before losing its acknowledgement.
      if (
        r.status < 500 &&
        typeof response.return?.status === "number" &&
        response.return.status !== 200
      )
        return "failed";
      return "unknown";
    } catch {
      return "unknown";
    }
  }
}
export class DeliveryWorker {
  constructor(
    private db: Database,
    private transport: SmsTransport,
  ) {}
  async processOne() {
    // Claim exactly one row atomically. No automatic replay after ambiguous send.
    const row = await this.db.tx(async (q) => {
      await q.query(
        "UPDATE otp_delivery SET state='unknown',ciphertext=NULL WHERE state='sending' AND claimed_at<now()-interval '2 minutes'",
      );
      await q.query(
        "UPDATE otp_delivery SET state='expired',ciphertext=NULL WHERE state='pending' AND expires_at<=now()",
      );
      const [r] = await q.query(
        "SELECT d.* FROM otp_delivery d JOIN otp_challenges c ON c.interaction_id=d.interaction_id AND c.digest=d.challenge_digest WHERE d.state='pending' AND d.expires_at>now() AND c.used=false ORDER BY d.created_at FOR UPDATE OF d SKIP LOCKED LIMIT 1",
      );
      if (!r) return;
      await q.query(
        "UPDATE otp_delivery SET state='sending',claimed_at=now() WHERE id=$1",
        [r.id],
      );
      return r;
    });
    if (!row) return false;
    let outcome: DeliveryResult;
    try {
      outcome = await this.transport.send(
        row.recipient,
        decryptCode(row.interaction_id, row.ciphertext),
        { id: row.id, expiresAt: new Date(row.expires_at).toISOString() },
      );
    } catch {
      outcome = "unknown";
    }
    await this.db.tx(async (q) => {
      await q.query(
        "UPDATE otp_delivery SET state=$2,ciphertext=NULL WHERE id=$1 AND state='sending'",
        [row.id, outcome],
      );
      if (outcome === "failed")
        await q.query(
          "UPDATE otp_challenges SET used=true WHERE interaction_id=$1 AND digest=$2",
          [row.interaction_id, row.challenge_digest],
        );
    });
    return true;
  }
}
