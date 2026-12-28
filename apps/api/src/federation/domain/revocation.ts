import { z } from "zod";
export const DEPROVISION_SCOPE = "enterprise.deprovision";
export const LOGOUT_EVENT =
  "http://schemas.openid.net/event/backchannel-logout";
export const externalSubject = z.string().regex(/^[\x21-\x7e]{1,255}$/);
const eventId = z.string().regex(/^[A-Za-z0-9._~:-]{1,128}$/);
export const deprovisionInput = z
  .object({ subject: externalSubject, eventId })
  .strict();
// Only RFC 7644 PatchOp replacement of the active flag is supported. No
// create/update/reactivation/group/user listing or destructive DELETE.
export const scimPatch = z
  .object({
    schemas: z.tuple([
      z.literal("urn:ietf:params:scim:api:messages:2.0:PatchOp"),
    ]),
    Operations: z.tuple([
      z
        .object({
          op: z.string().refine((v) => v.toLowerCase() === "replace"),
          path: z.literal("active"),
          value: z.literal(false),
        })
        .strict(),
    ]),
  })
  .strict();
export const logoutClaims = z
  .object({
    iss: z.string(),
    aud: z.union([z.string(), z.array(z.string())]),
    sub: externalSubject,
    jti: eventId,
    iat: z.number().int().positive(),
    exp: z.number().int().positive().optional(),
    nbf: z.number().int().positive().optional(),
    events: z.object({ [LOGOUT_EVENT]: z.object({}).strict() }).strict(),
  })
  .strict();
export type VerifiedLogout = z.infer<typeof logoutClaims>;
