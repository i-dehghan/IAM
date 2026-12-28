/** A contract uses an ordered half-open interval [start, end).
 * PostgreSQL remains the authority for concurrency/overlap and current time. */
export function validContractPeriod(startsAt: string, endsAt: string): boolean {
  const start = Date.parse(startsAt), end = Date.parse(endsAt);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}
