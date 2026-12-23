# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

ProbePilot is pre-1.0. Security fixes go to the latest release.

## Report a vulnerability

Please report security problems **privately**. Do not open a public issue, discussion or pull request for a vulnerability.

1. Open the repository's **Security** tab on GitHub.
2. Choose **Report a vulnerability** (private vulnerability reporting).
3. Describe the problem, affected version or commit, impact, and the smallest reproduction you can share.

If private reporting is not enabled for the repository yet, contact a maintainer privately through GitHub and ask them to enable it. Do not include real tokens, customer data or production details in your first message.

We aim to acknowledge reports within a few business days on a best-effort basis. This is a volunteer project with no bug bounty. We will agree on a disclosure timeline with you after we confirm the issue.

Useful reports include:

- what an attacker can do,
- which component is affected (CLI, server, dashboard, runner, integration, report),
- a proof of concept against a local test setup,
- whether the issue is already public.

## Security model and known boundaries

ProbePilot is a **local development and CI tool**. It is not a multi-tenant service.

- **The dashboard and API have no login.** The default bind address is `127.0.0.1`. Binding to a shared interface without an authenticating reverse proxy is a misconfiguration. The API can start test suites against targets configured by the operator and can serve files under `reports/`.
- **Config and test files are trusted code-like input.** They can send HTTP requests, run SQL against configured databases and start browser or device sessions. Do not run test files from untrusted sources. Running ProbePilot with a config from an untrusted source is equivalent to running a script from that source.
- **Reports and Jira bugs can contain sensitive data.** They include observed response values, failed assertion actual/expected values, page text, error messages, request URLs and screenshots. Typed passwords are excluded from step names, but an application may echo a password or token into the page or response. Treat `reports/`, `.probepilot/` and Jira issues created by ProbePilot as sensitive.
- **The local dashboard does not show secrets.** `/api/overview` excludes target URLs, headers, database URLs, emails and tokens. `/api/runs` includes test results and sync actions, which can still include observed test data as described above.
- **Artifacts are limited to the reports folder.** `/artifacts` serves only files under the configured reports directory. Run ids are validated before use in file paths or run history lookups.
- **Jira and Zephyr tokens are powerful.** Use a dedicated service account with access only to the test project. A Jira API token can act as its owner across Jira; a Zephyr token can change test management data. Store tokens in `.env` or CI secrets, never in committed files. Tokens are never printed by ProbePilot, but they are sent to the configured Jira/Zephyr base URLs. An attacker who can change the config can redirect them.
- **CI workflows:** repository secrets are available only to workflows on trusted branches. Use environment protection rules or approval for jobs that can reach internal systems. Be careful with `pull_request_target`; the provided workflows use `pull_request` and read-only permissions.
- **SQL:** database queries come from test files. Use a read-only database account where possible.
- **Dependencies:** `npm audit` and Dependabot alerts help, but review updates before merging. The test suite uses fake external services and does not send data to Jira, Zephyr or Appium.

## Out of scope

The following are usually not vulnerabilities in ProbePilot itself:

- An operator intentionally binding the dashboard to a public interface without authentication.
- Secrets or sensitive data deliberately placed in test YAML, assertions or committed `.env` files.
- A target application returning data that the operator chose to capture in a report.
- Findings that require the attacker to already control the config, test files, `.env` or CI secrets.
- Missing rate limiting, SSO or audit logging on the local dashboard.

## Hardening checklist

- Keep `HOST=127.0.0.1` and do not expose the dashboard without an authenticating proxy and TLS.
- Keep `.env`, `reports/`, `.probepilot/` and database files out of git.
- Use a dedicated Jira/Zephyr service account with least privilege.
- Use read-only database accounts for database tests.
- Test against staging data, not production customer data.
- Review report artifacts before uploading them to shared CI storage.
- Run with a non-root account and a current Node.js LTS release.
- For GitHub, enable private vulnerability reporting, Dependabot alerts and branch protection for `main`.

## Before you connect company systems

Get approval from your organisation for the tool, each test target and the Jira/Zephyr service account. If company policy requires it, use an internal fork or mirror instead of the public repository.
