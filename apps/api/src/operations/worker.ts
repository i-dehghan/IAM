import { Database } from "../platform/db.js";
import { config } from "../platform/config.js";
import { AuditWorker } from "./audit-worker.js";
if (!config.databaseUrl)
  throw new Error("Independent audit worker requires PostgreSQL");
const db = new Database();
await db.migrate();
const worker = new AuditWorker(db);
let running = true;
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => {
    running = false;
  });
try {
  while (running) {
    try {
      if (!(await worker.processBatch()))
        await new Promise((resolve) => setTimeout(resolve, 750));
    } catch {
      console.error("Audit projection unavailable; pending events retained");
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
} finally {
  await db.onModuleDestroy();
}
