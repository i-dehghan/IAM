import type { TransportOptions } from "./features.js";
export { ImbriaError } from "./transport.js";
export interface InteractionDetails {
  uid: string;
  apiVersion: "1";
  branding: null | { name: string; color: string | null };
  captcha: { required: boolean; siteKey?: string; provider?: "turnstile" };
  mfaRequired: boolean;
  clientId: string;
  prompt: string;
  client: string;
  scopes: string[];
  otpEnabled: boolean;
  googleEnabled: boolean;
  enterpriseOnly: boolean;
  enterprise: null | { label: string };
}
export type LoginResult =
  | { redirect: string; mfaRequired?: never }
  | { mfaRequired: true; redirect?: never };
export interface InteractionClient {
  details(signal?: AbortSignal): Promise<InteractionDetails>;
  password(
    input: { identifier: string; password: string; captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<LoginResult>;
  requestOtp(
    input: { mobile: string; captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<{ accepted: true }>;
  verifyOtp(code: string, signal?: AbortSignal): Promise<LoginResult>;
  verifyMfa(code: string, signal?: AbortSignal): Promise<{ redirect: string }>;
  consent(accept: boolean, signal?: AbortSignal): Promise<{ redirect: string }>;
  google(
    input?: { captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<{ redirect: string }>;
  enterprise(
    input?: { captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<{ redirect: string }>;
  cancel(signal?: AbortSignal): Promise<{ redirect: string }>;
}
export function createInteractionClient(
  options: TransportOptions & { uid: string },
): InteractionClient;

export interface PublicAccountClient {
  acceptInvitation(
    input: {
      token: string;
      name: string;
      password: string;
      captchaToken?: string;
    },
    signal?: AbortSignal,
  ): Promise<{ ok: true }>;
  requestPasswordReset(
    input: { email: string; captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<{ accepted: true }>;
  completePasswordReset(
    input: { token: string; password: string },
    signal?: AbortSignal,
  ): Promise<{ ok: true }>;
  requestSignup(
    input: { slug: string; name: string; email: string; captchaToken?: string },
    signal?: AbortSignal,
  ): Promise<{ accepted: true }>;
  acceptSignup(
    input: { token: string; name: string; password: string },
    signal?: AbortSignal,
  ): Promise<{ ok: true; organizationId: string }>;
}
export function createPublicAccountClient(
  options: TransportOptions,
): PublicAccountClient;
