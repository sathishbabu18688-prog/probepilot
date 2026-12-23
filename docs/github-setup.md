# Put ProbePilot on GitHub

The repository is prepared for open source. It has an MIT license, community files, CI and a nightly regression workflow. Nothing in this folder has been pushed to GitHub automatically.

## 1. Check before you publish

```bash
npm install
npx playwright install chromium
npm run typecheck
npm test
npm run build
```

Check that no secrets are staged:

```bash
git status --short
git check-ignore .env reports .probepilot
```

`.env`, `reports/`, `.probepilot/`, `node_modules/`, `dist/` and the demo database are ignored. `.env.example` is tracked and contains placeholders only.

Decide on the repository name and owner. `probepilot` is used in this guide; the name may already be taken on GitHub, in which case choose another name. You may also want to search for conflicting trademarks before a public launch.

## 2. Create the repository

With the GitHub CLI:

```bash
gh auth login
gh repo create probepilot --public --source=. --remote=origin --push
```

Or create an empty repository in the GitHub web UI (no README, no license, no `.gitignore`), then:

```bash
git add .
git commit -m "Initial open-source release of ProbePilot"
git branch -M main
git remote add origin https://github.com/<your-user>/<repo>.git
git push -u origin main
```

Replace the placeholder commit identity with your own if git asks for one.

## 3. Check Actions

After the push:

1. Open the **Actions** tab.
2. The **CI** workflow runs on every push and pull request. It runs the type checker, all Vitest tests (including a real Chromium regression against the Demo Shop) and the build.
3. The **Nightly regression** workflow runs at 02:00 UTC and can be started with **Run workflow**. It starts the Demo Shop, runs the regression suite, sends Jira/Zephyr data if secrets exist, and uploads `reports/` as an artifact.

GitHub disables scheduled workflows in forks until the fork owner enables Actions. A schedule on the default branch only runs when the repository is active; GitHub may disable schedules after a long period without repository activity.

## 4. Add Jira and Zephyr settings

Open **Settings → Secrets and variables → Actions**.

### Secrets

| Secret | Used for |
| --- | --- |
| `JIRA_BASE_URL` | Jira Cloud site URL, for example `https://your-domain.atlassian.net` |
| `JIRA_EMAIL` | Service account email for Jira basic auth |
| `JIRA_API_TOKEN` | Jira API token |
| `ZEPHYR_API_TOKEN` | Zephyr Scale Cloud access token |
| `ZEPHYR_BASE_URL` | Optional. Only set it if your tenant needs a non-default URL, for example an EU URL |

### Variables

| Variable | Used for |
| --- | --- |
| `JIRA_PROJECT_KEY` | Jira project key, for example `QA` |
| `ZEPHYR_PROJECT_KEY` | Zephyr project key, for example `QA` |

Jira is enabled only when `JIRA_BASE_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN` and the `JIRA_PROJECT_KEY` variable are all set. Zephyr is enabled only when `ZEPHYR_API_TOKEN` and the `ZEPHYR_PROJECT_KEY` variable are set. Without them, the nightly workflow still runs the Demo Shop regression and skips reporting. It does not fail because reporting is not configured.

Check the first run's log for a line like:

```text
Reporting: OK - Jira: 1 created, 0 updated, 0 failed. Zephyr: cycle QA-R12, 16 result(s) sent, 16 test case(s) created, 0 failed
```

The automatic test case creation cache (`.probepilot/zephyr-testcases.json`) is not kept between GitHub runners. Add `zephyr.testCaseKey` to each test, or cache that file, before you use Zephyr in CI for real. See [integrations.md](integrations.md#stable-test-case-keys).

## 5. Point the workflow at your system

The scheduled workflow is written for the bundled Demo Shop. For your organisation:

1. Copy `probepilot.config.yaml` and change `project`, `testDir`, `targets`, `suites`, `schedule` and `reports`.
2. Add your tests under a folder such as `tests/` and set `testDir: tests`.
3. Choose a runner:
   - If GitHub-hosted runners can reach your staging environment, keep `runs-on: ubuntu-latest` and replace the **Start Demo Shop target** step with nothing (or with a step that opens a VPN/zero-trust tunnel approved by your organisation).
   - If the environment is internal, use a self-hosted runner on a network segment that is allowed to reach it. Change `runs-on` to your runner label.
4. Remove or gate the Demo Shop start step.
5. Commit no secrets. Put them in GitHub secrets or your organisation's secret manager.

For a self-hosted runner, you can also skip GitHub Actions and run the built-in scheduler:

```bash
npm ci
npm run build
SCHEDULE_ENABLED=true npm run probe -- serve --host 127.0.0.1
```

The runner must be able to reach the test target, the database and Jira/Zephyr. Keep the dashboard bound to localhost or behind an authenticating proxy.

## 6. Repository settings worth adding

- **Branch protection** for `main`: require the `CI` check to pass before merge.
- **Dependabot alerts** and automated security updates.
- **Private vulnerability reporting** so `SECURITY.md` has a working channel.
- **Description and topics**: `testing`, `test-automation`, `playwright`, `appium`, `jira`, `zephyr`.
- **Releases**: tag `v0.1.0` after the first push and add release notes from [CHANGELOG.md](../CHANGELOG.md).
- **License**: GitHub should detect MIT from `LICENSE`.

## 7. Before use inside an organisation

Open-source publication and internal use are separate approvals. Before you connect ProbePilot to company systems:

- Get written approval for the tool and for automated testing of each target.
- Get approval for a Jira/Zephyr service account and its scopes.
- Confirm where reports and screenshots may be stored. They can contain observed application data.
- Confirm whether the code may stay on public GitHub, or whether the organisation needs an internal fork or mirror.
- Keep the dashboard off shared networks unless it is protected by an authenticating proxy.
