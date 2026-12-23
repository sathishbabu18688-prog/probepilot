# Jira and Zephyr integration

ProbePilot supports two separate jobs:

- **Jira Cloud** is the bug tracker. Every failed or errored test can create a bug or add a comment to an existing open bug.
- **Zephyr Scale Cloud** is the test management tool. Every run can create a test cycle and upload one execution per test.

You can enable one or both. Both are disabled in the sample config. All calls happen from the machine that runs ProbePilot, not from a hosted service.

## Enable and configure

Copy `.env.example` to `.env`, then set:

```dotenv
JIRA_ENABLED=true
JIRA_BASE_URL=https://your-domain.atlassian.net
JIRA_EMAIL=qa-automation@example.com
JIRA_API_TOKEN=your-jira-api-token
JIRA_PROJECT_KEY=QA
JIRA_ISSUE_TYPE=Bug

ZEPHYR_ENABLED=true
ZEPHYR_API_TOKEN=your-zephyr-access-token
ZEPHYR_PROJECT_KEY=QA
ZEPHYR_BASE_URL=https://api.zephyrscale.smartbear.com/v2
```

`JIRA_ENABLED`, `ZEPHYR_ENABLED`, `JIRA_DRY_RUN` and `ZEPHYR_DRY_RUN` accept `true` or `false` from env. A missing Jira setting is a config error when Jira is enabled and `dryRun` is false. A dry run only needs `projectKey`.

For Zephyr, `ZEPHYR_BASE_URL` defaults to the global cloud URL. If your Jira/Zephyr tenant is in the EU, check the Zephyr Scale API docs for the EU base URL and set it here.

## Check the plan first: dry run

Dry run makes no network calls. It shows what would be created and writes the planned actions into the report and dashboard.

```bash
JIRA_ENABLED=true JIRA_DRY_RUN=true \
ZEPHYR_ENABLED=true ZEPHYR_DRY_RUN=true ZEPHYR_PROJECT_KEY=QA \
npm run probe -- run --suite smoke
```

Or add this per-run flag while integrations are enabled normally:

```bash
npm run probe -- run --suite smoke --dry-run-sync
```

`--no-sync` turns reporting off for one run.

## Jira Cloud

ProbePilot uses Jira Cloud REST API v3 with basic authentication: your Atlassian account email and an API token. Create the token in your Atlassian account settings. For a team setup, use a dedicated service account, not a personal account that may be disabled when someone leaves.

### What gets created

For each test with status `failed` or `error`, and a severity listed in `integrations.jira.severities`:

1. ProbePilot computes the labels:
   - `probepilot`
   - `probepilot-test-<test-id>` (lowercase, unsafe characters replaced by `-`)
   - `severity-<severity>`
   - any labels in `integrations.jira.labels`, cleaned to Jira-safe characters
2. With `dedupe: true` (default), it searches for an open issue in the project with the test label:
   ```text
   project = "QA" AND labels = "probepilot-test-api-001" AND statusCategory != Done ORDER BY created DESC
   ```
3. If an open issue is found, ProbePilot adds a comment with the new run id and failure. If not, it creates a bug.
4. The bug summary is `[ProbePilot] <test-id>: <test-name>`.

Created bug fields: `project`, `issuetype`, `summary`, `description` (Atlassian Document Format) and `labels`. No priority or custom field is set, because field names vary between Jira projects. Edit `src/integrations/jira.ts` if your project needs those.

The description contains the failure text, failed assertions, failed steps, test metadata, run details and local screenshot file names. Screenshots are not uploaded to Jira; the report folder stays local (or is attached by CI separately).

### Dedupe safety

If dedupe search fails (for example, the service account cannot search issues), ProbePilot records a sync failure and **does not create a new bug**. This avoids duplicate tickets. Set `dedupe: false` only if you accept that every failing run creates a new issue, or fix the search permission.

### Jira permissions

The service account needs, at minimum:

- Browse projects and search issues in the target project (for dedupe).
- Create issues, and comment on issues, in the target project.
- The issue type (`Bug` by default) must be on the project's create screen.

### Jira limitations

- Jira Cloud REST API v3 only. Jira Data Center/Server uses API v2 and is not supported yet.
- No automatic status transitions, assignee, sprint, custom fields, priority or attachment upload.
- A bug is created for the first observed failure. If a test fails for a different cause while the previous bug is still open, the new failure is added as a comment to that bug. Close the old bug when the cause is fixed.

## Zephyr Scale Cloud

ProbePilot uses Zephyr Scale Cloud REST API v2 at `https://api.zephyrscale.smartbear.com/v2` with a bearer token. Create an API access token in Zephyr Scale settings.

### What gets created per run

1. **Test cycle**: `POST /testcycles` with `projectKey`, `name`, `description` and optional `folderId`.
   - Default name: `<project> <suite> <run-id>`.
   - Custom name: set `integrations.zephyr.testCycleName`, using `{{project}}`, `{{suite}}`, `{{runId}}` and `{{date}}`. Example: `Nightly {{suite}} {{date}}`.
2. **Test cases** (only when needed): if a test has no `zephyr.testCaseKey` and no cached key, and `autoCreateTestCases` is true, ProbePilot calls `POST /testcases` with the project, `[<id>] <name>`, the test description as objective, configured labels and optional `folderId`. The returned key is saved in `.probepilot/zephyr-testcases.json`.
3. **Executions**: for every test in the run, `POST /testexecutions` with:
   - `projectKey`
   - `testCaseKey`
   - `testCycleKey`
   - `statusName`
   - `actualEndDate` in UTC without milliseconds
   - `executionTime` in milliseconds
   - `comment` with the run id, outcome and error (truncated to 1800 characters)

### Status mapping

| ProbePilot status | Default Zephyr status |
| --- | --- |
| `passed` | `Pass` |
| `failed` | `Fail` |
| `error` | `Fail` |
| `skipped` | `Not Executed` |

Override the names if your Zephyr project uses different statuses:

```yaml
integrations:
  zephyr:
    enabled: true
    autoCreateTestCases: true
    statuses:
      passed: Pass
      failed: Fail
      skipped: "Not Executed"
```

Statuses apply to all tests, including skipped ones. A skipped mobile test is uploaded as `Not Executed`.

### Stable test case keys

Automatic test case creation is convenient on a laptop, but CI runners often start with an empty workspace. `.probepilot/` is ignored by git, so a new runner does not have the cache and will create new Zephyr test cases the first time it syncs.

For stable CI reporting, do one of these:

- Add `zephyr.testCaseKey` to each test, copied from Zephyr:
  ```yaml
  zephyr:
    testCaseKey: QA-T12
  ```
- Or persist `.probepilot/zephyr-testcases.json` between CI runs with your CI cache.

If `autoCreateTestCases` is false and a test has no explicit key, its result is not uploaded and the sync records a failure for that test.

### Zephyr permissions and limits

- The token must be allowed to create test cycles, test cases and test executions in the project.
- The configured status names must exist in the Zephyr project. A wrong name returns a 400 and is shown as a sync failure in the report.
- Each run creates a new test cycle. Re-running a suite does not update an earlier cycle.
- Zephyr Scale Cloud REST API v2 only. Zephyr Squad and Zephyr Scale Server/Data Center are not supported yet.
- Folder ids, labels and custom status names are supported. Required custom fields are not supported yet; if your project requires custom fields, add them in `src/integrations/zephyr.ts`.

## How sync results are shown

`run.sync` records:

- `status`: `ok`, `partial`, `failed` or `skipped`
- `dryRun`: true when nothing was sent
- `message`: a short summary such as `Jira: 1 created, 0 updated, 0 failed`
- `actions`: one entry per attempt, with integration, test id, action, target (issue key, cycle key, execution key) and message

The CLI prints a reporting line after the test summary. The dashboard shows it under the selected run, and the HTML/Markdown reports include a Reporting section. A sync failure sets exit code `1` even if all tests passed, so CI shows that reporting needs attention. The test reports are still written.

## Security checklist

- Store tokens in `.env` locally and in GitHub Actions secrets or your CI vault. Never commit `.env`.
- Use a service account with access only to the test project.
- Review what test failure messages can contain before you send them to Jira. Assertion actual/expected values and page text may include customer data.
- `JIRA_BASE_URL` and `ZEPHYR_BASE_URL` may be internal URLs. The local dashboard never exposes them or the tokens; only the enabled/dry-run flags are shown.
