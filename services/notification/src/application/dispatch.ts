import type { Claim, Outcome, SmsCommand } from "../domain/delivery.js";
import { isExpired } from "../domain/delivery.js";

export interface DispatchLedger {
  claim(id: string, fingerprint: string): Promise<Claim>;
  finish(id: string, result: Outcome): Promise<void>;
}
export interface SmsProvider {
  deliver(recipient: string, code: string): Promise<Outcome>;
}
export interface CommandFingerprint {
  digest(command: SmsCommand): string;
}
export class DispatchSms {
  constructor(
    private readonly ledger: DispatchLedger,
    private readonly provider: SmsProvider,
    private readonly fingerprint: CommandFingerprint,
    private readonly now: () => number = Date.now,
  ) {}
  async execute(command: SmsCommand): Promise<Outcome | "conflict"> {
    if (isExpired(command, this.now())) return "failed";
    const claim = await this.ledger.claim(command.deliveryId, this.fingerprint.digest(command));
    if (claim !== "claimed") return claim;
    // Once an attempt is recorded, never retry if acknowledgement is lost;
    // a service restart may leave 'sending', represented as unknown.
    let outcome: Outcome;
    if (isExpired(command, this.now())) outcome = "failed";
    else {
      try { outcome = await this.provider.deliver(command.recipient, command.code); }
      catch { outcome = "unknown"; }
    }
    await this.ledger.finish(command.deliveryId, outcome);
    return outcome;
  }
}
