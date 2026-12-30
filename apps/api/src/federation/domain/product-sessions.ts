import { z } from "zod";
export const SESSION_CONSUME_SCOPE = "enterprise.sessions.consume";
export const sessionPull = z
  .object({
    limit: z
      .string()
      .regex(/^[1-9][0-9]{0,2}$/)
      .transform(Number)
      .pipe(z.number().max(100))
      .optional()
      .transform((x) => x ?? 50),
  })
  .strict();
export const sessionAck = z
  .object({
    ids: z
      .array(z.uuid().transform((x) => x.toLowerCase()))
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length),
  })
  .strict();
export const bindBody = z.object({}).strict();
export interface ProductSessionBinding {
  bindingId: string;
  expiresAt: number;
}
export interface ProductSessionRevocation {
  bindingId: string;
  type: "session.revoked";
  revokedAt: string;
}
