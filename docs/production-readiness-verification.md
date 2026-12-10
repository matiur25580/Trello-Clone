# Production Readiness Verification Runbook

**Status:** preparation guide; no production environment has been verified by this document.  
**Applies to:** the Trello Clone API on Render, the React frontend on Vercel, and the MongoDB deployment used by the API.

This runbook turns the remaining checks in [issue #9](https://github.com/matiur25580/Trello-Clone/issues/9) into an evidence-based release gate. Run it only against an explicitly identified staging or production environment with authorization from its owner. Never paste credentials, OTPs, connection strings, access tokens, customer data, or secret values into this document or GitHub issues.

## 1. Release record

Create a private operational record outside the repository for each environment verification:

| Field | Value to record |
|---|---|
| Environment | staging / production |
| Frontend origin | Exact HTTPS origin |
| API origin | Exact HTTPS origin |
| Git commit | Full deployed commit SHA |
| Render service | Service name and dashboard link |
| MongoDB deployment | Cluster identifier, not its URI |
| Verification owner | Authorized operator |
| Verification date | UTC timestamp |
| Result | PASS / FAIL / NOT RUN |
| Evidence location | Access-controlled evidence reference |

A check is **PASS** only when the operator records the observed result and evidence reference. A configured setting alone is not proof that the service behaves correctly.

## 2. Configuration and secret handling

Review the deployed service configuration against `render.yaml` and `backend/.env.example`:

- `NODE_ENV=production`.
- `MONGO_URI`, `JWT_SECRET`, `OTP_SECRET`, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` are configured as secret/environment values in the hosting provider, never committed.
- `JWT_SECRET` and `OTP_SECRET` are independently generated, high-entropy values. Rotation is planned and stored securely.
- `CORS_ORIGIN` contains only the exact deployed frontend origin(s); no wildcard is used with credentialed requests.
- `COOKIE_SAME_SITE`, `COOKIE_SECURE`, and `TRUST_PROXY_HOPS` match the actual topology. Trust only the known proxy hop count; do not guess.
- SMTP host, port, TLS mode, sender identity, and credentials match the provider's documented configuration.
- No production secret appears in build logs, deploy logs, browser bundles, source maps, CI output, or repository history.
- Install backend dependencies from the committed lockfile with `npm ci`; keep dependency auditing in CI and remediate advisories before release rather than bypassing a failed audit.

**Pass evidence:** redacted configuration review showing variable names and safe non-secret metadata only. Never attach secret values.

## 3. SMTP delivery and OTP lifecycle

Use a dedicated test mailbox controlled by the operator. Do not use a real customer's email address.

1. Trigger registration OTP delivery from the deployed frontend.
2. Confirm the message arrives from the expected sender and uses the expected domain.
3. Confirm the OTP is accepted once before expiry.
4. Confirm an incorrect OTP is rejected and bounded verification attempts are enforced.
5. Confirm an expired OTP is rejected.
6. Confirm a consumed OTP cannot be reused.
7. Confirm SMTP authentication or delivery failures produce a safe user-facing response and do not disclose credentials or internal provider details.
8. Review provider delivery logs for the test message and record the message/event identifier without recording the OTP itself.

**Pass evidence:** test mailbox receipt, provider event identifier, UTC timestamps, and observed outcomes. A successful mocked Playwright test is not SMTP delivery evidence.

## 4. MongoDB production permissions, availability, and backups

### Least privilege

- Use a dedicated application database user, not an Atlas/project owner account.
- Grant only the database-level permissions required by this application.
- Confirm the application can connect and perform its expected CRUD/transaction operations.
- Confirm the application user cannot administer the cluster, manage other databases, or change project settings.
- Confirm network access is restricted to the hosting provider's supported egress/network configuration; avoid broad public access where a narrower option is available.
- Verify TLS is enabled for database connections and credentials are rotated through the secret manager.

### Backup and restore

- Confirm automated backups or an approved backup mechanism are enabled for the actual cluster/tier.
- Record backup frequency, retention, encryption, access owner, and recovery point objective.
- Perform a restore rehearsal into a separate, isolated non-production database.
- Verify restored collections and indexes, then run application read/write smoke tests against the restored copy.
- Record measured restore duration and recovery point; do not run destructive restore tests against production.

**Pass evidence:** redacted database-user role review, network/TLS configuration evidence, backup policy, successful isolated restore record, and measured recovery results.

## 5. HTTPS, cookies, CORS, and browser security

From a clean browser session on the deployed frontend:

- Confirm frontend and API use HTTPS with valid, unexpired certificates and no mixed-content requests.
- Confirm the API origin is the one configured in the frontend and the frontend origin is explicitly allowlisted by the API.
- Confirm session cookies are HttpOnly, Secure in production, and use the intended SameSite policy.
- Confirm credentialed requests work only from allowed origins.
- Confirm a disallowed origin cannot read credentialed API responses.
- Confirm state-changing requests without a valid CSRF cookie/header pair are rejected.
- Confirm login establishes a session, logout revokes it, and a previously issued session cannot be reused after logout.
- Confirm browser developer tools show no access token or OTP stored in localStorage/sessionStorage and no secret values in client bundles.

The current Render configuration sets `COOKIE_SAME_SITE=none` and `COOKIE_SECURE=true`. This supports cross-site cookie deployment only when the browser accepts third-party cookies. Prefer a same-site custom domain for the frontend and API where feasible, and verify behavior in the browsers the product supports.

**Pass evidence:** certificate inspection, redacted response-header observations, allowed/disallowed-origin tests, CSRF rejection, and session-revocation results.

## 6. Health checks, monitoring, and alerting

- Confirm the Render health check targets `/health` and returns healthy only when the API and required MongoDB connectivity are available.
- Verify an unavailable database is surfaced as unhealthy rather than reported as ready.
- Confirm hosting logs are accessible to authorized operators and have an appropriate retention policy.
- Confirm alerts exist for repeated process restarts, failed health checks, elevated 5xx responses, database connection failures, and resource exhaustion.
- Confirm alert delivery reaches an actively monitored operator channel.
- Confirm logs do not include passwords, OTPs, JWTs, cookie values, database URIs, or SMTP credentials.
- Exercise an alert using a safe staging test where possible; record who received it and when.

**Pass evidence:** health-check observations, alert rule references, a test notification record, and redacted log review.

## 7. Deployment and rollback verification

- Confirm the Render service uses the intended repository, `main` branch, `backend` root directory, `npm ci` build command, and `npm start` start command.
- Confirm the deployed commit SHA matches the approved release commit.
- Confirm the Vercel frontend points to the intended API origin and the API CORS allowlist points back to the exact frontend origin.
- Confirm deploy logs contain no failed migrations, startup errors, missing variables, or secret leakage.
- Run post-deploy smoke tests: health check, login, session lookup, board read/write, membership authorization, CSRF rejection, logout, and a second-user isolation check using synthetic accounts/data.
- Confirm the previous known-good deployment can be restored using the provider's supported rollback procedure.
- If a rollback is needed, verify the rolled-back service's health and authentication behavior before reopening access.

Do not change production configuration or initiate a deployment solely as part of this checklist. Use the deployment owner's approved change process.

## 8. Final sign-off

Record each item separately. Use **NOT RUN** rather than assuming success when access, evidence, or an environment is unavailable.

| Control | Result | Evidence reference | Owner / UTC date |
|---|---|---|---|
| Production configuration and secret review | NOT RUN | — | — |
| SMTP delivery and OTP lifecycle | NOT RUN | — | — |
| MongoDB least-privilege permissions | NOT RUN | — | — |
| Backup and isolated restore rehearsal | NOT RUN | — | — |
| HTTPS, cookies, CORS, and CSRF | NOT RUN | — | — |
| Health checks, monitoring, and alert delivery | NOT RUN | — | — |
| Deployment SHA and rollback rehearsal | NOT RUN | — | — |
| Post-deploy authorization and isolation smoke tests | NOT RUN | — | — |

**Release decision:** do not use real sensitive information until every applicable control has passed, evidence has been reviewed by the environment owner, and unresolved failures have an approved remediation plan.

## 9. Completion boundary

This repository can provide code, configuration templates, automated tests, and this repeatable verification procedure. It cannot prove live SMTP delivery, production database permissions, backup restoration, deployed TLS behavior, monitoring delivery, or deployment rollback without access to the actual target environment. Keep issue #9 open until an authorized operator completes and records those checks.
