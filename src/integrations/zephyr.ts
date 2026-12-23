import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../core/errors.js';
import type {
  RunResult,
  SyncAction,
  TestCase,
  TestResult,
  ZephyrConfig,
  ZephyrSyncSummary,
} from '../core/types.js';

interface ZephyrCaseCacheEntry {
  testCaseKey: string;
  name?: string;
  updatedAt: string;
}

type ZephyrCaseCache = Record<string, ZephyrCaseCacheEntry>;

export interface ZephyrSyncOptions {
  run: RunResult;
  tests: TestCase[];
  zephyr: ZephyrConfig;
  projectName: string;
  rootDir: string;
  fetchImpl?: typeof fetch;
}

export interface TestCycleInput {
  projectKey: string;
  name: string;
  description?: string;
  folderId?: number;
}

export interface TestCaseInput {
  projectKey: string;
  name: string;
  objective?: string;
  labels?: string[];
  folderId?: number;
}

export interface TestExecutionInput {
  projectKey: string;
  testCaseKey: string;
  testCycleKey: string;
  statusName: string;
  actualEndDate: string;
  executionTime: number;
  comment?: string;
}

export class ZephyrClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    baseUrl: string,
    private readonly apiToken: string,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  async createTestCycle(input: TestCycleInput): Promise<{ key: string; id?: string }> {
    return this.expectKey(await this.request('POST', '/testcycles', stripUndefined(input)), 'test cycle');
  }

  async createTestCase(input: TestCaseInput): Promise<{ key: string; id?: string }> {
    return this.expectKey(await this.request('POST', '/testcases', stripUndefined(input)), 'test case');
  }

  async createTestExecution(input: TestExecutionInput): Promise<{ key?: string; id?: string }> {
    const response = (await this.request('POST', '/testexecutions', stripUndefined(input))) as
      | { key?: unknown; id?: unknown }
      | undefined;
    return {
      key: typeof response?.key === 'string' ? response.key : undefined,
      id: response?.id !== undefined ? String(response.id) : undefined,
    };
  }

  private expectKey(response: unknown, entity: string): { key: string; id?: string } {
    const record = response as { key?: unknown; id?: unknown } | undefined;
    if (!record || typeof record.key !== 'string' || record.key.length === 0) {
      throw new Error(`Zephyr created a ${entity} but did not return a key.`);
    }
    return { key: record.key, id: record.id !== undefined ? String(record.id) : undefined };
  }

  private async request(method: string, endpoint: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
        method,
        headers: {
          authorization: `Bearer ${this.apiToken}`,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`Cannot reach Zephyr at ${this.baseUrl}: ${errorMessage(error)}`);
    }

    const text = await response.text();
    let parsed: unknown;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
    }
    if (!response.ok) {
      throw new Error(`Zephyr API returned HTTP ${response.status}: ${extractZephyrError(parsed, text)}`);
    }
    return parsed ?? {};
  }
}

export function renderCycleName(
  template: string | undefined,
  context: { project: string; suite?: string; runId: string; date: string },
): string {
  const suite = context.suite ?? 'all tests';
  if (!template) return `${context.project} ${suite} ${context.runId}`;
  return template.replace(/\{\{\s*(project|suite|runId|date)\s*\}\}/g, (_match, key: string) => {
    switch (key) {
      case 'project':
        return context.project;
      case 'suite':
        return suite;
      case 'runId':
        return context.runId;
      case 'date':
        return context.date;
      default:
        return '';
    }
  });
}

export async function syncZephyr(options: ZephyrSyncOptions): Promise<ZephyrSyncSummary> {
  const { run, tests, zephyr, projectName, rootDir } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const items: SyncAction[] = [];
  const summary: ZephyrSyncSummary = {
    executed: 0,
    testCasesCreated: 0,
    planned: 0,
    failed: 0,
    items,
  };
  if (!zephyr.enabled) return summary;

  const cycleName = renderCycleName(zephyr.testCycleName, {
    project: projectName,
    suite: run.suite,
    runId: run.id,
    date: run.startedAt.slice(0, 10),
  });
  summary.cycleName = cycleName;

  const testsById = new Map(tests.map((test) => [test.id, test]));
  const cache = await readCaseCache(rootDir);
  const cacheKey = (testId: string) => `${zephyr.projectKey}:${testId}`;

  if (zephyr.dryRun) {
    for (const result of run.results) {
      const test = testsById.get(result.id);
      let testCaseKey = test?.zephyr?.testCaseKey ?? cache[cacheKey(result.id)]?.testCaseKey;
      if (!testCaseKey) {
        if (zephyr.autoCreateTestCases) {
          testCaseKey = `new test case for ${result.id}`;
        } else {
          summary.failed += 1;
          items.push({
            integration: 'zephyr',
            testId: result.id,
            action: 'failed',
            message: 'No Zephyr testCaseKey is set for this test and autoCreateTestCases is off.',
          });
          continue;
        }
      }
      summary.planned += 1;
      items.push({
        integration: 'zephyr',
        testId: result.id,
        action: 'planned',
        target: testCaseKey,
        message: `Would record "${statusToZephyr(result.status, zephyr)}" for ${testCaseKey} in cycle "${cycleName}".`,
      });
    }
    return summary;
  }

  const client = new ZephyrClient(zephyr.baseUrl, zephyr.apiToken, fetchImpl);
  let cycleKey: string;
  try {
    const cycle = await client.createTestCycle({
      projectKey: zephyr.projectKey,
      name: cycleName,
      description: `Automated ProbePilot run ${run.id} (${run.suite ?? 'all tests'}, ${run.trigger}).`,
      folderId: zephyr.folderId,
    });
    cycleKey = cycle.key;
    summary.cycleKey = cycleKey;
  } catch (error) {
    summary.failed += 1;
    items.push({
      integration: 'zephyr',
      action: 'failed',
      message: `Could not create test cycle: ${errorMessage(error)}`,
    });
    return summary;
  }

  for (const result of run.results) {
    const test = testsById.get(result.id);
    let testCaseKey = test?.zephyr?.testCaseKey ?? cache[cacheKey(result.id)]?.testCaseKey;

    if (!testCaseKey) {
      if (!zephyr.autoCreateTestCases) {
        summary.failed += 1;
        items.push({
          integration: 'zephyr',
          testId: result.id,
          action: 'failed',
          message: 'No Zephyr testCaseKey is set for this test and autoCreateTestCases is off.',
        });
        continue;
      }
      try {
        const created = await client.createTestCase({
          projectKey: zephyr.projectKey,
          name: `[${result.id}] ${result.name}`,
          objective: test?.description ?? `Automated ${result.type} test run by ProbePilot.`,
          labels: zephyr.labels.length > 0 ? zephyr.labels : undefined,
          folderId: zephyr.folderId,
        });
        testCaseKey = created.key;
        summary.testCasesCreated += 1;
        cache[cacheKey(result.id)] = {
          testCaseKey,
          name: result.name,
          updatedAt: new Date().toISOString(),
        };
        await writeCaseCache(rootDir, cache);
        items.push({
          integration: 'zephyr',
          testId: result.id,
          action: 'test-case-created',
          target: testCaseKey,
          message: `Created Zephyr test case ${testCaseKey}.`,
        });
      } catch (error) {
        summary.failed += 1;
        items.push({
          integration: 'zephyr',
          testId: result.id,
          action: 'failed',
          message: `Could not create Zephyr test case: ${errorMessage(error)}`,
        });
        continue;
      }
    }

    const statusName = statusToZephyr(result.status, zephyr);
    try {
      const execution = await client.createTestExecution({
        projectKey: zephyr.projectKey,
        testCaseKey,
        testCycleKey: cycleKey,
        statusName,
        actualEndDate: formatZephyrDate(result.finishedAt),
        executionTime: Math.max(0, Math.round(result.durationMs)),
        comment: buildZephyrComment(run, result),
      });
      summary.executed += 1;
      items.push({
        integration: 'zephyr',
        testId: result.id,
        action: 'execution',
        target: execution.key ?? cycleKey,
        message: `Recorded "${statusName}" for ${testCaseKey} in ${cycleKey}${execution.key ? ` (${execution.key})` : ''}.`,
      });
    } catch (error) {
      summary.failed += 1;
      items.push({
        integration: 'zephyr',
        testId: result.id,
        action: 'failed',
        target: testCaseKey,
        message: `Could not record result for ${testCaseKey}: ${errorMessage(error)}`,
      });
    }
  }

  return summary;
}

function statusToZephyr(status: TestResult['status'], zephyr: ZephyrConfig): string {
  if (status === 'passed') return zephyr.statuses.passed;
  if (status === 'skipped') return zephyr.statuses.skipped;
  return zephyr.statuses.failed;
}

function buildZephyrComment(run: RunResult, result: TestResult): string {
  const header = `ProbePilot run ${run.id} (${run.suite ?? 'all tests'}, ${run.trigger}).`;
  if (result.status === 'passed') {
    return `${header} Passed in ${result.durationMs} ms.`;
  }
  if (result.status === 'skipped') {
    return `${header} Skipped: ${result.skipReason ?? 'No reason recorded.'}`;
  }
  const failedAssertions = result.assertions
    .filter((assertion) => !assertion.passed)
    .map((assertion) => `${assertion.description}: expected ${assertion.expected}, got ${assertion.actual}`);
  const details = [result.error ?? `Status: ${result.status}`, ...failedAssertions].filter(Boolean).join(' | ');
  const comment = `${header} ${details}`;
  return comment.length > 1800 ? `${comment.slice(0, 1797)}...` : comment;
}

function formatZephyrDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function stripUndefined<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as Partial<T>;
}

function extractZephyrError(parsed: unknown, rawText: string): string {
  if (parsed && typeof parsed === 'object') {
    const record = parsed as { message?: unknown; errorCode?: unknown; status?: unknown };
    const parts: string[] = [];
    if (record.message) parts.push(String(record.message));
    if (record.errorCode && !record.message) parts.push(`code ${String(record.errorCode)}`);
    if (parts.length > 0) return parts.join('; ');
  }
  return rawText.replace(/\s+/g, ' ').trim().slice(0, 300) || 'No error details.';
}

function cachePath(rootDir: string): string {
  return path.join(rootDir, '.probepilot', 'zephyr-testcases.json');
}

async function readCaseCache(rootDir: string): Promise<ZephyrCaseCache> {
  try {
    const parsed: unknown = JSON.parse(await readFile(cachePath(rootDir), 'utf8'));
    return parsed && typeof parsed === 'object' ? (parsed as ZephyrCaseCache) : {};
  } catch {
    return {};
  }
}

async function writeCaseCache(rootDir: string, cache: ZephyrCaseCache): Promise<void> {
  const target = cachePath(rootDir);
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(cache, null, 2)}\n`, 'utf8');
  await rename(temporary, target);
}
