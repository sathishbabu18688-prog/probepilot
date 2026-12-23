import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../core/errors.js';
import { matchString } from '../core/matchers.js';
import type {
  Artifact,
  MobileTargetConfig,
  RunnerContext,
  RunnerOutcome,
  Step,
  StepResult,
  TestCase,
} from '../core/types.js';
import type { TestRunner } from './runner.js';

const W3C_ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';

/**
 * Mobile runner for Appium 2+ (W3C WebDriver). It talks to the Appium REST API
 * directly, so it works with Android emulators, iOS simulators and cloud device
 * farms without adding an Appium client library.
 */
export class MobileRunner implements TestRunner {
  async run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome> {
    const target = context.config.targets.mobile;
    if (!target) {
      return { status: 'skipped', assertions: [], skipReason: 'No mobile target is configured.' };
    }
    if (!test.steps || test.steps.length === 0) {
      throw new Error('Mobile test has no steps.');
    }

    const client = await AppiumClient.create(target, context.fetchImpl);
    const steps: StepResult[] = [];
    const artifacts: Artifact[] = [];
    let failed = false;
    let failureMessage: string | undefined;

    try {
      for (let index = 0; index < test.steps.length; index += 1) {
        const step = test.steps[index];
        const label = describeStep(step);
        const started = performance.now();
        try {
          await this.runStep(client, step, test, index, target, context, artifacts);
          steps.push({ name: label, status: 'passed', durationMs: Math.round(performance.now() - started) });
        } catch (error) {
          const message = cleanError(error);
          steps.push({
            name: label,
            status: 'failed',
            durationMs: Math.round(performance.now() - started),
            error: message,
          });
          failed = true;
          failureMessage = `Step ${index + 1} (${label}) failed: ${message}`;
          if (target.screenshot !== 'never' && step.action !== 'screenshot') {
            await captureScreenshot(client, test, index + 1, 'failure', context, artifacts).catch(() => undefined);
          }
          break;
        }
      }

      if (!failed && target.screenshot === 'always' && test.steps.at(-1)?.action !== 'screenshot') {
        await captureScreenshot(client, test, test.steps.length, 'final', context, artifacts).catch(() => undefined);
      }
    } finally {
      await client.deleteSession().catch(() => undefined);
    }

    return {
      status: failed ? 'failed' : 'passed',
      assertions: [],
      error: failureMessage,
      steps,
      artifacts,
    };
  }

  private async runStep(
    client: AppiumClient,
    step: Step,
    test: TestCase,
    index: number,
    target: MobileTargetConfig,
    context: RunnerContext,
    artifacts: Artifact[],
  ): Promise<void> {
    const timeout = typeof step.timeoutMs === 'number' ? step.timeoutMs : target.timeoutMs;
    const locator = async () =>
      client.findElement(asString(step.using, 'using'), asString(step.value, 'value'), timeout);

    switch (step.action) {
      case 'click': {
        const elementId = await locator();
        await client.click(elementId);
        return;
      }
      case 'sendKeys': {
        const elementId = await locator();
        if (step.clear === true) await client.clear(elementId);
        await client.sendKeys(elementId, asString(step.text, 'text'));
        return;
      }
      case 'expectVisible':
        await locator();
        return;
      case 'expectText': {
        const elementId = await locator();
        const actual = await client.text(elementId);
        const match = matchString(actual, step, 'element text');
        if (!match.passed) throw new Error(match.error);
        return;
      }
      case 'expectAttribute': {
        const elementId = await locator();
        const name = asString(step.name, 'name');
        const actual = await client.attribute(elementId, name);
        const match = matchString(actual ?? '', step, `attribute "${name}"`);
        if (!match.passed) throw new Error(match.error);
        return;
      }
      case 'screenshot': {
        const name = typeof step.name === 'string' ? step.name : 'screenshot';
        await captureScreenshot(client, test, index + 1, name, context, artifacts);
        return;
      }
      case 'back':
        await client.back();
        return;
      case 'wait':
        await delay(Number(step.ms));
        return;
      default:
        throw new Error(`Unknown mobile step action "${step.action}".`);
    }
  }
}

class AppiumError extends Error {
  httpStatus: number;
  appiumCode?: string;
  legacyStatus?: number;

  constructor(message: string, httpStatus: number, appiumCode?: string, legacyStatus?: number) {
    super(message);
    this.name = 'AppiumError';
    this.httpStatus = httpStatus;
    this.appiumCode = appiumCode;
    this.legacyStatus = legacyStatus;
  }
}

class AppiumClient {
  private constructor(
    private readonly baseUrl: string,
    private readonly sessionId: string,
    private readonly fetchImpl: typeof fetch,
  ) {}

  static async create(target: MobileTargetConfig, fetchImpl: typeof fetch): Promise<AppiumClient> {
    const baseUrl = target.serverUrl.replace(/\/+$/, '');
    const response = await fetchImpl(`${baseUrl}/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        capabilities: {
          alwaysMatch: target.capabilities,
          firstMatch: [{}],
        },
      }),
    });
    const parsed = await parseJson(response);
    if (!response.ok) {
      const detail = extractError(parsed, response.status);
      throw new Error(`Appium session could not start: ${detail}`);
    }
    const sessionId =
      (parsed?.value && typeof parsed.value === 'object' && 'sessionId' in parsed.value
        ? String((parsed.value as { sessionId: unknown }).sessionId)
        : undefined) ?? (parsed?.sessionId ? String(parsed.sessionId) : undefined);
    if (!sessionId) {
      throw new Error('Appium response did not include a session id.');
    }
    return new AppiumClient(baseUrl, sessionId, fetchImpl);
  }

  async deleteSession(): Promise<void> {
    await this.request('DELETE', `/session/${this.sessionId}`);
  }

  async findElement(using: string, value: string, timeoutMs: number): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    let lastMessage = 'element not found';
    for (;;) {
      try {
        const element = await this.request('POST', `/session/${this.sessionId}/element`, { using, value });
        const elementId = extractElementId(element);
        if (elementId) return elementId;
        lastMessage = 'Appium returned no element id';
      } catch (error) {
        if (!(error instanceof AppiumError) || !isNoSuchElement(error)) throw error;
        lastMessage = error.message;
      }
      if (Date.now() >= deadline) {
        throw new Error(`Element not found within ${timeoutMs} ms (${using}: ${value}). ${lastMessage}`);
      }
      await delay(250);
    }
  }

  async click(elementId: string): Promise<void> {
    await this.request('POST', `/session/${this.sessionId}/element/${elementId}/click`, {});
  }

  async clear(elementId: string): Promise<void> {
    await this.request('POST', `/session/${this.sessionId}/element/${elementId}/clear`, {});
  }

  async sendKeys(elementId: string, text: string): Promise<void> {
    await this.request('POST', `/session/${this.sessionId}/element/${elementId}/value`, {
      text,
      value: [...text],
    });
  }

  async text(elementId: string): Promise<string> {
    const value = await this.request('GET', `/session/${this.sessionId}/element/${elementId}/text`);
    return value === null || value === undefined ? '' : String(value);
  }

  async attribute(elementId: string, name: string): Promise<string | null> {
    const value = await this.request(
      'GET',
      `/session/${this.sessionId}/element/${elementId}/attribute/${encodeURIComponent(name)}`,
    );
    return value === null || value === undefined ? null : String(value);
  }

  async back(): Promise<void> {
    await this.request('POST', `/session/${this.sessionId}/back`, {});
  }

  async screenshot(): Promise<string> {
    const value = await this.request('GET', `/session/${this.sessionId}/screenshot`);
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error('Appium returned an empty screenshot.');
    }
    return value;
  }

  private async request(method: string, endpoint: string, body?: unknown): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${endpoint}`, {
        method,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(`Cannot reach Appium at ${this.baseUrl}: ${errorMessage(error)}`);
    }
    const parsed = await parseJson(response);
    if (!response.ok) {
      const value = parsed?.value;
      const appiumCode =
        value && typeof value === 'object' && 'error' in value ? String((value as { error: unknown }).error) : undefined;
      const legacyStatus =
        typeof parsed?.status === 'number' ? (parsed.status as number) : undefined;
      throw new AppiumError(extractError(parsed, response.status), response.status, appiumCode, legacyStatus);
    }
    return parsed?.value;
  }
}

function extractElementId(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  const w3c = record[W3C_ELEMENT_KEY];
  if (typeof w3c === 'string') return w3c;
  if (typeof record.ELEMENT === 'string') return record.ELEMENT;
  return undefined;
}

function extractError(parsed: Record<string, unknown> | undefined, status: number): string {
  const value = parsed?.value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.message === 'string') {
      return `${typeof record.error === 'string' ? `${record.error}: ` : ''}${record.message}`;
    }
  }
  if (typeof value === 'string') return value;
  if (typeof parsed?.message === 'string') return parsed.message;
  return `HTTP ${status}`;
}

function isNoSuchElement(error: AppiumError): boolean {
  const message = error.message.toLowerCase();
  return (
    error.appiumCode === 'no such element' ||
    error.legacyStatus === 7 ||
    message.includes('no such element') ||
    message.includes('could not be located') ||
    message.includes('an element could not be located')
  );
}

async function parseJson(response: Response): Promise<Record<string, unknown> | undefined> {
  const text = await response.text();
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { value: text };
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`Step field "${name}" must be a string.`);
  return value;
}

function describeStep(step: Step): string {
  switch (step.action) {
    case 'sendKeys':
      // Never put typed text in step names or reports: it may be a password.
      return `sendKeys ${String(step.using)}=${String(step.value)}`;
    case 'click':
    case 'expectVisible':
    case 'expectText':
    case 'expectAttribute':
      return `${step.action} ${String(step.using)}=${String(step.value)}`;
    case 'screenshot':
      return `screenshot ${typeof step.name === 'string' ? step.name : ''}`.trim();
    case 'wait':
      return `wait ${String(step.ms)} ms`;
    default:
      return step.action;
  }
}

async function captureScreenshot(
  client: AppiumClient,
  test: TestCase,
  stepNumber: number,
  name: string,
  context: RunnerContext,
  artifacts: Artifact[],
): Promise<void> {
  const safeName = `${test.id}-step-${String(stepNumber).padStart(2, '0')}-${name}`
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  const base64 = await client.screenshot();
  const directory = path.join(context.artifactDir, 'screenshots');
  await mkdir(directory, { recursive: true });
  const filename = `${safeName}.png`;
  await writeFile(path.join(directory, filename), Buffer.from(base64, 'base64'));
  const label = name.replace(/\s+/g, ' ').trim().slice(0, 60) || safeName;
  artifacts.push({ kind: 'screenshot', name: label, file: `screenshots/${filename}` });
}

function cleanError(error: unknown): string {
  const message = errorMessage(error).replace(/\s+/g, ' ').trim();
  return message.length > 600 ? `${message.slice(0, 597)}...` : message || 'Step failed.';
}
