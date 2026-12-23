# Changelog

All notable changes to ProbePilot are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-21

First public release.

### Added

- CLI commands: `run`, `serve` and `validate`.
- YAML/JSON test definitions with `${ENV}` interpolation, strict schema validation, unique test ids and clear file/field errors.
- API runner with GET/POST and other HTTP methods, headers, query parameters, raw or JSON bodies, timeouts and 11 assertion operators.
- Database runner for SQLite (built-in `node:sqlite`), PostgreSQL (`pg`) and MySQL (`mysql2`) with parameterised queries.
- Web runner with Playwright, isolated browser context per test, 13 actions, automatic failure screenshots, explicit screenshots and storage state.
- Mobile runner using the Appium 2 W3C WebDriver API directly: sessions, element retry, click, type, clear, text and attribute checks, back, screenshots.
- Jira Cloud bug reporting with label-based open-bug dedupe, comments on repeated failures, ADF descriptions and dry-run planning.
- Zephyr Scale Cloud sync with test cycles, optional auto-created test cases, cached case keys, executions and configurable status names.
- Reports in JSON, standalone HTML, JUnit XML and Markdown, with escaped HTML/XML, failure details, assertions, steps, screenshots and reporting actions.
- Local dashboard with suite launch buttons, summary cards, run details, screenshot viewer, run history, test catalogue, schedule and integration status.
- Local JSON API for overview, run history, run details and starting suites, with a single active-run lock and security headers.
- Built-in cron scheduler with timezone support and next-run display.
- Demo Shop sample target (Express + SQLite + server-rendered web UI) and 17 example tests across API, database, web and mobile.
- Open-source project files: MIT license, README, test format, integration, architecture, GitHub setup and roadmap docs, contributing guide, code of conduct, security policy, changelog, issue and pull request templates.
- GitHub Actions: CI for typecheck/tests/build and a nightly regression workflow with Jira/Zephyr secret wiring and report artifact upload.
- 44 Vitest tests covering assertions, config/test loading, suite selection, API/database/web/mobile runners, fake Appium protocol handling, fake Jira/Zephyr integration endpoints, reports, the dashboard API and a real Chromium end-to-end regression.

### Known limitations

- Jira Cloud and Zephyr Scale Cloud only; Data Center/Server and Zephyr Squad are not supported yet.
- Tests run sequentially; no parallel workers or flaky retry yet.
- The example mobile test is a template and is skipped until a mobile target is configured. It has been tested against a fake Appium server, not against a real app build.
- The dashboard has no authentication and is intended for localhost.
- Jira screenshot upload, custom fields, priority and status transitions are not implemented.
- Automatic Zephyr test case keys use a local cache that is not shared between fresh CI runners; use `zephyr.testCaseKey` for stable CI mappings.
