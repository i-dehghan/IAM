import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { Principal } from "../directory/management.js";
import { audit } from "../identity/service.js";
import { decryptCode } from "../notification/service.js";
import { Database } from "../platform/db.js";
import { INBOX_CLIENT, inboxEnabled } from "./policy.js";

@Injectable()
export class SandboxInboxService {
  constructor(private db: Database) {}

  private authorize(p: Principal) {
    if (!inboxEnabled()) throw new NotFoundException();
    // TokenGuard revalidates the live platform-admin status and client before
    // forwarding the principal. Never accept ordinary application/console tokens.
    if (p.client !== INBOX_CLIENT || !p.scopes.includes("openid"))
      throw new ForbiddenException();
  }

  async list(p: Principal) {
    this.authorize(p);
    return this.db.query(
      `SELECT m.id,m.recipient,m.created_at,m.expires_at FROM sandbox_messages m
       JOIN otp_challenges c ON c.interaction_id=m.interaction_id
       WHERE m.expires_at>now() AND c.expires_at>now() AND NOT c.used
       ORDER BY m.created_at DESC LIMIT 50`,
    );
  }

  async reveal(p: Principal, id: string) {
    this.authorize(p);
    return this.db.tx(async (q) => {
      const [m] = await q.query(
        `SELECT m.interaction_id,m.ciphertext,m.expires_at FROM sandbox_messages m
         JOIN otp_challenges c ON c.interaction_id=m.interaction_id
         WHERE m.id=$1 AND m.expires_at>now() AND c.expires_at>now() AND NOT c.used`,
        [id],
      );
      if (!m) throw new NotFoundException();
      const code = decryptCode(m.interaction_id, m.ciphertext);
      // Record the operator and opaque message ID only, never code or recipient.
      await audit(q, "sandbox.sms.revealed", p.id, null, id);
      return { code, expires_at: m.expires_at };
    });
  }
}
