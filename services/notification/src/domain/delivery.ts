export type Outcome = "sent" | "failed" | "unknown";
export type SmsCommand = {
  version: 1;
  deliveryId: string;
  recipient: string;
  code: string;
  expiresAt: string;
};
export type Claim = "claimed" | "conflict" | Outcome;
export function isExpired(command: SmsCommand, now: number): boolean {
  const expiry = Date.parse(command.expiresAt);
  return !Number.isFinite(expiry) || expiry <= now || expiry > now + 5 * 60_000;
}
