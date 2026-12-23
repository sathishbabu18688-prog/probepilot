import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { syncRun } from '../src/integrations/sync.js';
import { syncJira, testLabel } from '../src/integrations/jira.js';
import { syncZephyr } from '../src/integrations/zephyr.js';
import {
  baseJira,
  baseZephyr,
  createConfig,
  makeResult,
  makeRunResult,
  makeTempRoot,
  makeTest,
  startFakeServer,
  type CapturedRequest,
  type FakeResponse,
  type FakeServer,
} from './helpers.js';

let server: FakeServer | undefined;

afterEach(async () => {
  if (server) await server.close();
  server = undefined;
});

function failedApi(overrides: Record<string, unknown> = {}) {
  return makeResult({
    id: 'API-001',
    name: 'Health endpoint returns 200',
    type: 'api',
    severity: 'critical',
    status: 'failed',
    error: 'Assertion failed: HTTP status is 200. Expected status equals 200, got 500.',
    assertions: [
      { description: 'HTTP status is 200', passed: false, expected: 'status equals 200', actual: '500' },
    ],
    ...overrides,
  });
}

function failedWeb() {
  return makeResult({
    id: 'WEB-002',
    name: 'Search narrows the inventory',
    type: 'web',
    severity: 'major',
    status: 'failed',
    error: 'Step 6 (expectText) failed: Expected text to equal "Showing 1 of 5 products", got "Showing 5 of 5 products".',
  });
}

describe('Jira bug reporting', () => {
  it('creates a bug for a new failure and comments on an existing open bug', async () => {
    server = await startFakeServer((request: CapturedRequest): FakeResponse => {
      if (request.method === 'POST' && request.path === '/rest/api/3/search/jql') {
        const jql = String((request.body as { jql?: string }).jql ?? '');
        if (jql.includes('probepilot-test-web-002')) {
          return { status: 200, body: { issues: [{ key: 'QA-100' }] } };
        }
        return { status: 200, body: { issues: [] } };
      }
      if (request.method === 'POST' && request.path === '/rest/api/3/issue') {
        return { status: 201, body: { id: '101', key: 'QA-101', self: 'https://jira.example/rest/api/3/issue/101' } };
      }
      if (request.method === 'POST' && request.path === '/rest/api/3/issue/QA-100/comment') {
        return { status: 201, body: { id: 'comment-1' } };
      }
      return { status: 404, body: { errorMessages: ['not found'] } };
    });

    const run = makeRunResult([failedApi(), failedWeb()]);
    const jira = {
      ...baseJira,
      enabled: true,
      baseUrl: server.url,
      email: 'qa@example.com',
      apiToken: 'jira-secret-token',
      projectKey: 'QA',
      labels: ['automated', 'probepilot', 'has space!'],
    };

    const summary = await syncJira(run, jira);

    expect(summary.created).toBe(1);
    expect(summary.commented).toBe(1);
    expect(summary.failed).toBe(0);
    expect(summary.planned).toBe(0);
    expect(summary.items.map((item) => `${item.testId}:${item.action}:${item.target}`)).toEqual([
      'API-001:created:QA-101',
      'WEB-002:commented:QA-100',
    ]);
    expect(summary.items[0].message).toContain('/browse/QA-101');

    const searches = server.requests.filter((request) => request.path === '/rest/api/3/search/jql');
    expect(searches).toHaveLength(2);
    expect(searches[0].headers.authorization).toBe(
      `Basic ${Buffer.from('qa@example.com:jira-secret-token').toString('base64')}`,
    );
    const firstJql = String((searches[0].body as { jql: string }).jql);
    expect(firstJql).toContain('project = "QA"');
    expect(firstJql).toContain('labels = "probepilot-test-api-001"');
    expect(firstJql).toContain('statusCategory != Done');

    expect(testLabel('API 001 / weird__id')).toBe('probepilot-test-api-001-weird-id');

    const create = server.requests.find((request) => request.path === '/rest/api/3/issue');
    const fields = (create?.body as { fields: Record<string, any> }).fields;
    expect(fields.project).toEqual({ key: 'QA' });
    expect(fields.issuetype).toEqual({ name: 'Bug' });
    expect(fields.summary).toBe('[ProbePilot] API-001: Health endpoint returns 200');
    expect(fields.labels).toEqual(expect.arrayContaining(['probepilot', 'probepilot-test-api-001', 'severity-critical', 'automated']));
    expect(fields.labels).toContain('has-space');
    expect(fields.description.type).toBe('doc');
    expect(fields.description.version).toBe(1);
    const description = JSON.stringify(fields.description);
    expect(description).toContain('ProbePilot found this failure in automated run 20261221-100000-abc123');
    expect(description).toContain('got 500');
    expect(description).toContain('Run details');

    const comment = server.requests.find((request) => request.path === '/rest/api/3/issue/QA-100/comment');
    expect((comment?.body as { body: { type: string } }).body.type).toBe('doc');
    expect(JSON.stringify(comment?.body)).toContain('This failure happened again in ProbePilot run 20261221-100000-abc123');
  });

  it('plans bugs in dry-run mode without any network call', async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error('dry run must not call the network');
    };
    const run = makeRunResult([failedApi(), failedWeb()]);
    const jira = {
      ...baseJira,
      enabled: true,
      dryRun: true,
      baseUrl: '',
      email: '',
      apiToken: '',
      projectKey: 'QA',
    };
    const summary = await syncJira(run, jira, fetchImpl);
    expect(calls).toBe(0);
    expect(summary).toMatchObject({ created: 0, commented: 0, planned: 2, failed: 0 });
    expect(summary.items[0].action).toBe('planned');
    expect(summary.items[0].message).toContain('Would create: [ProbePilot] API-001');
    expect(summary.items[0].message).toContain('severity-critical');
  });

  it('skips failures below the configured severity and returns no actions', async () => {
    server = await startFakeServer(() => ({ status: 500, body: { error: 'should not be called' } }));
    const run = makeRunResult([failedWeb()]);
    const jira = {
      ...baseJira,
      enabled: true,
      baseUrl: server.url,
      email: 'qa@example.com',
      apiToken: 'token',
      projectKey: 'QA',
      severities: ['blocker' as const],
    };
    const summary = await syncJira(run, jira);
    expect(summary).toMatchObject({ created: 0, commented: 0, planned: 0, failed: 0 });
    expect(server.requests).toHaveLength(0);
  });

  it('reports a Jira API error on the failed test and continues with the next one', async () => {
    server = await startFakeServer((request) => {
      if (request.method === 'POST' && request.path === '/rest/api/3/search/jql') {
        return { status: 200, body: { issues: [] } };
      }
      if (request.method === 'POST' && request.path === '/rest/api/3/issue') {
        const summary = String((request.body as { fields: { summary: string } }).fields.summary);
        if (summary.includes('API-001')) {
          return { status: 400, body: { errorMessages: ['Issue type is required'], errors: { issuetype: 'not on the create screen' } } };
        }
        return { status: 201, body: { key: 'QA-102' } };
      }
      return { status: 404, body: {} };
    });
    const jira = {
      ...baseJira,
      enabled: true,
      baseUrl: server.url,
      email: 'qa@example.com',
      apiToken: 'token',
      projectKey: 'QA',
      dedupe: false,
    };
    const summary = await syncJira(makeRunResult([failedApi(), failedWeb()]), jira);
    expect(summary.failed).toBe(1);
    expect(summary.created).toBe(1);
    expect(summary.items[0].action).toBe('failed');
    expect(summary.items[0].message).toContain('Jira API returned HTTP 400');
    expect(summary.items[0].message).toContain('Issue type is required');
    expect(summary.items[1]).toMatchObject({ testId: 'WEB-002', action: 'created', target: 'QA-102' });
  });

  it('does not create a bug when dedupe search fails, to avoid duplicates', async () => {
    server = await startFakeServer(() => ({ status: 403, body: { errorMessages: ['You do not have permission to search issues.'] } }));
    const jira = {
      ...baseJira,
      enabled: true,
      baseUrl: server.url,
      email: 'qa@example.com',
      apiToken: 'token',
      projectKey: 'QA',
      dedupe: true,
    };
    const summary = await syncJira(makeRunResult([failedApi()]), jira);
    expect(summary.failed).toBe(1);
    expect(summary.created).toBe(0);
    expect(summary.items[0].message).toContain('HTTP 403');
    expect(server.requests.some((request) => request.path === '/rest/api/3/issue')).toBe(false);
  });
});

describe('Zephyr Scale result sync', () => {
  function zephyrTests() {
    return [
      makeTest({ id: 'API-001', name: 'API health is up', type: 'api', description: 'Checks the health endpoint.' }),
      makeTest({ id: 'WEB-002', name: 'Search works', type: 'web', zephyr: { testCaseKey: 'QA-T9' } }),
      makeTest({ id: 'MOB-001', name: 'Mobile login', type: 'mobile', zephyr: { testCaseKey: 'QA-T10' } }),
    ];
  }

  function zephyrResults() {
    return [
      makeResult({ id: 'API-001', name: 'API health is up', type: 'api', status: 'passed', durationMs: 120 }),
      failedWeb(),
      makeResult({
        id: 'MOB-001',
        name: 'Mobile login',
        type: 'mobile',
        status: 'skipped',
        durationMs: 0,
        skipReason: 'No mobile target is configured.',
      }),
    ];
  }

  function fakeZephyr(): FakeServer {
    let executions = 0;
    return startFakeServer((request): FakeResponse => {
      if (request.method === 'POST' && request.path === '/v2/testcycles') {
        return { status: 201, body: { key: 'QA-R7', id: '7' } };
      }
      if (request.method === 'POST' && request.path === '/v2/testcases') {
        return { status: 201, body: { key: 'QA-T42', id: '42' } };
      }
      if (request.method === 'POST' && request.path === '/v2/testexecutions') {
        executions += 1;
        return { status: 201, body: { key: `QA-E${executions}`, id: String(executions) } };
      }
      return { status: 404, body: { message: 'not found' } };
    });
  }

  it('creates a cycle and test case, posts executions, maps statuses, and reuses the cached test case', async () => {
    server = await fakeZephyr();
    const rootDir = await makeTempRoot();
    const zephyr = {
      ...baseZephyr,
      enabled: true,
      baseUrl: `${server.url}/v2`,
      apiToken: 'zephyr-secret-token',
      projectKey: 'QA',
      autoCreateTestCases: true,
      testCycleName: 'Nightly {{suite}} {{date}}',
      folderId: 5,
      labels: ['probepilot', 'automated'],
    };

    const first = await syncZephyr({
      run: makeRunResult(zephyrResults()),
      tests: zephyrTests(),
      zephyr,
      projectName: 'unit-project',
      rootDir,
    });

    expect(first.cycleKey).toBe('QA-R7');
    expect(first.cycleName).toBe('Nightly regression 2026-12-21');
    expect(first.executed).toBe(3);
    expect(first.testCasesCreated).toBe(1);
    expect(first.failed).toBe(0);
    expect(first.items.map((item) => item.action)).toEqual(['test-case-created', 'execution', 'execution', 'execution']);

    expect(server.requests[0].headers.authorization).toBe('Bearer zephyr-secret-token');
    const cycleBody = server.requests[0].body as Record<string, unknown>;
    expect(cycleBody).toMatchObject({
      projectKey: 'QA',
      name: 'Nightly regression 2026-12-21',
      folderId: 5,
    });
    expect(String(cycleBody.description)).toContain('20261221-100000-abc123');

    const testCaseRequest = server.requests.find((request) => request.path === '/v2/testcases');
    expect(testCaseRequest?.body).toEqual({
      projectKey: 'QA',
      name: '[API-001] API health is up',
      objective: 'Checks the health endpoint.',
      labels: ['probepilot', 'automated'],
      folderId: 5,
    });

    const executionRequests = server.requests.filter((request) => request.path === '/v2/testexecutions');
    expect(executionRequests).toHaveLength(3);
    const [passedBody, failedBody, skippedBody] = executionRequests.map((request) => request.body as Record<string, any>);
    expect(passedBody).toMatchObject({
      projectKey: 'QA',
      testCaseKey: 'QA-T42',
      testCycleKey: 'QA-R7',
      statusName: 'Pass',
      executionTime: 120,
    });
    expect(passedBody.actualEndDate).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(passedBody.comment).toContain('Passed in 120 ms');
    expect(failedBody).toMatchObject({ testCaseKey: 'QA-T9', statusName: 'Fail' });
    expect(failedBody.comment).toContain('Step 6 (expectText) failed');
    expect(skippedBody).toMatchObject({ testCaseKey: 'QA-T10', statusName: 'Not Executed' });
    expect(skippedBody.comment).toContain('Skipped: No mobile target is configured.');

    const cacheFile = path.join(rootDir, '.probepilot', 'zephyr-testcases.json');
    expect(existsSync(cacheFile)).toBe(true);
    const cache = JSON.parse(await readFile(cacheFile, 'utf8'));
    expect(cache['QA:API-001'].testCaseKey).toBe('QA-T42');

    server.requests.length = 0;
    const second = await syncZephyr({
      run: makeRunResult(zephyrResults(), { id: '20261222-100000-def456', startedAt: '2026-12-22T09:59:55.000Z' }),
      tests: zephyrTests(),
      zephyr,
      projectName: 'unit-project',
      rootDir,
    });
    expect(second.cycleKey).toBe('QA-R7');
    expect(second.testCasesCreated).toBe(0);
    expect(second.executed).toBe(3);
    expect(server.requests.filter((request) => request.path === '/v2/testcases')).toHaveLength(0);
    expect(server.requests.filter((request) => request.path === '/v2/testexecutions')).toHaveLength(3);
  });

  it('builds the full plan in dry-run mode without network calls or cache writes', async () => {
    const rootDir = await makeTempRoot();
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error('dry run must not call the network');
    };
    const zephyr = {
      ...baseZephyr,
      enabled: true,
      dryRun: true,
      baseUrl: '',
      apiToken: '',
      projectKey: 'QA',
      autoCreateTestCases: true,
    };
    const summary = await syncZephyr({
      run: makeRunResult(zephyrResults()),
      tests: zephyrTests(),
      zephyr,
      projectName: 'unit-project',
      rootDir,
      fetchImpl,
    });
    expect(calls).toBe(0);
    expect(summary.cycleKey).toBeUndefined();
    expect(summary.cycleName).toBe('unit-project regression 20261221-100000-abc123');
    expect(summary.planned).toBe(3);
    expect(summary.failed).toBe(0);
    expect(summary.items[0].message).toContain('new test case for API-001');
    expect(summary.items[1].target).toBe('QA-T9');
    expect(existsSync(path.join(rootDir, '.probepilot', 'zephyr-testcases.json'))).toBe(false);
  });

  it('stops before executions when the test cycle cannot be created', async () => {
    server = await startFakeServer(() => ({ status: 401, body: { message: 'Invalid access token' } }));
    const rootDir = await makeTempRoot();
    const zephyr = {
      ...baseZephyr,
      enabled: true,
      baseUrl: `${server.url}/v2`,
      apiToken: 'bad-token',
      projectKey: 'QA',
    };
    const summary = await syncZephyr({
      run: makeRunResult(zephyrResults()),
      tests: zephyrTests(),
      zephyr,
      projectName: 'unit-project',
      rootDir,
    });
    expect(summary.failed).toBe(1);
    expect(summary.cycleKey).toBeUndefined();
    expect(summary.executed).toBe(0);
    expect(summary.items[0].message).toContain('Could not create test cycle');
    expect(summary.items[0].message).toContain('Invalid access token');
    expect(server.requests).toHaveLength(1);
  });

  it('marks a missing mapping as failed when autoCreateTestCases is off', async () => {
    server = await fakeZephyr();
    const rootDir = await makeTempRoot();
    const zephyr = {
      ...baseZephyr,
      enabled: true,
      baseUrl: `${server.url}/v2`,
      apiToken: 'token',
      projectKey: 'QA',
      autoCreateTestCases: false,
    };
    const summary = await syncZephyr({
      run: makeRunResult([makeResult({ id: 'API-999', name: 'Unmapped test', type: 'api', status: 'passed' })]),
      tests: [makeTest({ id: 'API-999', name: 'Unmapped test', type: 'api' })],
      zephyr,
      projectName: 'unit-project',
      rootDir,
    });
    expect(summary.cycleKey).toBe('QA-R7');
    expect(summary.executed).toBe(0);
    expect(summary.failed).toBe(1);
    expect(summary.items.at(-1)?.message).toContain('No Zephyr testCaseKey');
    expect(server.requests.some((request) => request.path === '/v2/testcases')).toBe(false);
  });
});

describe('combined syncRun', () => {
  it('plans both integrations in dry-run mode and never calls the network', async () => {
    const rootDir = await makeTempRoot();
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      throw new Error('dry run must not call the network');
    };
    const config = createConfig({
      integrations: {
        sync: true,
        jira: {
          ...baseJira,
          enabled: true,
          dryRun: true,
          baseUrl: 'https://jira.invalid',
          email: 'qa@example.com',
          apiToken: 'token',
          projectKey: 'QA',
        },
        zephyr: {
          ...baseZephyr,
          enabled: true,
          dryRun: true,
          baseUrl: 'https://zephyr.invalid/v2',
          projectKey: 'QA',
        },
      },
    });
    const results = [
      failedApi(),
      makeResult({ id: 'DB-001', name: 'Products exist', type: 'db', status: 'passed' }),
    ];
    const tests = [
      makeTest({ id: 'API-001', name: 'Health endpoint returns 200', type: 'api' }),
      makeTest({ id: 'DB-001', name: 'Products exist', type: 'db' }),
    ];
    const run = makeRunResult(results);
    const sync = await syncRun({ run, tests, config, rootDir, fetchImpl });

    expect(calls).toBe(0);
    expect(sync.status).toBe('ok');
    expect(sync.dryRun).toBe(true);
    expect(sync.jira).toMatchObject({ planned: 1, created: 0, failed: 0 });
    expect(sync.zephyr).toMatchObject({ planned: 2, executed: 0, failed: 0 });
    expect(sync.actions.map((action) => `${action.integration}:${action.action}`)).toEqual([
      'jira:planned',
      'zephyr:planned',
      'zephyr:planned',
    ]);
    expect(sync.message).toContain('Jira (dry run)');
    expect(sync.message).toContain('Zephyr (dry run)');
  });

  it('returns skipped when sync is off or no integration is enabled', async () => {
    const rootDir = await makeTempRoot();
    const run = makeRunResult([failedApi()]);
    const tests = [makeTest({ id: 'API-001', name: 'Health endpoint returns 200', type: 'api' })];

    const off = await syncRun({
      run,
      tests,
      config: createConfig({ integrations: { sync: false, jira: { ...baseJira }, zephyr: { ...baseZephyr } } }),
      rootDir,
    });
    expect(off.status).toBe('skipped');
    expect(off.message).toContain('turned off');

    const none = await syncRun({
      run,
      tests,
      config: createConfig({ integrations: { sync: true, jira: { ...baseJira }, zephyr: { ...baseZephyr } } }),
      rootDir,
    });
    expect(none.status).toBe('skipped');
    expect(none.message).toContain('No reporting integration');
  });
});
