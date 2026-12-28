import { Database } from "../platform/db.js";
import { config, remoteSms } from "../platform/config.js";
import { RemoteSmsTransport } from "./remote-transport.js";
import { DeliveryWorker, KavenegarTransport } from "./service.js";
if (config.otpMode !== "kavenegar" || !config.databaseUrl)
  throw new Error(
    "The independent SMS worker requires Kavenegar mode and dedicated PostgreSQL",
  );
if (!remoteSms && (!process.env.KAVENEGAR_API_KEY || !process.env.KAVENEGAR_TEMPLATE))
  throw new Error("SMS provider configuration missing");
const db = new Database();
await db.migrate();
const worker = new DeliveryWorker(db, remoteSms ? new RemoteSmsTransport(remoteSms) : new KavenegarTransport());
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
      const hadWork = await worker.processOne();
      if (!hadWork) await new Promise((r) => setTimeout(r, 1000));
    } catch {
      console.error(
        "Delivery worker unavailable; waiting without resending uncertain messages",
      );
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
} finally {
  await db.onModuleDestroy();
}
