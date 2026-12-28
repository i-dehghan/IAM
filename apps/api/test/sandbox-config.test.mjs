import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const base = {
  PATH: process.env.PATH,
  NODE_ENV: "development",
  IMBRIA_SANDBOX_TLS: "1",
  PUBLIC_ORIGIN: "https://sandbox.example.test",
  DATABASE_URL: "postgresql://test:test@127.0.0.1:5432/isolated_ci",
  IAM_SECRETS_FILE: "/tmp/isolated-secrets.json",
  OTP_MODE: "sandbox",
  EMAIL_MODE: "sandbox",
};
const check = (env) => spawnSync(process.execPath, ["--input-type=module", "-e",
  "const {config}=await import('./dist/platform/config.js');console.log(JSON.stringify({production:config.production,secureTransport:config.secureTransport,sandboxTls:config.sandboxTls}))"
], {env, cwd: new URL("..", import.meta.url), encoding: "utf8"});
test("shared TLS Sandbox cannot accidentally activate live delivery or expose the API", () => {
  const valid = check(base);
  assert.equal(valid.status, 0, valid.stderr);
  assert.deepEqual(JSON.parse(valid.stdout), {production:false,secureTransport:true,sandboxTls:true});
  for (const invalid of [
    {NODE_ENV:"production"}, {PUBLIC_ORIGIN:"http://localhost:8080"},
    {DATABASE_URL:""}, {DATABASE_URL:"https://example.test"}, {IAM_SECRETS_FILE:""},
    {OTP_MODE:"test"}, {OTP_MODE:"kavenegar"}, {EMAIL_MODE:"smtp"},
    {IMBRIA_BIND_HOST:"0.0.0.0"}, {IMBRIA_BIND_HOST:"::"}, {IMBRIA_SANDBOX_TLS:"yes"},
    {GOOGLE_CLIENT_ID:"synthetic"}, {SMTP_PASSWORD:"synthetic"},
    {KAVENEGAR_API_KEY:"synthetic"}, {CAPTCHA_MODE:"turnstile"}
  ]) assert.notEqual(check({...base,...invalid}).status,0, JSON.stringify(Object.keys(invalid)));
  const production = {...base, IMBRIA_SANDBOX_TLS:"0", NODE_ENV:"production", OTP_MODE:"disabled", EMAIL_MODE:"disabled"};
  assert.equal(check(production).status,0);
  assert.notEqual(check({...production, OTP_MODE:"sandbox"}).status,0);
  assert.notEqual(check({...production, EMAIL_MODE:"sandbox"}).status,0);
});
