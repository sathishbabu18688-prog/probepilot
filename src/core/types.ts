export const TEST_TYPES = ['api', 'db', 'web', 'mobile'] as const;
export type TestType = (typeof TEST_TYPES)[number];

export const SEVERITIES = ['blocker', 'critical', 'major', 'minor', 'trivial'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const REPORT_FORMATS = ['json', 'html', 'junit', 'markdown'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'error';
export type RunTrigger = 'manual' | 'schedule' | 'ci';

export interface ApiRequest {
  method: string;
  path: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean>;
  json?: unknown;
  body?: string;
}

export interface ZephyrTestLink {
  testCaseKey?: string;
}

export type Step = { action: string } & Record<string, unknown>;

export interface ZephyrConfig {
  enabled: boolean;
  dryRun: boolean;
  baseUrl: string;
  apiToken: string;
  projectKey: string;
  autoCreateTestCases: boolean;
  testCycleName?: string;
  folderId?: number;
  labels: string[];
  statuses: {
    passed: string;
    failed: string;
    skipped: string;
  };
}

export interface JiraConfig {
  enabled: boolean;
  dryRun: boolean;
  baseUrl: string;
  email: string;
  apiToken: string;
  projectKey: string;
  issueType: string;
  labels: string[];
  dedupe: boolean;
  severities: Severity[];
}

export interface JiraSyncSummary {
  created: number;
  commented: number;
  planned: number;
  failed: number;
  items: SyncAction[];
}

export interface ZephyrSyncSummary {
  cycleKey?: string;
  cycleName?: string;
  executed: number;
  testCasesCreated: number;
  planned: number;
  failed: number;
  items: SyncAction[];
}

export type SyncActionName =
  | 'created'
  | 'commented'
  | 'planned'
  | 'execution'
  | 'test-case-created'
  | 'failed'
  | 'skipped';

export interface SyncAction {
  integration: 'jira' | 'zephyr';
  testId?: string;
  action: SyncActionName;
  target?: string;
  message?: string;
}

export interface SyncResult {
  status: 'skipped' | 'ok' | 'partial' | 'failed';
  dryRun?: boolean;
  message?: string;
  warnings?: string[];
  jira?: JiraSyncSummary;
  zephyr?: ZephyrSyncSummary;
  actions: SyncAction[];
}

export interface TestCase {
  id: string;
  name: string;
  type: TestType;
  description?: string;
  tags: string[];
  severity: Severity;
  timeoutMs?: number;
  zephyr?: ZephyrTestLink;
  request?: ApiRequest;
  connection?: string;
  query?: string;
  params?: unknown[];
  steps?: Step[];
  assert?: Assertion[];
  sourceFile: string;
}

export interface Assertion {
  source?: string;
  description?: string;
  equals?: unknown;
  notEquals?: unknown;
  contains?: unknown;
  notContains?: unknown;
  matches?: string;
  greaterThan?: number;
  greaterThanOrEqual?: number;
  lessThan?: number;
  lessThanOrEqual?: number;
  hasLength?: number;
  exists?: boolean;
}

export interface AssertionResult {
  description: string;
  passed: boolean;
  expected: string;
  actual: string;
}

export interface StepResult {
  name: string;
  status: 'passed' | 'failed';
  durationMs: number;
  error?: string;
}

export interface Artifact {
  kind: 'screenshot';
  name: string;
  /** Path relative to the run report directory. Always uses forward slashes. */
  file: string;
}

export interface RunnerOutcome {
  status: TestStatus;
  assertions: AssertionResult[];
  error?: string;
  steps?: StepResult[];
  artifacts?: Artifact[];
  skipReason?: string;
}

export interface TestResult {
  id: string;
  name: string;
  type: TestType;
  severity: Severity;
  tags: string[];
  status: TestStatus;
  durationMs: number;
  startedAt: string;
  finishedAt: string;
  assertions: AssertionResult[];
  steps?: StepResult[];
  artifacts?: Artifact[];
  error?: string;
  skipReason?: string;
}

export interface RunSummaryCounts {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  error: number;
}

export interface RunResult {
  id: string;
  project: string;
  suite?: string;
  trigger: RunTrigger;
  scheduleName?: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'passed' | 'failed';
  summary: RunSummaryCounts;
  results: TestResult[];
  reportFormats: ReportFormat[];
  sync?: SyncResult;
}

export type DbDriver = 'postgres' | 'mysql' | 'sqlite';

export interface DbConnectionConfig {
  driver: DbDriver;
  url: string;
  ssl?: boolean;
}

export interface ApiTargetConfig {
  baseUrl: string;
  headers: Record<string, string>;
  timeoutMs: number;
}

export interface WebTargetConfig {
  baseUrl: string;
  browser: 'chromium' | 'firefox' | 'webkit';
  headless: boolean;
  timeoutMs: number;
  screenshot: 'on-failure' | 'always' | 'never';
  storageState?: string;
}

export interface MobileTargetConfig {
  serverUrl: string;
  capabilities: Record<string, unknown>;
  timeoutMs: number;
  screenshot: 'on-failure' | 'always' | 'never';
}

export interface SuiteConfig {
  tags?: string[];
  types?: TestType[];
  ids?: string[];
}

export interface ScheduleConfig {
  name: string;
  cron: string;
  suite: string;
  enabled: boolean;
  timezone?: string;
}

export interface ProbeConfig {
  version: 1;
  project: {
    name: string;
    description?: string;
  };
  testDir: string;
  targets: {
    api?: ApiTargetConfig;
    db?: { connections: Record<string, DbConnectionConfig> };
    web?: WebTargetConfig;
    mobile?: MobileTargetConfig;
  };
  suites: Record<string, SuiteConfig>;
  schedule: ScheduleConfig[];
  scheduler: {
    timezone?: string;
  };
  integrations: {
    sync: boolean;
    jira: JiraConfig;
    zephyr: ZephyrConfig;
  };
  reports: {
    directory: string;
    formats: ReportFormat[];
  };
}

export interface LoadedConfig {
  config: ProbeConfig;
  rootDir: string;
  configPath: string;
}

export interface LoadedTests {
  tests: TestCase[];
  files: string[];
}

export interface RunOptions {
  config: ProbeConfig;
  rootDir: string;
  env: NodeJS.ProcessEnv;
  suite?: string;
  types?: TestType[];
  tags?: string[];
  ids?: string[];
  trigger?: RunTrigger;
  scheduleName?: string;
  sync?: boolean;
  dryRunSync?: boolean;
  runId?: string;
  /** Test hook for API runner. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

export interface RunnerContext {
  runId: string;
  artifactDir: string;
  config: ProbeConfig;
  rootDir: string;
  env: NodeJS.ProcessEnv;
  fetchImpl: typeof fetch;
}
