import nodemailer from "nodemailer";
import { config, remoteSms } from "../platform/config.js";
import { smtpOptions } from "./email.js";
const selected = process.argv.slice(2);
if (
  !selected.length ||
  selected.some((v) => !["--smtp", "--google", "--kavenegar"].includes(v))
)
  throw new Error(
    "Specify --smtp, --google or --kavenegar. No messages will be sent.",
  );
let failed = false;
for (const provider of selected) {
  try {
    if (provider === "--smtp") {
      if (config.emailMode !== "smtp") throw new Error("SMTP not enabled");
      const transporter = nodemailer.createTransport(smtpOptions());
      await transporter.verify();
      transporter.close();
      console.log(
        "SMTP: TLS and authentication accepted; delivery not tested.",
      );
    } else if (provider === "--google") {
      if (!config.googleEnabled) throw new Error("Google not configured");
      const r = await fetch(
        "https://accounts.google.com/.well-known/openid-configuration",
        { signal: AbortSignal.timeout(8000) },
      );
      const doc = (await r.json()) as any;
      if (
        !r.ok ||
        doc.issuer !== "https://accounts.google.com" ||
        !doc.authorization_endpoint ||
        !doc.token_endpoint
      )
        throw new Error("Discovery unavailable");
      console.log(
        "Google: discovery reachable; client credentials and live sign-in must be verified via the browser.",
      );
    } else {
      if (config.otpMode !== "kavenegar")
        throw new Error("Kavenegar mode not enabled");
      if (remoteSms) { console.log("Kavenegar: credentials belong to the separate Notification service; validate there. No SMS sent."); continue; }
      const key = process.env.KAVENEGAR_API_KEY!;
      const r = await fetch(
        "https://api.kavenegar.com/v1/" +
          encodeURIComponent(key) +
          "/account/info.json",
        { signal: AbortSignal.timeout(8000) },
      );
      const result = (await r.json()) as any;
      const code = result.return?.status;
      if (!r.ok || code !== 200) {
        console.log(
          "Kavenegar: account status " +
            (typeof code === "number" ? code : r.status) +
            "; no SMS sent.",
        );
        failed = true;
      } else
        console.log(
          "Kavenegar: account endpoint accepted; template and delivery not tested.",
        );
    }
  } catch {
    failed = true;
    console.log(
      provider.slice(2) +
        ": configuration or connection check failed; no messages sent.",
    );
  }
}
if (failed) process.exitCode = 1;
