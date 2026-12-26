import {
  Injectable,
  Controller,
  Get,
  Req,
  Res,
  NotFoundException,
} from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";
import { Database } from "../platform/db.js";
const token = process.env.IMBRIA_METRICS_TOKEN;
if (token && token.length < 32)
  throw new Error("IMBRIA_METRICS_TOKEN must be at least 32 characters");
type Group = "oidc" | "interaction" | "api" | "static" | "health" | "other";
type Bucket = { count: number; duration: number };
@Injectable()
export class OperationsMetrics {
  private buckets = new Map<string, Bucket>();
  middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      const start = performance.now();
      // Fixed categories, never record request paths, IDs, query strings, IP or credentials.
      const path = req.path;
      const group: Group = path.startsWith("/oidc/")
        ? "oidc"
        : path.startsWith("/interaction/")
          ? "interaction"
          : path.startsWith("/api/")
            ? "api"
            : path.startsWith("/assets/")
              ? "static"
              : path.startsWith("/health/")
                ? "health"
                : "other";
      res.once("finish", () => {
        const status = Math.floor(res.statusCode / 100);
        const key = group + ":" + status + "xx";
        const b = this.buckets.get(key) ?? { count: 0, duration: 0 };
        b.count++;
        b.duration += (performance.now() - start) / 1000;
        this.buckets.set(key, b);
      });
      next();
    };
  }
  async snapshot(db: Database) {
    const lines = [
      "# TYPE imbria_http_requests_total counter",
      "# TYPE imbria_http_request_duration_seconds_sum counter",
    ];
    for (const [key, b] of this.buckets) {
      const [group, status] = key.split(":");
      const labels = '{group="' + group + '",status="' + status + '"}';
      lines.push(
        "imbria_http_requests_total" + labels + " " + b.count,
        "imbria_http_request_duration_seconds_sum" +
          labels +
          " " +
          b.duration.toFixed(5),
      );
    }
    const [queues] = await db.query(
      "SELECT (SELECT count(*)::int FROM audit_outbox WHERE processed_at IS NULL) AS audit,(SELECT count(*)::int FROM otp_delivery WHERE state='pending') AS sms,(SELECT count(*)::int FROM account_notices WHERE state='pending') AS email",
    );
    lines.push("# TYPE imbria_queue_pending gauge");
    for (const name of ["audit", "sms", "email"])
      lines.push(
        'imbria_queue_pending{queue="' + name + '"} ' + Number(queues[name]),
      );
    return lines.join("\n") + "\n";
  }
}
@Controller()
export class MetricsController {
  constructor(
    private metrics: OperationsMetrics,
    private db: Database,
  ) {}
  @Get("metrics")
  async metricsEndpoint(@Req() req: Request, @Res() res: Response) {
    const actual = req.get("authorization") ?? "";
    const expected = token ? "Bearer " + token : "";
    const a = Buffer.from(actual),
      b = Buffer.from(expected);
    if (!token || a.length !== b.length || !timingSafeEqual(a, b))
      throw new NotFoundException();
    res
      .setHeader("Cache-Control", "no-store")
      .type("text/plain")
      .send(await this.metrics.snapshot(this.db));
  }
}
