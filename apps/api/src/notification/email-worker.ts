import { Database } from "../platform/db.js";
import { config } from "../platform/config.js";
import { AccountEmailWorker, SmtpAccountTransport } from "./email.js";
if (config.emailMode !== "smtp" || !config.databaseUrl)
  throw new Error(
    "Email worker requires secure SMTP configuration and dedicated PostgreSQL",
  );
const db = new Database();
await db.migrate();
const worker = new AccountEmailWorker(db, new SmtpAccountTransport());
let running = true;
process.once("SIGINT", () => {
  running = false;
});
process.once("SIGTERM", () => {
  running = false;
});
try {
  while (running) {
    try {
      if (!(await worker.processOne()))
        await new Promise((r) => setTimeout(r, 1000));
    } catch {
      console.error(
        "Email worker unavailable; unacknowledged sends will not be replayed",
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
} finally {
  await db.onModuleDestroy();
}
