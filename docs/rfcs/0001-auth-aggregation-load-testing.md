# RFC 0001: Authenticated Ingest, Unique DAU, and Load Testing

## What

Make the core PulseOps ingest path credible end to end:

- Restore API-key authentication instead of accepting every request as the demo tenant.
- Bind accepted events to the authenticated organization and project.
- Count daily active users as unique users per day, not total events with a user_id.
- Add a real k6 load test for single-event and batch ingest.
- Update tests and documentation so the repo evidence matches the implementation.

## Why

PulseOps is meant to demonstrate event ingestion, tenant-aware metrics, aggregation, and dashboard load. The current repo has the right shape, but important pieces are incomplete: auth is bypassed, demo API-key hashes are placeholders, DAU can overcount repeat events from the same user, and `pnpm test:load` points at a missing script.

## Alternatives Rejected

- Keep demo-only auth bypass: rejected because it makes multi-tenant behavior impossible to verify.
- Count DAU from raw events only at query time: rejected because it avoids the aggregation path PulseOps is meant to demonstrate.
- Add a full key-prefix lookup migration: rejected for now because the current schema only stores bcrypt hashes, and a safe active-key scan is enough for a project-scale demo.

## Test Cases

- Missing API key returns 401.
- Invalid API key returns 403.
- Valid API key sets org/project context and caches by a non-secret fingerprint.
- Project-scoped keys reject events for a different project.
- Repeated events from the same user on the same day increment event counts but not DAU.
- `pnpm test:load` has a concrete k6 script to exercise concurrent users and batch ingest.
