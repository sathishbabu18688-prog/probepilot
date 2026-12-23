# Test format

ProbePilot loads every `.yaml`, `.yml` and `.json` file under `testDir` (from the config). A file can be a list of tests or an object:

```yaml
version: 1
tests:
  - id: API-001
    name: Health endpoint returns 200
    type: api
    # ...
```

Every test needs a unique `id`, a `name` and a `type` (`api`, `db`, `web` or `mobile`). Test ids are used in reports, Jira labels and Zephyr cache keys. Use letters, numbers, dots, dashes or underscores.

Environment placeholders work in config and test files:

- `${NAME}` is replaced by the environment variable. A missing variable is a config error.
- `${NAME:-fallback}` uses `fallback` when the variable is missing or empty.
- Literal `$` signs are left alone unless they start a placeholder.

Do not put real secrets directly in YAML files that are committed. Use environment variables.

## Fields shared by all tests

| Field | Required | Default | Notes |
| --- | --- | --- | --- |
| `id` | yes | — | Unique. Used in reports, artifacts and Jira labels |
| `name` | yes | — | Short summary. Shown in reports and Jira |
| `type` | yes | — | `api`, `db`, `web` or `mobile` |
| `description` | no | — | Extra context. Used as the Zephyr case objective when auto-created |
| `tags` | no | `[]` | Used by suites and `--tag` |
| `severity` | no | `major` | `blocker`, `critical`, `major`, `minor` or `trivial` |
| `timeoutMs` | no | target timeout | Overrides the target timeout for this test |
| `zephyr.testCaseKey` | no | — | Existing Zephyr case, for example `QA-T12` |

Unknown fields are rejected. This catches typos such as `stepz` or `asserts` before a run starts.

## Assertions (API and database)

API tests need at least one assertion. Database tests need at least one assertion. Each assertion has a `source`, one operator and an optional `description`.

| Operator | Passes when | Example |
| --- | --- | --- |
| `equals` | Deep equality | `equals: 200` |
| `notEquals` | Not deep equal | `notEquals: 500` |
| `contains` | String contains text, or array contains the value | `contains: application/json` |
| `notContains` | `contains` is false | `notContains: text/html` |
| `matches` | Regular expression matches the string form | `matches: "^QA-\\d+$"` |
| `greaterThan` | Number is greater | `greaterThan: 0` |
| `greaterThanOrEqual` | Number is at least the value | `greaterThanOrEqual: 1` |
| `lessThan` | Number is lower | `lessThan: 1500` |
| `lessThanOrEqual` | Number is at most the value | `lessThanOrEqual: 1500` |
| `hasLength` | String or array length equals the number | `hasLength: 5` |
| `exists` | Value exists (`true`) or is missing/null (`false`) | `exists: false` |

Use exactly one operator per assertion. A failed assertion records the source, expected value and actual value. Comparisons that need numbers fail safely when the value is not a number.

`source` uses dot paths and square-bracket indexes:

- `status`
- `json.items[0].name`
- `json.total`
- `headers.content-type`
- `durationMs`
- database: `rows[0].count`, `rowCount`, `first`

## API tests

```yaml
- id: API-201
  name: Create order returns 201
  type: api
  tags: [regression]
  severity: major
  request:
    method: POST
    path: /orders
    headers:
      Authorization: "Bearer ${API_TOKEN}"
      X-Correlation-Id: "probe-${RUN_ID:-local}"
    query:
      dryRun: true
    json:
      productId: 3
      quantity: 2
  assert:
    - source: status
      equals: 201
    - source: json.id
      exists: true
    - source: durationMs
      lessThan: 2000
```

### Request fields

| Field | Notes |
| --- | --- |
| `method` | Default `GET` |
| `path` | Required. Joined after `targets.api.baseUrl`. An absolute `http(s)://` URL is used as-is |
| `headers` | Merged over `targets.api.headers`. Header names are case-insensitive; a test header replaces the target header |
| `query` | Appended as query string parameters. Values may be strings, numbers or booleans |
| `json` | Sent as a JSON body. Adds `Content-Type: application/json` unless you set one |
| `body` | Raw string body. Do not use both `json` and `body` |

`targets.api.baseUrl` can include a path prefix, for example `https://staging.example.com/api`. `path: /health` then calls `https://staging.example.com/api/health`.

### Context available to assertions

| Source | Value |
| --- | --- |
| `status` | HTTP status code |
| `json` | Parsed JSON body, when the response content type includes `json` |
| `text` | Raw response text |
| `headers` | Response headers, lower-case names, for example `headers.content-type` |
| `durationMs` | Time from request start to response headers/body read, rounded |

A network error or timeout makes the test status `error`. A response with a JSON content type but an invalid JSON body is also an error. Assertion failures make the status `failed`.

Request headers and bodies are not stored in reports, but expected values in assertions are. Do not assert on real passwords or tokens.

## Database tests

```yaml
- id: DB-201
  name: Exactly three open orders exist for the test customer
  type: db
  tags: [regression]
  severity: major
  connection: main
  query: >
    SELECT COUNT(*) AS open_orders
    FROM orders
    WHERE customer_id = ? AND status = 'OPEN'
  params: [42]
  assert:
    - source: rows[0].open_orders
      equals: 3
```

- `connection` defaults to `main` and must exist under `targets.db.connections`.
- `params` is passed to the driver as query parameters. Use `?` placeholders for SQLite and MySQL, and `$1`, `$2`, ... for PostgreSQL.
- The query should be read-only. Use a database account with read-only rights where possible.
- SQLite files are opened read-only. Relative SQLite paths are resolved from the folder that holds the config file.
- Context: `rows` (array of row objects), `rowCount` and `first` (same as `rows[0]`).

Supported drivers are configured like this:

```yaml
targets:
  db:
    connections:
      main:
        driver: sqlite
        url: ./data/app.sqlite
      reporting:
        driver: postgres
        url: "${REPORTING_DATABASE_URL}"
        ssl: false
      mysql_main:
        driver: mysql
        url: "${MYSQL_URL}"
        ssl: true
```

A database target that is absent skips database tests. A connection name that is missing from the config makes the test an `error`.

## Web tests (Playwright)

```yaml
- id: WEB-201
  name: Search finds the desk lamp
  type: web
  tags: [smoke, regression]
  severity: major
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
      contains: /dashboard
    - action: fill
      selector: "[data-testid='search-input']"
      value: lamp
    - action: click
      selector: "[data-testid='search-button']"
    - action: expectCount
      selector: "[data-testid='product-row']"
      equals: 1
    - action: expectText
      selector: "[data-testid='product-row']"
      contains: Cedar Desk Lamp
    - action: screenshot
      name: search-lamp
```

### Web steps

Every step can include `timeoutMs` unless noted. Steps run in order and stop at the first failure. Selectors use standard CSS. When a selector matches several elements, actions use the first match; `expectCount` counts all matches.

| `action` | Fields | What it does |
| --- | --- | --- |
| `goto` | `url` | Opens the URL. Relative URLs use `targets.web.baseUrl` |
| `click` | `selector` | Clicks the first matching element after Playwright actionability checks |
| `fill` | `selector`, `value` | Clears the field and types the value |
| `press` | `selector`, `key` | Presses a key, for example `Enter` |
| `select` | `selector`, `value` | Selects an option in a `<select>` |
| `waitFor` | `selector` | Waits until the element is visible |
| `expectVisible` | `selector` | Fails unless the element becomes visible before the timeout |
| `expectHidden` | `selector` | Fails unless the element is hidden or absent |
| `expectText` | `selector`, plus one of `equals`, `contains`, `matches` | Checks the element's visible text, trimmed |
| `expectValue` | `selector`, plus one of `equals`, `contains`, `matches` | Checks an input's value, trimmed |
| `expectUrl` | one of `equals`, `contains`, `matches` | Polls `page.url()` until it matches |
| `expectCount` | `selector`, `equals` | Polls the number of matching elements until it equals the number |
| `screenshot` | `name` (optional), `fullPage` (optional) | Saves a screenshot into the run's `screenshots/` folder |
| `wait` | `ms` | Waits a fixed time. Prefer `expectVisible` or `expectCount` |

Notes:

- Each test gets a new browser context (cookies and storage are isolated). `targets.web.storageState` can point to a saved Playwright storage state file, resolved from the config folder.
- `targets.web.screenshot` controls automatic screenshots: `on-failure` (default), `always` or `never`. An explicit `screenshot` step always runs.
- On a failed step, Playwright's error is stored, an automatic screenshot is taken unless screenshots are `never`, and the remaining steps are skipped. Any earlier passing steps stay in the report.
- Filled values are never written to step names. They can still appear in a page's actual text if the application echoes them. Do not use production secrets as test data.
- `expectText` trims both the expected and actual text for `equals`; `contains` and `matches` use the trimmed actual text.
- `targets.web.browser` can be `chromium` (default), `firefox` or `webkit`. Install the matching browser with `npx playwright install firefox` or `npx playwright install webkit`.

## Mobile tests (Appium 2)

Mobile tests are skipped when `targets.mobile` is absent. Enable it with an Appium 2 server and a device, emulator, simulator or device cloud.

```yaml
# probepilot.config.yaml
targets:
  mobile:
    serverUrl: "http://127.0.0.1:4723"
    timeoutMs: 15000
    screenshot: on-failure
    capabilities:
      platformName: Android
      appium:automationName: UiAutomator2
      appium:deviceName: Android Emulator
      appium:app: "./apps/app-debug.apk"
```

```yaml
- id: MOB-201
  name: Sign in on Android
  type: mobile
  tags: [regression]
  severity: critical
  steps:
    - action: expectVisible
      using: accessibility id
      value: login_title
    - action: sendKeys
      using: id
      value: email_input
      text: "${MOBILE_EMAIL}"
    - action: sendKeys
      using: id
      value: password_input
      text: "${MOBILE_PASSWORD}"
    - action: click
      using: id
      value: login_button
    - action: expectText
      using: id
      value: inventory_title
      equals: Product inventory
    - action: screenshot
      name: inventory
```

### Mobile step fields

Locator steps take `using` and `value`. `timeoutMs` is optional on every locator step.

| `action` | Extra fields | What it does |
| --- | --- | --- |
| `click` | — | Finds the element and clicks it |
| `sendKeys` | `text`, `clear` (optional) | Finds the element, optionally clears it, then types `text` |
| `expectVisible` | — | Waits until the element can be found |
| `expectText` | one of `equals`, `contains`, `matches` | Finds the element and checks its `text` |
| `expectAttribute` | `name`, plus one of `equals`, `contains`, `matches` | Finds the element and checks the named attribute |
| `screenshot` | `name` (optional) | Saves a PNG into the run's `screenshots/` folder |
| `back` | — | Presses the device back button |
| `wait` | `ms` | Waits a fixed time |

`using` is passed to Appium as the locator strategy. Common values are `id`, `accessibility id`, `xpath`, `class name`, `-android uiautomator` and `-ios predicate string`.

How it works:

- ProbePilot calls the Appium WebDriver API directly. It does not need the Appium client library.
- A new Appium session is created for each test with `capabilities.alwaysMatch = targets.mobile.capabilities`.
- Element lookup retries `no such element` errors until the step timeout. The implicit wait is not changed.
- The session is deleted at the end of the test, including failed tests.
- A failed step takes an automatic screenshot unless `targets.mobile.screenshot` is `never`.
- `appium:app` is sent exactly as configured. Make sure the path is valid on the machine that runs Appium, not necessarily the machine that runs ProbePilot.
- Typed text is not written to step names or reports.

The bundled `examples/tests/mobile.yaml` is a template. Its ids (`login_title`, `email_input`, ...) are examples. Replace them with the ids in your app. Verify the flow on a real device or emulator before you rely on it. The ProbePilot test suite checks this runner against a fake Appium server, but that is not proof that your app matches the template.
