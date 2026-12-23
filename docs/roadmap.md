# Roadmap

This is the honest list of what ProbePilot does today and what would make it more useful next. Priorities can change with contributions and real use.

## Available now (v0.1.0)

- API checks with HTTP requests, JSON/text bodies and 11 assertion operators.
- Database checks for SQLite, PostgreSQL and MySQL.
- Playwright web flows with isolated browser contexts, explicit steps, screenshots and automatic failure screenshots.
- Appium 2 mobile flows for Android and iOS using the WebDriver protocol.
- Jira Cloud bug creation with open-bug dedupe and comments.
- Zephyr Scale Cloud test cycles, optional automatic test case creation and executions.
- Built-in cron scheduler and a GitHub Actions nightly regression workflow.
- JSON, HTML, JUnit and Markdown reports, run history and a local dashboard.

## Next

- **Parallel execution** with a configurable worker limit, while keeping one active-run lock for the scheduler.
- **Retries for failed tests** with a clear "flaky" marker in reports, so a single network blip does not open a Jira bug.
- **Jira attachment upload** for failure screenshots and reports.
- **Jira status transitions and optional priority mapping** through config.
- **Zephyr lookup by test name or label** to avoid duplicate automatic test cases on fresh CI runners.
- **Jira Data Center/Server (REST v2)** and **Zephyr Scale Server/Data Center** adapters.
- **Post-run hooks** for custom notifications (Slack, Teams, email) and for starting a Jira bug only after approval.
- **Run comparison** in the dashboard: new failures, fixed failures and duration trends.
- **Draft first-run wizard** that creates a config and first test from an API collection or OpenAPI file.

## Later ideas

- Visual regression checks with screenshot comparison thresholds.
- Contract checks against OpenAPI or JSON Schema.
- Web accessibility checks with axe-core.
- Mobile gesture actions (swipe, scroll, long press) and iOS-specific locators.
- A container image for self-hosted runners.
- Saved baseline reports and trend charts.

## Not planned

- Becoming a full test management system. Zephyr and Jira remain the systems of record.
- Bypassing authentication or scanning networks. ProbePilot tests targets you configure and are allowed to test.
- Sending result data to a hosted ProbePilot service. The current design runs locally or in your CI.

Have a use case that is missing? Open a feature request with your test stack, target type and what the report should show.
