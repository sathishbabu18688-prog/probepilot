import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import type {
  JiraConfig,
  ProbeConfig,
  RunResult,
  RunSummaryCounts,
  TestCase,
  TestResult,
  ZephyrConfig,
} from '../src/core/types.js';

export const baseJira: JiraConfig = {
  enabled: false,
  dryRun: false,
  baseUrl: '',
  email: '',
  apiToken: '',
  projectKey: 'QA',
  issueType: 'Bug',
  labels: [],
  dedupe: true,
  severities: ['blocker', 'critical', 'major', 'minor', 'trivial'],
};

export const baseZephyr: ZephyrConfig = {
  enabled: false,
  dryRun: false,
  baseUrl: '',
  apiToken: '',
  projectKey: 'QA',
  autoCreateTestCases: true,
  labels: [],
  statuses: { passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' },
};

export function createConfig(overrides: Partial<ProbeConfig> = {}): ProbeConfig {
  return {
    version: 1,
    project: { name: 'unit-project' },
    testDir: 'tests',
    targets: {},
    suites: {},
    schedule: [],
    scheduler: {},
    integrations: { sync: false, jira: { ...baseJira }, zephyr: { ...baseZephyr } },
    reports: { directory: 'reports', formats: ['json', 'html', 'junit', 'markdown'] },
    ...overrides,
  };
}

export async function makeTempRoot(prefix = 'probepilot-test-'): Promise<string> {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

export async function writeTestFile(rootDir: string, relativePath: string, tests: unknown[]): Promise<void> {
  const target = path.join(rootDir, relativePath);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, YAML.stringify({ version: 1, tests }), 'utf8');
}

export function makeTest(overrides: Partial<TestCase> & Pick<TestCase, 'id' | 'name' | 'type'>): TestCase {
  return {
    tags: [],
    severity: 'major',
    sourceFile: 'tests/fake.yaml',
    ...overrides,
  };
}

export function makeResult(overrides: Partial<TestResult> & Pick<TestResult, 'id' | 'name' | 'type' | 'status'>): TestResult {
  return {
    severity: 'major',
    tags: [],
    durationMs: 25,
    startedAt: '2026-12-21T10:00:00.000Z',
    finishedAt: '2026-12-21T10:00:00.025Z',
    assertions: [],
    ...overrides,
  };
}

export function makeRunResult(results: TestResult[], overrides: Partial<RunResult> = {}): RunResult {
  const summary: RunSummaryCounts = { total: results.length, passed: 0, failed: 0, skipped: 0, error: 0 };
  for (const result of results) summary[result.status] += 1;
  return {
    id: '20261221-100000-abc123',
    project: 'unit-project',
    suite: 'regression',
    trigger: 'manual',
    startedAt: '2026-12-21T09:59:55.000Z',
    finishedAt: '2026-12-21T10:00:01.000Z',
    durationMs: 6000,
    status: summary.failed + summary.error > 0 ? 'failed' : 'passed',
    summary,
    results,
    reportFormats: ['json', 'html', 'junit', 'markdown'],
    ...overrides,
  };
}

export interface CapturedRequest {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
}

export interface FakeServer {
  url: string;
  requests: CapturedRequest[];
  close(): Promise<void>;
}

/** Small JSON HTTP server used to test the Jira, Zephyr and Appium clients. */
export async function startFakeServer(
  handler: (request: CapturedRequest) => FakeResponse | Promise<FakeResponse>,
): Promise<FakeServer> {
  const requests: CapturedRequest[] = [];
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const raw = Buffer.concat(chunks).toString('utf8');
    let body: unknown;
    if (raw) {
      try {
        body = JSON.parse(raw);
      } catch {
        body = raw;
      }
    }
    const captured: CapturedRequest = {
      method: req.method ?? 'GET',
      path: req.url ?? '/',
      headers: req.headers,
      body,
    };
    requests.push(captured);
    try {
      const output = await handler(captured);
      res.statusCode = output.status ?? 200;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(output.body ?? {}));
    } catch (error) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
