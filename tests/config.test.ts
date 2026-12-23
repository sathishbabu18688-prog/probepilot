import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, loadTests } from '../src/config/load.js';
import { ConfigError } from '../src/core/errors.js';

async function tempDir(): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), 'probepilot-config-'));
}

const minimalYaml = `
version: 1
project:
  name: config-test
targets: {}
integrations:
  sync: "\${SYNC_ENABLED:-true}"
  jira:
    enabled: "\${JIRA_ENABLED:-false}"
    dryRun: "\${JIRA_DRY_RUN:-false}"
    baseUrl: "\${JIRA_BASE_URL:-}"
    email: "\${JIRA_EMAIL:-}"
    apiToken: "\${JIRA_API_TOKEN:-}"
    projectKey: "\${JIRA_PROJECT_KEY:-QA}"
  zephyr:
    enabled: "\${ZEPHYR_ENABLED:-false}"
    dryRun: "\${ZEPHYR_DRY_RUN:-false}"
    baseUrl: "\${ZEPHYR_BASE_URL:-https://api.zephyrscale.smartbear.com/v2}"
    apiToken: "\${ZEPHYR_API_TOKEN:-}"
    projectKey: "\${ZEPHYR_PROJECT_KEY:-QA}"
`;

describe('config loading', () => {
  it('applies defaults and converts env strings to booleans', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'probe.config.yaml');
    await writeFile(file, minimalYaml, 'utf8');

    const { config, rootDir } = await loadConfig(file, {});
    expect(rootDir).toBe(dir);
    expect(config.testDir).toBe('tests');
    expect(config.integrations.sync).toBe(true);
    expect(config.integrations.jira.enabled).toBe(false);
    expect(config.integrations.jira.issueType).toBe('Bug');
    expect(config.integrations.zephyr.enabled).toBe(false);
    expect(config.integrations.zephyr.baseUrl).toBe('https://api.zephyrscale.smartbear.com/v2');
    expect(config.integrations.zephyr.statuses).toEqual({ passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' });
    expect(config.reports.formats).toEqual(['json', 'html', 'junit', 'markdown']);
  });

  it('reads Jira settings from env, including a token that is never printed', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'probe.config.yaml');
    await writeFile(file, minimalYaml, 'utf8');
    const { config } = await loadConfig(file, {
      SYNC_ENABLED: 'false',
      JIRA_ENABLED: 'true',
      JIRA_DRY_RUN: 'false',
      JIRA_BASE_URL: 'https://example.atlassian.net',
      JIRA_EMAIL: 'qa@example.com',
      JIRA_API_TOKEN: 'super-secret-token',
      JIRA_PROJECT_KEY: 'SHOP',
    });
    expect(config.integrations.sync).toBe(false);
    expect(config.integrations.jira.enabled).toBe(true);
    expect(config.integrations.jira.projectKey).toBe('SHOP');
    expect(config.integrations.jira.apiToken).toBe('super-secret-token');
  });

  it('rejects enabled Jira without credentials unless it is a dry run', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'probe.config.yaml');
    await writeFile(file, minimalYaml, 'utf8');

    await expect(loadConfig(file, { JIRA_ENABLED: 'true', JIRA_PROJECT_KEY: 'QA' })).rejects.toThrowError(ConfigError);
    await expect(loadConfig(file, { JIRA_ENABLED: 'true', JIRA_PROJECT_KEY: 'QA' })).rejects.toThrowError(
      'JIRA_API_TOKEN',
    );

    const dry = await loadConfig(file, { JIRA_ENABLED: 'true', JIRA_DRY_RUN: 'true', JIRA_PROJECT_KEY: 'QA' });
    expect(dry.config.integrations.jira.enabled).toBe(true);
    expect(dry.config.integrations.jira.dryRun).toBe(true);
  });

  it('rejects schedules with an unknown suite or an invalid cron expression', async () => {
    const dir = await tempDir();
    const suiteFile = path.join(dir, 'suite.yaml');
    await writeFile(
      suiteFile,
      `${minimalYaml}
schedule:
  - name: nightly
    cron: "0 2 * * *"
    suite: missing
    enabled: true
`,
      'utf8',
    );
    await expect(loadConfig(suiteFile, {})).rejects.toThrowError('Suite "missing" is not defined');

    const cronFile = path.join(dir, 'cron.yaml');
    await writeFile(
      cronFile,
      `${minimalYaml}
suites:
  smoke: {}
schedule:
  - name: nightly
    cron: "not a cron"
    suite: smoke
    enabled: true
`,
      'utf8',
    );
    await expect(loadConfig(cronFile, {})).rejects.toThrowError('Invalid cron expression');
  });

  it('reports a missing config file clearly', async () => {
    await expect(loadConfig('/tmp/does-not-exist-probepilot.yaml', {})).rejects.toThrowError('Cannot read config file');
  });
});

describe('test loading', () => {
  it('loads YAML array and object forms, interpolates env values, and applies defaults', async () => {
    const dir = await tempDir();
    await mkdir(path.join(dir, 'nested'), { recursive: true });
    await writeFile(
      path.join(dir, 'array.yaml'),
      `- id: API-1
  name: Array form
  type: api
  tags: [smoke]
  request:
    path: /health
  assert:
    - source: status
      equals: 200
`,
      'utf8',
    );
    await writeFile(
      path.join(dir, 'nested', 'object.yml'),
      `version: 1
tests:
  - id: WEB-1
    name: Object form
    type: web
    steps:
      - action: goto
        url: /login
        timeoutMs: 5000
`,
      'utf8',
    );

    const loaded = await loadTests(dir, {});
    expect(loaded.files).toHaveLength(2);
    expect(loaded.tests.map((test) => test.id)).toEqual(['API-1', 'WEB-1']);
    expect(loaded.tests[0].sourceFile).toBe('array.yaml');
    expect(loaded.tests[0].severity).toBe('major');
    expect(loaded.tests[0].request?.method).toBe('GET');
    expect(loaded.tests[1].sourceFile).toBe('nested/object.yml');
  });

  it('rejects duplicate ids across files', async () => {
    const dir = await tempDir();
    const yaml = `version: 1
tests:
  - id: DUP-1
    name: Duplicate
    type: db
    query: SELECT 1
    assert:
      - source: rows[0].x
        equals: 1
`;
    await writeFile(path.join(dir, 'a.yaml'), yaml, 'utf8');
    await writeFile(path.join(dir, 'b.yaml'), yaml, 'utf8');
    await expect(loadTests(dir, {})).rejects.toThrowError('Duplicate test id "DUP-1"');
  });

  it('rejects an assertion with two operators and a test with no assertions', async () => {
    const dir = await tempDir();
    await writeFile(
      path.join(dir, 'bad-assert.yaml'),
      `version: 1
tests:
  - id: BAD-1
    name: Two operators
    type: db
    query: SELECT 1 AS x
    assert:
      - source: rows[0].x
        equals: 1
        greaterThan: 0
`,
      'utf8',
    );
    await expect(loadTests(dir, {})).rejects.toThrowError('Use exactly one operator');

    const dir2 = await tempDir();
    await writeFile(
      path.join(dir2, 'no-assert.yaml'),
      `version: 1
tests:
  - id: BAD-2
    name: No assertions
    type: db
    query: SELECT 1 AS x
`,
      'utf8',
    );
    await expect(loadTests(dir2, {})).rejects.toThrowError('Invalid test file no-assert.yaml');
    await expect(loadTests(dir2, {})).rejects.toThrowError('assert');
  });

  it('rejects unknown fields and unknown actions with a file name in the error', async () => {
    const dir = await tempDir();
    await writeFile(
      path.join(dir, 'typo.yaml'),
      `version: 1
tests:
  - id: WEB-9
    name: Typo
    type: web
    stepz:
      - action: goto
        url: /login
`,
      'utf8',
    );
    await expect(loadTests(dir, {})).rejects.toThrowError('typo.yaml');

    const dir2 = await tempDir();
    await writeFile(
      path.join(dir2, 'action.yaml'),
      `version: 1
tests:
  - id: WEB-8
    name: Unknown action
    type: web
    steps:
      - action: teleport
        selector: body
`,
      'utf8',
    );
    await expect(loadTests(dir2, {})).rejects.toThrowError('action.yaml');
  });
});
