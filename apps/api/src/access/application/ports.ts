import type { AccessSnapshot } from "../domain/policy.js";

/** Implementations must resolve one current authoritative snapshot, with
 * tenant/app taken from the verified principal, never from request parameters. */
export abstract class AccessSnapshotPort {
  abstract load(subject: string, application: string): Promise<AccessSnapshot | null>;
}
