import { randomUUID, randomBytes } from "node:crypto";
import { config, provisionSecrets } from "./platform/config.js";
import { Database } from "./platform/db.js";
import { hashPassword } from "./identity/service.js";
provisionSecrets();
const db = new Database();
try {
  await db.migrate();
  const [admin] = await db.query(
    "SELECT id FROM identities WHERE platform_admin=true LIMIT 1",
  );
  if (!admin) {
    if (config.sandboxTls && (!process.env.IAM_BOOTSTRAP_EMAIL || !process.env.IAM_BOOTSTRAP_PASSWORD))
      throw new Error("TLS Sandbox requires explicit private bootstrap credentials");
    const email = process.env.IAM_BOOTSTRAP_EMAIL ?? "admin@example.test";
    const password =
      process.env.IAM_BOOTSTRAP_PASSWORD ??
      randomBytes(18).toString("base64url");
    if (password.length < 16)
      throw new Error("Bootstrap password must have at least 16 characters");
    await db.query(
      "INSERT INTO identities(id,email,name,password_hash,platform_admin,username) VALUES($1,$2,$3,$4,true,'admin')",
      [
        randomUUID(),
        email,
        "Platform administrator",
        await hashPassword(password),
      ],
    );
    console.log("Local administrator created: " + email);
    if (!process.env.IAM_BOOTSTRAP_PASSWORD)
      console.log("Save this password securely (shown once): " + password);
  } else console.log("Existing administrator preserved.");
  console.log("IAM database ready. Start at " + config.origin + "/console");
} finally {
  await db.onModuleDestroy();
}
