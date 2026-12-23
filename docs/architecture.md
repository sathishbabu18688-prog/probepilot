# Architecture and configuration

ProbePilot is one Node.js package with two entry points:

- a command-line tool (`src/cli.ts`) for CI jobs and scheduled tasks,
- a local web server (`src/server.ts`) that serves the dashboard, a small JSON API and optional cron jobs.

Everything else is shared library code under `src/`.

## Run flow

```text
probepilot.config.yaml + env
        |
        v
  config loader ── interpolate ${ENV} ── validate with zod
        |
        v
  test loader ── YAML/JSON ── interpolate ${ENV} ── validate, check duplicate ids
        |
        v
  suite selection (suite rules AND CLI filters)
        |
        v
  engine loop (sequential, one test at a time)
     ├── api runner     fetch -> context -> assertions
     ├── db runner      SQLite / PostgreSQL / MySQL -> rows -> assertions
     ├── web runner     Playwright browser, new context per test
     └── mobile runner  Appium W3C WebDriver, new session per test
        |
        v
  optional syncRun
     ├── Jira: failed/error tests -> search open bug -> create or comment
     └── Zephyr: test cycle -> optional test cases -> executions
        |
        v
  reporters: report.json, report.html, junit.xml, summary.md
        |
        v
  RunStore: .probepilot/runs/<run-id>.json
```

Test execution is sequential. A failing test does not stop the remaining tests. A broken runner (network error, browser launch failure, missing database file) makes that test `error` and the run continues.

Run status is `failed` when at least one test is `failed` or `error`. Skipped tests do not fail a run.

## Source map

| Folder | Responsibility |
| --- | --- |
| `src/config/schemas.ts` | Zod schemas for config and tests, env boolean coercion, cron and integration validation |
| `src/config/load.ts` | Reads YAML, interpolates env values, validates, finds test files, checks duplicate ids |
| `src/core/engine.ts` | Orchestrates a run, creates runners, collects results, calls sync and reporters, saves history |
| `src/core/assertions.ts` | Path resolver and assertion operators |
| `src/core/matchers.ts` | Text matcher shared by web and mobile steps |
| `src/core/selection.ts` | Suite and CLI filter logic |
| `src/core/store.ts` | File-based run history and run id generation |
| `src/core/env.ts` | `${VAR}` and `${VAR:-default}` interpolation |
| `src/runners/*.ts` | One runner per test type. Each implements `TestRunner` |
| `src/integrations/adf.ts` | Builds Atlassian Document Format for Jira descriptions and comments |
| `src/integrations/jira.ts` | Jira Cloud client, bug/comment builders, dedupe sync |
| `src/integrations/zephyr.ts` | Zephyr Scale client, cycle/case/execution sync, local case key cache |
| `src/integrations/sync.ts` | Runs enabled integrations, collects actions into `run.sync`, never throws |
| `src/reporting/reporters.ts` | JSON, HTML, JUnit and Markdown renderers and file writer |
| `src/scheduler.ts` | Starts enabled cron schedules with Croner |
| `src/server.ts` | Express app, static dashboard, `/api/*`, artifact serving, scheduler hook |
| `src/dashboard/` | Static HTML, CSS, JS and favicon served by the local server |

## Runner contract

Each runner exports an object or class with:

```ts
interface TestRunner {
  run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome>;
  dispose?(): Promise<void>;
}
```

`RunnerContext` gives the runner the run id, absolute artifact folder, config, config folder, env and a `fetchImpl`. The engine wraps every call with timing and turns thrown errors into status `error`. A runner returns:

```ts
interface RunnerOutcome {
  status: 'passed' | 'failed' | 'skipped' | 'error';
  assertions: AssertionResult[];
  error?: string;
  steps?: StepResult[];
  artifacts?: Artifact[];
  skipReason?: string;
}
```

To add a new runner, add a test type to the schemas and types, implement `TestRunner`, register it in `getRunner` in `src/core/engine.ts`, and add the target config type. The engine, reports and dashboard use the shared result types, so no report code needs to change for step-based tests.

## Config reference

The sample `probepilot.config.yaml` documents the full shape with comments. Fields:

| Section | Purpose |
| --- | --- |
| `project.name` | Used in reports, Zephyr cycle names and JUnit suite names |
| `project.description` | Shown in the dashboard sidebar |
| `testDir` | Folder with test files, relative to the config file |
| `targets.api` | `baseUrl`, default `headers`, `timeoutMs` (default 15000) |
| `targets.db.connections` | Map of connection name to `{ driver: sqlite \| postgres \| mysql, url, ssl? }` |
| `targets.web` | `baseUrl`, `browser` (`chromium` default), `headless` (default true), `timeoutMs` (default 10000), `screenshot` (`on-failure` default), optional `storageState` file |
| `targets.mobile` | `serverUrl`, `capabilities` (required for a real session), `timeoutMs` (default 10000), `screenshot` (`on-failure` default) |
| `suites.<name>` | `tags`, `types`, `ids` filters. Rules combine with AND; values inside a rule use OR. An empty suite matches all tests |
| `schedule[]` | `{ name, cron, suite, enabled, timezone? }` |
| `scheduler.timezone` | Default timezone for all schedules |
| `integrations.sync` | Master switch for Jira/Zephyr syncing (default true) |
| `integrations.jira` | `enabled`, `dryRun`, `baseUrl`, `email`, `apiToken`, `projectKey`, `issueType`, `labels`, `dedupe`, `severities` |
| `integrations.zephyr` | `enabled`, `dryRun`, `baseUrl`, `apiToken`, `projectKey`, `autoCreateTestCases`, `testCycleName?`, `folderId?`, `labels`, `statuses` |
| `reports.directory` | Report folder, relative to the config file. Default `reports` |
| `reports.formats` | Any of `json`, `html`, `junit`, `markdown` |

Relative paths for SQLite, report folders and web storage state are resolved from the folder that holds the config file, not from the shell's current directory.

When `targets.mobile` is absent, mobile tests are skipped. When `targets.api`, `targets.db` or `targets.web` is absent, tests of that type are skipped too. A test that uses a database connection name missing from `targets.db.connections` is an error, not a skip.

## Run data and artifacts

| Path | Content | In git |
| --- | --- | --- |
| `reports/<run-id>/report.json` | Complete `RunResult` | Ignored |
| `reports/<run-id>/report.html` | Standalone HTML report (links to screenshots in the same folder) | Ignored |
| `reports/<run-id>/junit.xml` | JUnit XML for CI test report viewers | Ignored |
| `reports/<run-id>/summary.md` | Markdown summary and failure details | Ignored |
| `reports/<run-id>/screenshots/*.png` | Web and mobile screenshots | Ignored |
| `.probepilot/runs/<run-id>.json` | Run history used by the dashboard | Ignored |
| `.probepilot/zephyr-testcases.json` | Local cache of auto-created Zephyr case keys | Ignored |
| `examples/demo-app/data/` | Demo SQLite database | Ignored |

Run ids are UTC timestamps plus random hex, for example `20261221-152503-3b7179`. `--run-id` is available through the library API for tests, not through the CLI.

Artifacts are written under the report folder even if `reports.formats` is empty, so screenshots and the dashboard still work.

## Local server API

The server is intended for localhost. It has no authentication.

| Method and path | Purpose |
| --- | --- |
| `GET /api/health` | `{ status: "ok", service: "probepilot" }` |
| `GET /api/overview` | Safe project summary: project, test counts, tests, suites, schedules with next run, integration flags, reports folder. No target URLs, emails or tokens |
| `GET /api/runs` | Up to 50 recent run summaries and whether a run is active |
| `GET /api/runs/:id` | Full run result, including test details and sync actions |
| `POST /api/runs` | Body `{ "suite": "smoke" }` or `{}` for all tests. Runs synchronously and returns `201 { run }`. Returns `409` if a run is already active, `400` for an unknown suite |
| `GET /artifacts/<run-id>/<file>` | Report files and screenshots from the `reports` folder |
| `GET /` and static files | Dashboard |

The server sets `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and a Content-Security-Policy that only allows same-origin scripts, styles, images and connections. Report HTML is allowed inline styles for portability and has no scripts.

The scheduler and manual runs share one active-run lock. If a cron job fires while a manual run is in progress, the scheduled tick is skipped and logged; it is not queued. `POST /api/runs` returns `409` while a scheduled run is active.

## Scheduling model

`startScheduler` creates one Croner job per enabled schedule. Each job has its own overlap protection. The next run time is kept in memory and shown in the dashboard. Cron jobs are not written to the operating system.

- The process must stay alive. Use a small VM, an always-on machine, a container with a restart policy, or a self-hosted GitHub Actions runner.
- Times use the schedule timezone, then `scheduler.timezone`, then the machine timezone.
- A scheduled run has trigger `schedule` and stores the job name in `scheduleName`. Jira and Zephyr text includes the trigger.
- Jobs are read at server start. Restart `serve` after editing schedules.

For CI, use the GitHub Actions workflow instead; GitHub's scheduler has no dependency on a machine you keep awake.

## Security model

- ProbePilot sends HTTP requests and SQL queries only where the config tells it to. It does not scan or discover targets.
- The dashboard shows only test names, tags, suite counts and integration flags. It does not return target base URLs, headers, database URLs, emails or tokens.
- Secrets can still reach a report through observed data: a page may echo a filled value, an API body may contain a token, or an assertion may compare against a secret. Treat `reports/` and Jira bug descriptions as sensitive.
- The local dashboard is not multi-user. Bind it to `127.0.0.1` (default). If you must reach it remotely, put an authenticating proxy in front and use TLS.
- Artifact serving is limited to the `reports` folder and rejects missing files with 404.
- SQL and selectors come from trusted test files in your repository. Do not run test files from untrusted sources.
