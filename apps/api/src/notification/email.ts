import { readFileSync } from "node:fs";
import nodemailer from "nodemailer";
import { Database } from "../platform/db.js";
import { config } from "../platform/config.js";
import { decryptCode } from "./service.js";
import { audit } from "../identity/service.js";
export type EmailDeliveryOutcome = "sent" | "failed" | "unknown";
export interface AccountEmailTransport {
  send(
    recipient: string,
    kind: "invite" | "reset" | "onboard",
    link: string,
    id: string,
  ): Promise<EmailDeliveryOutcome>;
}
export function smtpOptions() {
  const port = Number(process.env.SMTP_PORT ?? 587),
    host = process.env.SMTP_HOST;
  if (
    !host ||
    ![465, 587].includes(port) ||
    !process.env.SMTP_USER ||
    !process.env.SMTP_PASSWORD ||
    !process.env.SMTP_FROM
  )
    throw new Error("Missing SMTP settings");
  return {
    host,
    port,
    secure: port === 465,
    requireTLS: port === 587,
    ignoreTLS: false,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    tls: {
      rejectUnauthorized: true,
      minVersion: "TLSv1.2" as const,
      ...(process.env.SMTP_CA_FILE
        ? { ca: readFileSync(process.env.SMTP_CA_FILE) }
        : {}),
    },
    logger: false,
    debug: false,
  };
}
interface Mailer {
  sendMail(
    options: any,
  ): Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
}
export class SmtpAccountTransport implements AccountEmailTransport {
  private readonly mailer: Mailer;
  constructor(mailer?: Mailer) {
    this.mailer = mailer ?? nodemailer.createTransport(smtpOptions());
  }
  async send(
    recipient: string,
    kind: "invite" | "reset" | "onboard",
    link: string,
    id: string,
  ): Promise<EmailDeliveryOutcome> {
    const url = new URL(link);
    if (
      url.origin !== config.origin ||
      url.pathname !==
        (kind === "onboard" ? "/account/onboard/accept" : "/account/" + kind) ||
      !url.hash
    )
      return "failed";
    // Single envelope recipient, plain text, no tracking, no sensitive log output.
    try {
      const info = await this.mailer.sendMail({
        from: process.env.SMTP_FROM,
        to: recipient,
        subject:
          kind === "onboard"
            ? "Imbria — ثبت سازمان"
            : kind === "invite"
              ? "Imbria — دعوت به سازمان"
              : "Imbria — بازیابی رمز عبور",
        text:
          kind === "onboard"
            ? "برای تکمیل ثبت سازمان لینک یک‌بارمصرف زیر را باز کنید:\n" +
              link +
              "\nاگر این درخواست از شما نبوده است، آن را نادیده بگیرید."
            : kind === "invite"
              ? "برای پذیرش دعوت سازمان و تعیین رمز حساب، این لینک یک‌بارمصرف را باز کنید:\n" +
                link +
                "\nاگر انتظار دعوت نداشتید، این پیام را نادیده بگیرید."
              : "برای تعیین رمز عبور جدید، این لینک یک‌بارمصرف را باز کنید:\n" +
                link +
                "\nاگر این درخواست از شما نبوده است، آن را نادیده بگیرید.",
        messageId: "<" + id + "@" + url.hostname + ">",
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      return info.accepted?.length === 1 && !info.rejected?.length
        ? "sent"
        : info.rejected?.length
          ? "failed"
          : "unknown";
    } catch (e) {
      // A definite SMTP 5xx envelope/recipient rejection is failed; timeout or
      // transport disconnect after DATA is ambiguous and must never be resent.
      const error = e as { responseCode?: number; command?: string };
      return error.responseCode !== undefined &&
        error.responseCode >= 500 &&
        ["MAIL FROM", "RCPT TO", "AUTH"].some((v) =>
          error.command?.startsWith(v),
        )
        ? "failed"
        : "unknown";
    }
  }
}
export class AccountEmailWorker {
  constructor(
    private db: Database,
    private transport: AccountEmailTransport,
  ) {}
  async processOne() {
    const item = await this.db.tx(async (q) => {
      await q.query(
        "UPDATE account_notices SET state='unknown',ciphertext=NULL WHERE state='sending' AND claimed_at<now()-interval '2 minutes'",
      );
      await q.query(
        "UPDATE account_notices n SET state='expired',ciphertext=NULL FROM account_actions a WHERE n.action_id=a.id AND n.state IN ('pending','sandbox') AND (n.expires_at<=now() OR a.used_at IS NOT NULL)",
      );
      const [r] = await q.query(
        "SELECT n.* FROM account_notices n JOIN account_actions a ON a.id=n.action_id WHERE n.state='pending' AND n.expires_at>now() AND a.expires_at>now() AND a.used_at IS NULL ORDER BY n.created_at FOR UPDATE OF n SKIP LOCKED LIMIT 1",
      );
      if (!r) return;
      await q.query(
        "UPDATE account_notices SET state='sending',claimed_at=now() WHERE id=$1",
        [r.id],
      );
      return r;
    });
    if (!item) return false;
    let outcome: EmailDeliveryOutcome;
    try {
      outcome = await this.transport.send(
        item.recipient,
        item.kind,
        decryptCode("account:" + item.action_id, item.ciphertext),
        item.id,
      );
    } catch {
      outcome = "unknown";
    }
    await this.db.tx(async (q) => {
      await q.query(
        "UPDATE account_notices SET state=$2,ciphertext=NULL WHERE id=$1 AND state='sending'",
        [item.id, outcome],
      );
      if (outcome === "failed")
        await q.query(
          "UPDATE account_actions SET used_at=now() WHERE id=$1 AND used_at IS NULL",
          [item.action_id],
        );
      const [a] = await q.query(
        "SELECT organization_id,identity_id FROM account_actions WHERE id=$1",
        [item.action_id],
      );
      await audit(
        q,
        "email." + outcome,
        a?.identity_id ?? null,
        a?.organization_id ?? null,
        item.action_id,
      );
    });
    return true;
  }
}
