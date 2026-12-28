import { Client } from "pg";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";

// The TLS test generates independent encryption/signing keys. Its database
// must also be independent: never decrypt a previous suite's sandbox inbox
// with new keys, and never delete another suite's messages to make it pass.
const source = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
if (
  process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1" ||
  !["localhost", "127.0.0.1"].includes(source.hostname) ||
  !/^\w+_ci$/.test(source.pathname.slice(1))
) throw new Error("TLS acceptance requires a disposable loopback *_ci database");
const name = "imbria_tls_" + randomBytes(8).toString("hex") + "_ci";
const target = new URL(source);
target.pathname = "/" + name;
const admin = new Client({connectionString:source.href});
let created = false;
try {
  await admin.connect();
  await admin.query('CREATE DATABASE "' + name + '"');
  created = true;
  const result = spawnSync(process.execPath, ["scripts/replica-acceptance.mjs"], {
    env: {...process.env, DATABASE_URL:target.href},
    stdio:"inherit",
  });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
} finally {
  if (created) await admin.query('DROP DATABASE "' + name + '"');
  await admin.end();
}
