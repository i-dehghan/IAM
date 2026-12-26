# IAM engineering rules

Read PROJECT_STATE.md and ADRs before changes. Verify Git state and existing code.
Use NestJS modules and React TypeScript; favor standards over custom protocols.
Never commit secrets or real user data. Preserve tenant boundaries and
server-side deny-by-default authorization. No production deployment, paid
traffic, destructive database action, or history rewriting without explicit
owner approval. Add automated tests, run builds and actual acceptance checks,
record evidence and remaining limits in PROJECT_STATE.md and CHANGELOG.md.
