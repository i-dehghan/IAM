import {
  BadRequestException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  createLocalJWKSet,
  jwtVerify,
  decodeProtectedHeader,
  decodeJwt,
  type JSONWebKeySet,
} from "jose";
import type { EnterpriseDefinition } from "../enterprise-config.js";
import { logoutClaims, type VerifiedLogout } from "../domain/revocation.js";
const error = () => new BadRequestException("Invalid enterprise logout token");
export async function verifyEnterpriseLogout(
  p: EnterpriseDefinition,
  token: string,
): Promise<VerifiedLogout> {
  try {
    if (
      token.length > 8192 ||
      !/^[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+\.[-A-Za-z0-9_]+$/.test(token)
    )
      throw error();
    const header = decodeProtectedHeader(token);
    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      !header.kid ||
      header.kid.length > 128 ||
      (header.typ !== undefined &&
        !["logout+jwt", "JWT"].includes(header.typ)) ||
      Object.keys(header).some((k) => !["alg", "kid", "typ"].includes(k))
    )
      throw error();
    // Pre-validate shape and routing from untrusted claims only to reject bad
    // input before any network request; never authorize until signature and
    // every claim are validated again by jose.
    const peek = logoutClaims.safeParse(decodeJwt(token));
    if (
      !peek.success ||
      peek.data.iss !== p.issuer ||
      !(
        peek.data.aud === p.clientId ||
        (Array.isArray(peek.data.aud) &&
          peek.data.aud.length === 1 &&
          peek.data.aud[0] === p.clientId)
      )
    )
      throw error();
    // Only the exact operator-vetted JWKS URL. No token-supplied key URL,
    // no redirects, no secret-bearing HTTP and bounded response bytes.
    let jwks: JSONWebKeySet;
    try {
      const response = await fetch(p.jwksUri, {
        redirect: "error",
        signal: AbortSignal.timeout(8000),
        headers: { accept: "application/json" },
      });
      if (
        !response.ok ||
        response.redirected ||
        response.url !== p.jwksUri ||
        !response.body
      )
        throw error();
      let size = 0;
      const chunks: Uint8Array[] = [];
      const reader = response.body.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 65536) {
            await reader.cancel();
            throw error();
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      jwks = JSON.parse(
        Buffer.concat(chunks).toString("utf8"),
      ) as JSONWebKeySet;
      if (
        !Array.isArray(jwks.keys) ||
        !jwks.keys.length ||
        jwks.keys.length > 30
      )
        throw error();
    } catch {
      throw new ServiceUnavailableException(
        "Enterprise logout verification keys unavailable",
      );
    }
    const { payload } = await jwtVerify(token, createLocalJWKSet(jwks), {
      issuer: p.issuer,
      audience: p.clientId,
      algorithms: ["RS256"],
      requiredClaims: ["iss", "aud", "sub", "iat", "jti", "events"],
      maxTokenAge: 120,
      clockTolerance: 5,
    });
    const parsed = logoutClaims.safeParse(payload);
    if (!parsed.success) throw error();
    const x = parsed.data;
    // Do not widen an upstream sid-scoped event into an account-wide logout.
    // The strictly validated subject-only subset rejects sid, nonce and other
    // unrecognized claims. Audience is exactly the registered upstream RP.
    if (
      !(
        x.aud === p.clientId ||
        (Array.isArray(x.aud) && x.aud.length === 1 && x.aud[0] === p.clientId)
      ) ||
      (x.exp !== undefined && (x.exp <= x.iat || x.exp - x.iat > 300))
    )
      throw error();
    return x;
  } catch (e) {
    if (e instanceof ServiceUnavailableException) throw e;
    throw error();
  }
}
