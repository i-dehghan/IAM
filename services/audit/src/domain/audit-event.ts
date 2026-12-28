import { z } from "zod";

// Contract v1 is deliberately metadata-only. In particular, audit subjects,
// usernames, phone numbers, emails, free text, credentials, OTPs, claims and
// request bodies never cross this boundary.
export const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const canonicalInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine((value) => {
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && date.toISOString() === value;
  });
export const serviceEvent = z
  .object({
    schemaVersion: z.literal(1),
    eventId: uuid,
    sourceIssuer: z.string().max(512),
    sourceInstanceId: uuid.nullable(),
    destinationId: uuid,
    organizationId: uuid.nullable(),
    actorId: uuid.nullable(),
    action: z.string().regex(/^[a-z][a-z0-9_]{0,40}\.[a-z][a-z0-9_]{0,40}$/),
    occurredAt: canonicalInstant,
  })
  .strict();
export type AuditEvent = z.infer<typeof serviceEvent>;

export class DuplicateEventConflict extends Error {}

export interface AuditRepository {
  record(event: AuditEvent): Promise<"inserted" | "duplicate">;
  list(
    organizationId: string,
    limit: number,
    before?: { occurredAt: string; eventId: string },
  ): Promise<AuditEvent[]>;
  ready(): Promise<void>;
}
