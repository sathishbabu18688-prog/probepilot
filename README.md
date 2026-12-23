# ProbePilot

**An open-source testing agent for APIs, databases, web apps and mobile apps.**  
ProbePilot runs checks from simple YAML files, produces test reports, creates Jira bugs for failures, sends results to Zephyr Scale, and runs regression suites on a schedule.

It is designed for a laptop, a self-hosted runner or GitHub Actions. You do not need office network access to try it: the repository includes a small Demo Shop with tests for every layer. Point the config at your own system only after your organisation approves the access and the Jira/Zephyr service account.

[License: MIT](LICENSE) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## What it does

| Area | What ProbePilot checks |
| --- | --- |
| **API** | HTTP status, headers, JSON or text bodies, response time, query parameters, auth headers |
| **Database** | SQL results from SQLite, PostgreSQL or MySQL with parameterised queries |
| **Web UI** | Real Chromium/Firefox/WebKit flows with Playwright: login, forms, search, text, counts, URLs, screenshots |
| **Mobile app** | Appium 2 WebDriver flows: find, click, type, assert text or attributes, screenshots |
| **Reports** | JSON, standalone HTML, JUnit XML and Markdown for every run |
| **Jira** | Creates a bug for each new failure and comments on an existing open bug for the same test |
| **Zephyr Scale** | Creates a test cycle and uploads Pass/Fail/Not Executed results, with optional automatic test case creation |
| **Regression schedule** | Built-in cron scheduler for an always-on machine, plus a ready GitHub Actions nightly workflow |
| **Dashboard** | Local web page to launch suites, view failures and evidence, and browse run history |

## Quick start (no office access needed)

Requirements: **Node.js 22.13 or newer** (Node 24 LTS recommended), npm, and a Chromium download for Playwright.

```bash
npm install
npx playwright install chromium        # on Linux CI or a fresh server, use: npx playwright install --with-deps chromium
cp .env.example .env                    # optional for the demo; defaults already work
```

Start the Demo Shop in one terminal:

```bash
npm run demo
# Demo Shop: http://127.0.0.1:4320  (login qa@example.com / demo1234)
```

Run the sample tests in a second terminal:

```bash
npm run probe -- validate
npm run probe -- run --suite smoke
npm run probe -- run --suite regression
```

Expected result for the regression suite: **16 passed, 1 skipped** (mobile is skipped until an Appium target is added). The API, SQLite and web tests all run against the local Demo Shop.

Start the dashboard:

```bash
npm run probe -- serve
# open http://127.0.0.1:4310
```

![ProbePilot dashboard after a Demo Shop smoke run, with run history and test catalogue](docs/images/dashboard.png)

Keep the Demo Shop running while you start suites from the dashboard. Reports and screenshots are in `reports/<run-id>/`. Run history is in `.probepilot/runs/`. Both folders are ignored by git.

> The dashboard has no login and is bound to `127.0.0.1` by default. Do not expose it to a network without an authenticating reverse proxy.

## How a run works

1. ProbePilot loads `probepilot.config.yaml` and every test file under `testDir`.
2. It selects tests by suite, type, tag or id.
3. Runners execute API, database, web and mobile checks one by one.
4. Failed tests become Jira bugs (or a comment on an existing open bug) when Jira is enabled.
5. Results are uploaded to a Zephyr Scale test cycle when Zephyr is enabled.
6. JSON, HTML, JUnit and Markdown reports are written, and the run is saved to local history.

Each run gets an id such as `20261221-152503-3b7179`. The id is used for the report folder, history file and Jira comments.

## CLI

```text
probepilot run [options]       Run tests, sync results and write reports
probepilot serve [options]     Start the dashboard, JSON API and scheduler
probepilot validate [options]  Check config and test files without running them
```

With a source checkout, use `npm run probe -- <command>`. After `npm run build`, `npm link` makes `probepilot` available directly.

Useful `run` options:

| Option | Purpose |
| --- | --- |
| `-c, --config <path>` | Config file. Default: `probepilot.config.yaml` |
| `-s, --suite <name>` | Run one suite from the config. Without it, all tests run |
| `-t, --type <list>` | Only these types, for example `api,web` |
| `--tag <list>` | Only tests with at least one of these tags |
| `--id <list>` | Only these test ids |
| `--trigger <manual\|ci>` | Stored in the report; the scheduled server uses `schedule` |
| `--no-sync` | Do not contact Jira or Zephyr for this run |
| `--dry-run-sync` | Build the Jira/Zephyr payloads and show the plan without sending |
| `--json` | Print the full run result as JSON. Exit code still shows pass/fail |

Exit codes: `0` means tests passed and reporting succeeded (or was not enabled). `1` means a test failed or reporting failed. `2` means a config or test file error.

The `serve` command accepts `--port`, `--host` and `--no-scheduler`. `PORT` and `HOST` are read from `.env`.

## The demo project

`examples/demo-app/` is a small Express + SQLite shop. It has:

- a JSON API under `/api` (health, login, protected product list, search, product detail),
- a SQLite `products` table with five seeded products,
- a web login and an inventory page with search and screenshots.

`examples/tests/` contains 17 tests:

| File | Tests | Notes |
| --- | --- | --- |
| `api.yaml` | 8 | Health, login success/failure, auth, list, search, detail, 404 |
| `database.yaml` | 5 | Counts, price sanity, duplicate names, stock, parameterised query |
| `web.yaml` | 3 | Login, inventory rows, search, failed login |
| `mobile.yaml` | 1 | Template Appium flow. **Skipped by default** until a mobile target is enabled |

The mobile file is a starting template, not a test of a real app. Replace its element ids with the ids from your own Android or iOS build. The mobile runner itself is covered by automated tests against a fake Appium server.

## Test files in one minute

Tests are YAML or JSON files. A file can be a list or an object with `tests: [...]`. Every test has `id`, `name`, `type`, `tags` and `severity`. Add `description` when it helps the bug report. Values support `${ENV_NAME}` and `${ENV_NAME:-default}`.

**API**

```yaml
- id: API-101
  name: Order summary returns the correct total
  type: api
  tags: [smoke, regression]
  severity: critical
  request:
    method: GET
    path: /orders/1001
    headers:
      Authorization: "Bearer ${API_TOKEN}"
  assert:
    - source: status
      equals: 200
    - source: json.total
      equals: 149.5
    - source: durationMs
      lessThan: 1500
```

**Database**

```yaml
- id: DB-101
  name: Order 1001 has three line items
  type: db
  tags: [regression]
  severity: major
  connection: main
  query: SELECT COUNT(*) AS line_count FROM order_lines WHERE order_id = ?
  params: [1001]
  assert:
    - source: rows[0].line_count
      equals: 3
```

**Web UI**

```yaml
- id: WEB-101
  name: User can open the order summary
  type: web
  tags: [smoke, regression]
  severity: critical
  steps:
    - action: goto
      url: /login
    - action: fill
      selector: "#email"
      value: "${DEMO_EMAIL:-qa@example.com}"
    - action: fill
      selector: "#password"
      value: "${DEMO_PASSWORD:-demo1234}"
    - action: click
      selector: "#login-button"
    - action: expectUrl
      contains: /orders
    - action: expectText
      selector: "h1"
      equals: Order summary
    - action: screenshot
      name: order-summary
```

**Mobile (Appium 2)**

```yaml
- id: MOB-101
  name: User signs in on Android
  type: mobile
  tags: [regression]
  severity: critical
  zephyr:
    testCaseKey: QA-T12        # optional; avoids auto-creation in CI
  steps:
    - action: sendKeys
      using: id
      value: email_input
      text: "${MOBILE_EMAIL}"
    - action: click
      using: id
      value: login_button
    - action: expectText
      using: id
      value: inventory_title
      equals: Product inventory
```

See [docs/test-format.md](docs/test-format.md) for every assertion, web action and mobile action.

## Jira and Zephyr

Both integrations are off in the sample config. They use Jira Cloud REST API v3 and Zephyr Scale Cloud REST API v2.

```dotenv
# Jira Cloud: creates or updates a bug for each failed/error test
JIRA_ENABLED=true
JIRA_BASE_URL=https://your-domain.atlassian.net
JIRA_EMAIL=qa-automation@example.com
JIRA_API_TOKEN=...
JIRA_PROJECT_KEY=QA
JIRA_ISSUE_TYPE=Bug

# Zephyr Scale Cloud: uploads results into a new test cycle for each run
ZEPHYR_ENABLED=true
ZEPHYR_API_TOKEN=...
ZEPHYR_PROJECT_KEY=QA
# ZEPHYR_BASE_URL=https://api.zephyrscale.smartbear.com/v2   # EU tenants need the EU URL
```

- **Jira** creates an issue with labels `probepilot`, `probepilot-test-<test-id>` and `severity-<level>`. With `dedupe: true` (default) it searches for an open issue with the test label and adds a comment instead of creating a duplicate. If that search fails, it does not create a bug, so duplicates are avoided.
- **Zephyr** creates a test cycle named from `testCycleName` (default: `<project> <suite> <run-id>`), creates test cases when `autoCreateTestCases` is true, and posts one execution per test. Add `zephyr.testCaseKey` to a test to pin it to an existing Zephyr case.
- Zephyr test case keys created automatically are cached in `.probepilot/zephyr-testcases.json`. That file is local and ignored by git. In CI, set explicit `zephyr.testCaseKey` values or persist the cache, otherwise a fresh runner creates new test cases.
- Mapping: `passed` -> `Pass`, `failed`/`error` -> `Fail`, `skipped` -> `Not Executed`. You can change the names under `integrations.zephyr.statuses`.
- Use **dry run** first to check payloads without sending anything:

```bash
JIRA_ENABLED=true JIRA_DRY_RUN=true \
ZEPHYR_ENABLED=true ZEPHYR_DRY_RUN=true ZEPHYR_PROJECT_KEY=QA \
npm run probe -- run --suite smoke
```

Details, permissions and troubleshooting are in [docs/integrations.md](docs/integrations.md).

## Scheduled regression

There are two ways to run regression on time:

1. **Built-in scheduler (always-on machine, VM or self-hosted runner).**  
   Set `SCHEDULE_ENABLED=true` in `.env`, then run `npm run probe -- serve`. The sample config has a `nightly-regression` job at `0 2 * * *` (UTC by default; set `SCHEDULER_TIMEZONE` or a per-job `timezone`). Change `REGRESSION_CRON` to another cron expression if needed. The dashboard shows the next run. Do not let the machine sleep.
2. **GitHub Actions.**  
   `.github/workflows/regression.yml` runs the regression suite every night at 02:00 UTC and can be started by hand. It uploads `reports/` as a workflow artifact and sends Jira/Zephyr data only when the matching repository secrets exist. The workflow starts the Demo Shop so it works immediately after you push. For your organisation, edit the target setup step or use a self-hosted runner that can reach your test environment.

The Demo Shop is only a sample target. Change `targets`, `testDir`, `suites` and `schedule` in `probepilot.config.yaml` for your project.

## GitHub repository

This folder is ready to become an open-source GitHub repository. It contains an MIT license, contribution guide, security policy, code of conduct, issue templates and CI. It has **not** been pushed to GitHub from this workspace.

```bash
gh repo create probepilot --public --source=. --remote=origin --push
```

Or create an empty repository in the GitHub web UI and push this folder. Then add repository secrets and variables under **Settings → Secrets and variables → Actions**. Step-by-step instructions are in [docs/github-setup.md](docs/github-setup.md).

Before pointing ProbePilot at internal systems:

- Get written approval from your organisation.
- Use a dedicated Jira/Zephyr service account with the smallest permissions it needs.
- Prefer a staging or test environment. Do not use production customer data.
- Keep `.env` out of git. Store tokens in your password manager or CI secrets.

## Project layout

```text
src/
  cli.ts                 Command-line entry point
  server.ts              Local dashboard API, static files and scheduler wiring
  scheduler.ts           Cron jobs from the config
  config/                Config and test file schemas, env interpolation, loaders
  core/                  Types, engine, assertions, matchers, suite selection, run store
  runners/               api.ts, db.ts, web.ts, mobile.ts
  integrations/          Jira, Zephyr, ADF helpers, sync orchestration
  reporting/             JSON, HTML, JUnit, Markdown and console output
  dashboard/             HTML, CSS and browser JavaScript for the local dashboard
examples/
  demo-app/              Express + SQLite sample target
  tests/                 Sample API, database, web and mobile tests
docs/                    Test format, integrations, architecture, GitHub setup, roadmap
tests/                   Vitest tests for ProbePilot itself
.github/                 CI, nightly regression workflow, issue and PR templates
```

## Development

```bash
npm install
npx playwright install chromium
npm run typecheck
npm test
npm run build
npm start -- validate
```

`npm run build` compiles `src/` to `dist/` and copies the dashboard assets. `npm start -- run --suite smoke` runs the built CLI. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Current limits

- Jira Cloud and Zephyr Scale Cloud are supported. Jira Data Center/Server, Zephyr Squad and Zephyr Scale Server/Data Center are not supported yet.
- Tests run sequentially. There is no parallel worker pool or flaky-test retry yet.
- The mobile sample is a template. Test it on your real app and device before you depend on it.
- The local dashboard and API have no authentication. Keep them on localhost or behind an authenticating proxy.
- Reports and Jira bug descriptions include observed values and error messages. Do not assert on production secrets, and review what your test data can expose.
- ProbePilot reports facts from automated checks. It does not replace exploratory testing or human judgement.

## License

MIT. See [LICENSE](LICENSE).
