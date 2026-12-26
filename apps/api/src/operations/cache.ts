import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { createClient } from "redis";
import { createHash } from "node:crypto";
import { config } from "../platform/config.js";

const url = process.env.IMBRIA_REDIS_URL;
if (url && !["redis:", "rediss:"].includes(new URL(url).protocol))
  throw new Error("Invalid Redis URL");

type RedisClient = ReturnType<typeof createClient>;
export const publicCatalogCacheKey =
  "imbria:public-plan-catalog:v1:" +
  createHash("sha256").update(config.origin).digest("hex").slice(0, 20);
const deadline = <T>(promise: Promise<T>, ms = 500) =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Cache deadline")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });

/** Optional, bounded, deliberately non-authoritative cache for the public plan
 * catalog only. No token, permission, session, usage, or authentication reads. */
@Injectable()
export class PublicCatalogCache implements OnModuleDestroy {
  private client?: RedisClient;
  private connecting?: Promise<RedisClient | undefined>;
  private retryAfter = 0;
  private async connection(): Promise<RedisClient | undefined> {
    if (!url || Date.now() < this.retryAfter) return;
    if (this.client?.isReady) return this.client;
    if (this.connecting) return this.connecting;
    const client = createClient({
      url,
      disableOfflineQueue: true,
      socket: { connectTimeout: 500, reconnectStrategy: false },
    });
    client.on("error", () => {}); // never log connection URLs or secrets
    this.client = client;
    this.connecting = (async () => {
      try {
        await deadline(client.connect(), 750);
        return client;
      } catch {
        this.disable(client);
        return undefined;
      } finally {
        this.connecting = undefined;
      }
    })();
    return this.connecting;
  }
  private disable(client?: RedisClient) {
    this.retryAfter = Date.now() + 30_000;
    try {
      if (client?.isOpen) client.destroy();
    } catch {}
    if (this.client === client) this.client = undefined;
  }
  async get(): Promise<unknown> {
    const client = await this.connection();
    if (!client) return;
    try {
      const value = await deadline(client.get(publicCatalogCacheKey));
      return value && value.length <= 256_000 ? JSON.parse(value) : undefined;
    } catch {
      this.disable(client);
      return;
    }
  }
  async put(value: unknown) {
    const client = await this.connection();
    if (!client) return;
    try {
      const data = JSON.stringify(value);
      if (data.length <= 256_000)
        await deadline(client.set(publicCatalogCacheKey, data, { EX: 30 }));
    } catch {
      this.disable(client);
    }
  }
  async invalidate() {
    const client = await this.connection();
    if (!client) return;
    try {
      await deadline(client.del(publicCatalogCacheKey));
    } catch {
      this.disable(client);
    }
  }
  onModuleDestroy() {
    this.disable(this.client);
  }
}
