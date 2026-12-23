# Contributing to ProbePilot

Thanks for helping improve ProbePilot. Bug reports, docs fixes, new test actions and new integrations are all welcome.

By participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md). Contributions are accepted under the MIT License.

## Good first contributions

- Add an example test for a pattern you use (GraphQL, file upload, multi-step login).
- Improve error messages or reports.
- Fix a documentation gap after trying a setup for the first time.
- Add a new web or mobile step with tests and docs.
- Add an integration adapter you can test against a sandbox or fake server.

For larger changes, open a feature request first so we can agree on the shape. Do not open a public issue for a security problem; follow [SECURITY.md](SECURITY.md).

## Development setup

Requirements: Node.js 22.13 or newer (Node 24 LTS recommended) and npm.

```bash
npm install
npx playwright install chromium
# On a fresh Linux machine where you can install system packages:
# npx playwright install --with-deps chromium

npm run typecheck
npm test
npm run build
```

The default test command runs Vitest. It starts temporary HTTP servers, uses an in-memory fake Appium server, and starts the Demo Shop with a temporary SQLite database. One end-to-end test launches Chromium, so Playwright's browser and its system libraries must be installed.

Run one file while you work:

```bash
npx vitest run tests/mobile.test.ts
npx vitest run tests/integrations.test.ts
```

Try the demo by hand:

```bash
npm run demo                 # terminal 1: Demo Shop on http://127.0.0.1:4320
npm run probe -- validate    # terminal 2
npm run probe -- run --suite smoke
npm run probe -- serve       # dashboard on http://127.0.0.1:4310
```

## Project conventions

- TypeScript strict mode. ESM with `.js` extensions in relative imports under `src/`.
- Keep the CLI and dashboard output plain and clear. Avoid depending on emoji or colour for meaning.
- Validate config and tests with Zod. Unknown fields and unknown actions should fail with a clear file/field error.
- Never log or return secrets. Environment values may be used in requests and assertions, but the dashboard overview must not expose target URLs, headers or tokens.
- Do not put filled form values or typed mobile text into step names or reports; they may be passwords.
- Tests must not depend on a real Jira, Zephyr, Appium device or external network. Use the fake server helpers in `tests/helpers.ts`.
- Keep reports valid when test names contain `<`, `>`, `&`, `"` and `|`. The reporter tests cover this.

## Adding a feature

### New assertion operator

1. Add the operator to `Assertion` in `src/core/types.ts`.
2. Add it to the Zod schema and `ASSERTION_OPERATORS` in `src/config/schemas.ts`.
3. Implement it in `src/core/assertions.ts`.
4. Add tests in `tests/core.test.ts` and document it in `docs/test-format.md`.

### New web or mobile action

1. Add a strict Zod variant to `webStepSchema` or `mobileStepSchema` in `src/config/schemas.ts`.
2. Implement the action in `src/runners/web.ts` or `src/runners/mobile.ts`.
3. Give it a safe step label (no filled values or typed text).
4. Add happy-path and failure-path tests, then document the action in `docs/test-format.md`.

### New test type or runner

1. Extend `TEST_TYPES` and `ProbeConfig.targets` in `src/core/types.ts`.
2. Add schemas for the test and target in `src/config/schemas.ts`.
3. Implement `TestRunner` from `src/runners/runner.ts` and register it in `src/core/engine.ts`.
4. Add integration and unit tests. Update the dashboard type labels and icons if the new type should appear there.
5. Update the README feature table and `docs/test-format.md`.

### New integration or report format

- Integrations live in `src/integrations/`. They must not throw out of `syncRun`; return actions and failures in `SyncResult` so test reports are still written.
- Report formats live in `src/reporting/reporters.ts` and `REPORT_FORMATS` in `src/core/types.ts`. Escape every dynamic value for the output format.
- Test integrations against a local fake HTTP server. Never call the real service from the test suite.

## Pull requests

1. Fork the repository and create a topic branch.
2. Make one focused change. Update tests and docs in the same branch.
3. Run the checks that cover the change:

   ```bash
   npm run typecheck
   npm test
   npm run build        # when runtime code or dashboard assets change
   ```

4. Complete the pull request template, including what you checked and what you could not check.
5. Keep secrets, tokens, internal URLs and customer data out of commits, fixtures, screenshots and logs.

The CI workflow runs the type checker, all tests (including Chromium) and the build on Ubuntu with Node 24.

## Reporting bugs and requesting features

Use the GitHub issue templates. A good bug report includes the command, suite or test id, expected and actual behavior, minimal config or test YAML, ProbePilot version/commit, Node version and runner environment. Remove secrets first.

## License

By contributing, you agree that your contribution is licensed under the MIT License in [LICENSE](LICENSE).
