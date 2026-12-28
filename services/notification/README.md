# Notification Dispatch Service

Independent NestJS application and PostgreSQL-owned delivery ledger. It receives
only the OTP delivery command from the already-claimed IAM outbox worker;
neither a user's access token nor Identity's database credentials are required.
Identity remains responsible for OTP challenge consumption, expiration and
invalidate-on-definitive-failure behavior. The ledger contains UUID, keyed
command fingerprint, delivery status and timestamps, never phone or plaintext
OTP. Replays are idempotent and ambiguous sends never replay automatically.

## Build and run

```sh
npm ci
npm run build
npm test
npm start
```

Required environment:
- `IMBRIA_NOTIFICATION_DATABASE_URL`: dedicated PostgreSQL database and login.
- `IMBRIA_NOTIFICATION_INSTANCE_ID`: stable deployment UUID; DB binds to this
  UUID; a different UUID or a database containing IAM identity tables fails startup.
- `IMBRIA_NOTIFICATION_SERVICE_TOKEN`: >=43-character random base64url token,
  known only to the trusted IAM relay worker.
- `IMBRIA_NOTIFICATION_FINGERPRINT_KEY`: independent 32-byte random hex key.
  Preserve it for the ledger lifetime.
- `IMBRIA_NOTIFICATION_MODE`: `synthetic` for explicitly isolated test only,
  otherwise `kavenegar` with `KAVENEGAR_API_KEY` and `KAVENEGAR_TEMPLATE`.
  Synthetic mode is forbidden when NODE_ENV=production and refuses provider
  credentials. The normal Dev/Sandbox OTP flow uses the encrypted IAM inbox,
  not a remote sender.
- `PORT`: defaults to 8092. `IMBRIA_NOTIFICATION_BIND_HOST` defaults to loopback;
  non-loopback or production requires both `IMBRIA_NOTIFICATION_TLS_CERT_FILE`
  and `IMBRIA_NOTIFICATION_TLS_KEY_FILE`. The independent process can serve
  HTTPS directly; use trusted certificate validation, read-only key mounts,
  network ACLs, and never publish internal endpoints publicly.

For an IAM deployment using remote transport, set `OTP_MODE=kavenegar`,
`IMBRIA_SMS_DISPATCH_URL=https://<private-notification-host>/internal/v1/sms/dispatch`
and `IMBRIA_SMS_DISPATCH_TOKEN` on IAM; do not configure Kavenegar credentials
on IAM. Run the existing independent IAM SMS worker (`npm run worker`).
Transport mode is part of the command and response; a synthetic receiver cannot
report live delivery success. `IMBRIA_SMS_DISPATCH_TEST=1` requires explicit
native-test flag, loopback and non-production; not a normal deployment option.

HTTP API POST `/internal/v1/sms/dispatch` with Bearer service token:
`{version:1,deliveryMode:"kavenegar",deliveryId,recipient,code,expiresAt}`
where deliveryId is UUID, recipient normalized Iranian mobile, code 6 digits,
expiry an ISO UTC instant bounded to five minutes. Response:
`{version:1,deliveryMode,deliveryId,outcome:"sent"|"failed"|"unknown"}`.
Unauthorized is 404; conflicting duplicate 409; invalid shape/mode 400;
transport error or untrusted response is unknown. All responses are no-store.
No automatic retry after uncertain provider acknowledgement. Monitor/retain
ledger and IAM outbox state; establish approved retention and provider
reconciliation before launch. The standalone service's real-provider adapter
has not been live-tested. No SMS is sent in acceptance tests.
