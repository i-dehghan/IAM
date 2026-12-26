import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success)
    throw new BadRequestException(
      r.error.issues.map((x) => x.path.join(".") + ": " + x.message),
    );
  return r.data;
}
export const uuid = z.uuid();
export const slug = z.string().regex(/^[a-z][a-z0-9-]{2,62}$/);
export const name = z.string().trim().min(2).max(120);
export const email = z
  .email()
  .max(254)
  .transform((v) => v.toLowerCase());
export const password = z.string().min(12).max(256);
export const redirect = z
  .url()
  .max(500)
  .refine((v) => {
    const u = new URL(v);
    return (
      !u.hash &&
      !u.username &&
      !u.password &&
      !v.includes("*") &&
      (u.protocol === "https:" ||
        (u.protocol === "http:" &&
          ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
    );
  }, "HTTPS or exact loopback URI required");
