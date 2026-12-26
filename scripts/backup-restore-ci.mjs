/** Isolated CI drill. Never run against production or an arbitrary database. */
import { Client } from "pg";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
const source = new URL(process.env.DATABASE_URL ?? "postgresql://invalid");
const dbName = source.pathname.slice(1);
if (
  process.env.IAM_TEST_EXTERNAL_POSTGRES !== "1" ||
  !["localhost", "127.0.0.1"].includes(source.hostname) ||
  !/^\w+_ci$/.test(dbName)
)
  throw new Error("Backup drill requires a disposable loopback *_ci database");
const restoreName = "imbria_restore_" + randomBytes(6).toString("hex") + "_ci";
const target = new URL(source);
target.pathname = "/" + restoreName;
const dir = mkdtempSync(join(tmpdir(), "imbria-restore-"));
const dump = join(dir, "database.dump");
const admin = new Client({ connectionString: source.href });
let created = false;
const env = {
  ...process.env,
  PGHOST: source.hostname,
  PGPORT: source.port || "5432",
  PGUSER: decodeURIComponent(source.username),
  PGPASSWORD: decodeURIComponent(source.password),
};
function run(command, args) {
  const useDocker = process.env.IMBRIA_BACKUP_DOCKER === "1";
  const binary = useDocker ? "docker" : command;
  const parameters = useDocker
    ? [
        "run",
        "--rm",
        "--network",
        "host",
        "--user",
        process.getuid() + ":" + process.getgid(),
        "-e",
        "PGHOST",
        "-e",
        "PGPORT",
        "-e",
        "PGUSER",
        "-e",
        "PGPASSWORD",
        "--mount",
        "type=bind,src=" + dir + ",dst=" + dir,
        "postgres:17",
        command,
        ...args,
      ]
    : args;
  const r = spawnSync(binary, parameters, {
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (r.status !== 0)
    throw new Error(
      command +
        " failed in isolated backup drill: " +
        (r.error?.code ?? r.status),
    );
}
async function fingerprint(uri) {
  const c = new Client({ connectionString: uri.href });
  await c.connect();
  try {
    const { rows } = await c.query(
      "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
    );
    const result = {};
    for (const { tablename } of rows) {
      assert.match(tablename, /^[a-z_][a-z0-9_]*$/);
      const {
        rows: [row],
      } = await c.query(
        "SELECT count(*)::text AS count,md5(coalesce(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text)),'')) AS digest FROM public.\"" +
          tablename +
          '" t',
      );
      result[tablename] = row;
    }
    return result;
  } finally {
    await c.end();
  }
}
try {
  await admin.connect();
  run("pg_dump", [
    "--format=custom",
    "--no-owner",
    "--no-acl",
    "--dbname",
    dbName,
    "--file",
    dump,
  ]);
  await admin.query('CREATE DATABASE "' + restoreName + '"');
  created = true;
  run("pg_restore", [
    "--exit-on-error",
    "--no-owner",
    "--no-acl",
    "--dbname",
    restoreName,
    dump,
  ]);
  const before = await fingerprint(source),
    after = await fingerprint(target);
  assert.ok(Object.keys(before).length >= 20);
  assert.deepEqual(after, before);
  console.log(
    "Isolated backup/restore verified:",
    Object.keys(before).length,
    "tables; exact row counts and data digests.",
  );
} finally {
  if (created) await admin.query('DROP DATABASE "' + restoreName + '"');
  await admin.end();
  rmSync(dir, { recursive: true, force: true });
}
