import { errorMessage } from '../core/errors.js';
import type {
  JiraConfig,
  JiraSyncSummary,
  RunResult,
  SyncAction,
  TestResult,
} from '../core/types.js';
import { buildAdf, type AdfDocument } from './adf.js';

export interface JiraClientOptions {
  baseUrl: string;
  email: string;
  apiToken: string;
  projectKey: string;
  issueType: string;
  fetchImpl?: typeof fetch;
}

export interface JiraBugPayload {
  summary: string;
  labels: string[];
  description: AdfDocument;
}

/** Lowercase, Jira-label-safe identifier for a test id. */
export function testLabel(testId: string): string {
  const slug = testId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `probepilot-test-${slug || 'test'}`;
}

export function bugSummary(result: TestResult): string {
  const summary = `[ProbePilot] ${result.id}: ${result.name}`;
  return summary.length > 250 ? `${summary.slice(0, 247)}...` : summary;
}

export function buildJiraBugPayload(run: RunResult, result: TestResult, jira: JiraConfig): JiraBugPayload {
  const labels = unique([
    'probepilot',
    testLabel(result.id),
    `severity-${result.severity}`,
    ...jira.labels.map(sanitizeLabel).filter(Boolean),
  ]);
  const description = buildAdf(buildBugSections(run, result));
  return { summary: bugSummary(result), labels, description };
}

export function buildJiraComment(run: RunResult, result: TestResult): AdfDocument {
  return buildAdf([
    {
      paragraphs: [
        `This failure happened again in ProbePilot run ${run.id} on ${result.finishedAt}.`,
      ],
    },
    {
      heading: 'Latest failure',
      paragraphs: [truncate(result.error ?? `${result.status} with no error message.`, 3000)],
    },
    {
      heading: 'Run',
      bullets: [`Run ID: ${run.id}`, `Suite: ${run.suite ?? 'all tests'}`, `Trigger: ${triggerLabel(run)}`],
    },
  ]);
}

function buildBugSections(run: RunResult, result: TestResult) {
  const failedAssertions = result.assertions
    .filter((assertion) => !assertion.passed)
    .map((assertion) => `${assertion.description} | expected ${assertion.expected} | got ${assertion.actual}`);
  const failedSteps = (result.steps ?? [])
    .filter((step) => step.status === 'failed')
    .map((step) => `${step.name}${step.error ? `: ${step.error}` : ''}`);
  const artifactNames = (result.artifacts ?? []).map((artifact) => `${artifact.name} (${artifact.file})`);

  return [
    {
      paragraphs: [
        `ProbePilot found this failure in automated run ${run.id}. Review the evidence, fix the cause, and rerun the test before closing.`,
      ],
    },
    {
      heading: 'Failure',
      paragraphs: [truncate(result.error ?? `Test ended with status "${result.status}".`, 4000)],
      bullets: failedAssertions.slice(0, 20),
    },
    {
      heading: 'Test',
      bullets: [
        `Test ID: ${result.id}`,
        `Name: ${result.name}`,
        `Type: ${result.type}`,
        `Severity: ${result.severity}`,
        `Status: ${result.status}`,
        ...(failedSteps.length > 0 ? [`Failed steps: ${failedSteps.slice(0, 10).join(' | ')}`] : []),
        ...(artifactNames.length > 0 ? [`Local evidence: ${artifactNames.join(', ')}`] : []),
      ],
    },
    {
      heading: 'Run details',
      bullets: [
        `Run ID: ${run.id}`,
        `Project: ${run.project}`,
        `Suite: ${run.suite ?? 'all tests'}`,
        `Trigger: ${triggerLabel(run)}`,
        `Started: ${run.startedAt}`,
        `Duration: ${result.durationMs} ms`,
      ],
    },
  ];
}

export class JiraClient {
  private readonly baseUrl: string;
  private readonly authHeader: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: JiraClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.authHeader = `Basic ${Buffer.from(`${options.email}:${options.apiToken}`).toString('base64')}`;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  browseUrl(issueKey: string): string {
    return `${this.baseUrl}/browse/${issueKey}`;
  }

  async searchOpenIssue(label: string): Promise<string | null> {
    const jql = `project = "${escapeJql(this.options.projectKey)}" AND labels = "${escapeJql(label)}" AND statusCategory != Done ORDER BY created DESC`;
    const response = await this.request('POST', '/rest/api/3/search/jql', {
      jql,
      fields: ['summary', 'status'],
      maxResults: 1,
    });
    const issues = (response as { issues?: Array<{ key?: unknown }> })?.issues;
    if (Array.isArray(issues) && issues.length > 0 && issues[0]?.key) {
      return String(issues[0].key);
    }
    return null;
  }

  async createIssue(payload: JiraBugPayload): Promise<string> {
    const response = await this.request('POST', '/rest/api/3/issue', {
      fields: {
        project: { key: this.options.projectKey },
        issuetype: { name: this.options.issueType },
        summary: payload.summary,
        description: payload.description,
        labels: payload.labels,
      },
    });
    const key = (response as { key?: unknown })?.key;
    if (!key) throw new Error('Jira created an issue but did not return a key.');
    return String(key);
  }

  async addComment(issueKey: string, description: AdfDocument): Promise<void> {
    await this.request('POST', `/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`, {
      body: description,
    });
  }

  private async request(method: string, endpoint: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
        method,
        headers: {
          authorization: this.authHeader,
          accept: 'application/json',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`Cannot reach Jira at ${this.baseUrl}: ${errorMessage(error)}`);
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
      throw new Error(`Jira API returned HTTP ${response.status}: ${extractJiraError(parsed, text)}`);
    }
    return parsed;
  }
}

export async function syncJira(
  run: RunResult,
  jira: JiraConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<JiraSyncSummary> {
  const items: SyncAction[] = [];
  const summary: JiraSyncSummary = { created: 0, commented: 0, planned: 0, failed: 0, items };

  if (!jira.enabled) return summary;

  const failedResults = run.results.filter(
    (result) => (result.status === 'failed' || result.status === 'error') && jira.severities.includes(result.severity),
  );
  const client = new JiraClient({
    baseUrl: jira.baseUrl,
    email: jira.email,
    apiToken: jira.apiToken,
    projectKey: jira.projectKey,
    issueType: jira.issueType,
    fetchImpl,
  });

  for (const result of failedResults) {
    const payload = buildJiraBugPayload(run, result, jira);
    if (jira.dryRun) {
      summary.planned += 1;
      items.push({
        integration: 'jira',
        testId: result.id,
        action: 'planned',
        message: `Would create: ${payload.summary} [labels: ${payload.labels.join(', ')}]`,
      });
      continue;
    }

    try {
      let existing: string | null = null;
      if (jira.dedupe) {
        existing = await client.searchOpenIssue(testLabel(result.id));
      }
      if (existing) {
        await client.addComment(existing, buildJiraComment(run, result));
        summary.commented += 1;
        items.push({
          integration: 'jira',
          testId: result.id,
          action: 'commented',
          target: existing,
          message: `Added a new failure comment to ${existing}.`,
        });
      } else {
        const key = await client.createIssue(payload);
        summary.created += 1;
        items.push({
          integration: 'jira',
          testId: result.id,
          action: 'created',
          target: key,
          message: `Created ${key}: ${client.browseUrl(key)}`,
        });
      }
    } catch (error) {
      summary.failed += 1;
      items.push({
        integration: 'jira',
        testId: result.id,
        action: 'failed',
        message: errorMessage(error),
      });
    }
  }

  return summary;
}

function sanitizeLabel(value: string): string {
  return value.trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function escapeJql(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function extractJiraError(parsed: unknown, rawText: string): string {
  if (parsed && typeof parsed === 'object') {
    const record = parsed as { errorMessages?: unknown; errors?: unknown; message?: unknown };
    const parts: string[] = [];
    if (Array.isArray(record.errorMessages)) {
      parts.push(...record.errorMessages.map((item) => String(item)));
    }
    if (record.errors && typeof record.errors === 'object') {
      for (const [field, message] of Object.entries(record.errors as Record<string, unknown>)) {
        parts.push(`${field}: ${String(message)}`);
      }
    }
    if (typeof record.message === 'string') parts.push(record.message);
    if (parts.length > 0) return parts.join('; ');
  }
  return truncate(rawText.replace(/\s+/g, ' ').trim() || 'No error details.', 300);
}

function triggerLabel(run: RunResult): string {
  if (run.trigger === 'schedule' && run.scheduleName) return `schedule (${run.scheduleName})`;
  return run.trigger;
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}
