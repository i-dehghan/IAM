import type { AuditEvent, AuditRepository } from "../domain/audit-event.js";

export class AuditApplication {
  constructor(private readonly repository: AuditRepository) {}
  ingest(event: AuditEvent) {
    return this.repository.record(event);
  }
  async history(
    organizationId: string,
    limit: number,
    before?: { occurredAt: string; eventId: string },
  ) {
    // Fetch one extra to return a stable, opaque cursor. Scope is supplied by
    // the trusted report operator, not inferred from unverified user claims.
    const rows = await this.repository.list(organizationId, limit + 1, before);
    const events = rows.slice(0, limit);
    const last = events.at(-1);
    return {
      events,
      nextCursor:
        rows.length > limit && last
          ? Buffer.from(
              JSON.stringify({
                occurredAt: last.occurredAt,
                eventId: last.eventId,
              }),
            ).toString("base64url")
          : null,
    };
  }
  ready() {
    return this.repository.ready();
  }
}
