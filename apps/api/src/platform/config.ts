import { readFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { randomBytes, generateKeyPairSync } from "node:crypto";
import { fileURLToPath } from "node:url";
export const root = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../..",
);
const sandboxTls = process.env.IMBRIA_SANDBOX_TLS === "1";
if (process.env.IMBRIA_SANDBOX_TLS && !["0", "1"].includes(process.env.IMBRIA_SANDBOX_TLS))
  throw new Error("Invalid Sandbox TLS mode");
export const config = {
  port: Number(process.env.PORT ?? 8080),
  origin: process.env.PUBLIC_ORIGIN ?? "http://localhost:8080",
  production: process.env.NODE_ENV === "production",
  sandboxTls,
  dataPlane: process.env.IMBRIA_DATA_PLANE ?? "shared",
  instanceId: process.env.IMBRIA_INSTANCE_ID,
  secureTransport: process.env.NODE_ENV === "production" || sandboxTls,
  databaseUrl: process.env.DATABASE_URL,
  dataDir: resolve(root, ".data"),
  otpMode: process.env.OTP_MODE ?? "disabled",
  emailMode: process.env.EMAIL_MODE ?? "disabled",
  captchaMode: process.env.CAPTCHA_MODE ?? "disabled",
  googleEnabled: !!(
    process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
  ),
  secretsFile:
    process.env.IAM_SECRETS_FILE ?? resolve(root, ".data/secrets.json"),
};
if (new URL(config.origin).origin !== config.origin)
  throw new Error("PUBLIC_ORIGIN must be an origin");
if (sandboxTls) {
  if (
    config.production ||
    !config.databaseUrl ||
    !["postgres:", "postgresql:"].includes(new URL(config.databaseUrl).protocol) ||
    !config.origin.startsWith("https://") ||
    !process.env.IAM_SECRETS_FILE ||
    config.otpMode !== "sandbox" ||
    config.emailMode !== "sandbox" ||
    config.captchaMode !== "disabled" ||
    process.env.GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_SECRET ||
    process.env.KAVENEGAR_API_KEY || process.env.SMTP_PASSWORD ||
    !["127.0.0.1", "::1"].includes(process.env.IMBRIA_BIND_HOST ?? "127.0.0.1")
  )
    throw new Error("TLS Sandbox requires isolated PostgreSQL, HTTPS, explicit secrets, loopback bind and synthetic inboxes only");
}
if (!["shared", "private"].includes(config.dataPlane))
  throw new Error("Invalid Imbria data plane");
if (config.dataPlane === "private") {
  if (
    !config.secureTransport ||
    !config.databaseUrl ||
    !["postgres:", "postgresql:"].includes(new URL(config.databaseUrl).protocol) ||
    !process.env.IAM_SECRETS_FILE ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(config.instanceId ?? "")
  ) throw new Error("Private data plane requires HTTPS, dedicated PostgreSQL, explicit keys and stable instance UUID");
} else if (config.instanceId) {
  throw new Error("Instance UUID requires private data plane");
}
if (
  config.production &&
  (!config.databaseUrl ||
    !config.origin.startsWith("https://") ||
    !process.env.IAM_SECRETS_FILE)
)
  throw new Error("Production requires PostgreSQL, HTTPS and external secrets");
if (
  !["disabled", "test", "sandbox", "kavenegar"].includes(config.otpMode) ||
  (config.production && ["test", "sandbox"].includes(config.otpMode))
)
  throw new Error("Invalid OTP mode");
if (
  !["disabled", "sandbox", "smtp"].includes(config.emailMode) ||
  (config.production && config.emailMode === "sandbox")
)
  throw new Error("Invalid email mode");
if (
  config.emailMode === "smtp" &&
  (!config.databaseUrl ||
    !process.env.SMTP_HOST ||
    !["465", "587"].includes(process.env.SMTP_PORT ?? "587") ||
    !process.env.SMTP_USER ||
    !process.env.SMTP_PASSWORD ||
    !process.env.SMTP_FROM)
)
  throw new Error(
    "SMTP requires dedicated PostgreSQL, TLS port 465 or 587, credentials and sender",
  );
const remoteSmsUrl = process.env.IMBRIA_SMS_DISPATCH_URL;
const remoteSmsToken = process.env.IMBRIA_SMS_DISPATCH_TOKEN;
const syntheticSmsDispatch = process.env.IMBRIA_SMS_DISPATCH_TEST === "1";
if (remoteSmsUrl || remoteSmsToken || syntheticSmsDispatch) {
  const target = new URL(remoteSmsUrl ?? "invalid");
  const isLoopback = ["127.0.0.1", "localhost", "[::1]"].includes(target.hostname);
  if (config.otpMode !== "kavenegar" || !config.databaseUrl ||
      !remoteSmsToken || !/^[A-Za-z0-9_-]{43,256}$/.test(remoteSmsToken) ||
      target.pathname !== "/internal/v1/sms/dispatch" || target.search || target.hash ||
      target.username || target.password ||
      (target.protocol !== "https:" && !(target.protocol === "http:" && isLoopback && !config.production)) ||
      (syntheticSmsDispatch && (config.production || !isLoopback || process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1")) ||
      process.env.KAVENEGAR_API_KEY || process.env.KAVENEGAR_TEMPLATE)
    throw new Error("Remote SMS transport requires the configured private endpoint and exclusive service credentials");
}
if (
  config.otpMode === "kavenegar" &&
  (!config.databaseUrl ||
    (!remoteSmsUrl && (!process.env.KAVENEGAR_API_KEY || !process.env.KAVENEGAR_TEMPLATE)))
)
  throw new Error("Kavenegar requires dedicated PostgreSQL and a local or remote SMS transport");
export const remoteSms = remoteSmsUrl ? {
  endpoint: remoteSmsUrl, token: remoteSmsToken!,
  mode: (syntheticSmsDispatch ? "synthetic" : "kavenegar") as "synthetic" | "kavenegar",
} : null;
if (!!process.env.GOOGLE_CLIENT_ID !== !!process.env.GOOGLE_CLIENT_SECRET)
  throw new Error("Google federation requires both client ID and secret");

if (
  !["disabled", "turnstile"].includes(config.captchaMode) ||
  (config.captchaMode === "turnstile" &&
    (!process.env.TURNSTILE_SITE_KEY || !process.env.TURNSTILE_SECRET_KEY))
)
  throw new Error("Invalid CAPTCHA configuration");
export interface Secrets {
  cookies: string[];
  otpKey: string;
  jwks: { keys: Record<string, unknown>[] };
}
export function provisionSecrets() {
  if (config.production)
    throw new Error("Local setup cannot provision production secrets");
  if (existsSync(config.secretsFile)) return;
  mkdirSync(dirname(config.secretsFile), { recursive: true, mode: 0o700 });
  const pair = generateKeyPairSync("rsa", { modulusLength: 3072 });
  const jwk = pair.privateKey.export({ format: "jwk" });
  const secrets = {
    cookies: [randomBytes(48).toString("base64url")],
    otpKey: randomBytes(32).toString("hex"),
    jwks: {
      keys: [
        {
          ...jwk,
          kid: randomBytes(12).toString("hex"),
          use: "sig",
          alg: "RS256",
        },
      ],
    },
  };
  writeFileSync(config.secretsFile, JSON.stringify(secrets), {
    mode: 0o600,
    flag: "wx",
  });
}
export function readSecrets(): Secrets {
  const s = JSON.parse(readFileSync(config.secretsFile, "utf8")) as Secrets;
  if (
    !s.cookies?.length ||
    s.cookies.some((k) => k.length < 32) ||
    !/^[0-9a-f]{64}$/.test(s.otpKey) ||
    !s.jwks?.keys?.length
  )
    throw new Error("Invalid IAM secrets");
  return s;
}
