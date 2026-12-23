import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserType,
  type BrowserContext,
  type Page,
} from 'playwright';
import { errorMessage } from '../core/errors.js';
import { matchString } from '../core/matchers.js';
import type { Artifact, RunnerContext, RunnerOutcome, Step, StepResult, TestCase } from '../core/types.js';
import type { TestRunner } from './runner.js';

const LAUNCHERS: Record<string, BrowserType> = { chromium, firefox, webkit };

export class WebRunner implements TestRunner {
  private browser?: Browser;

  async run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome> {
    const target = context.config.targets.web;
    if (!target) {
      return { status: 'skipped', assertions: [], skipReason: 'No web target is configured.' };
    }
    if (!test.steps || test.steps.length === 0) {
      throw new Error('Web test has no steps.');
    }

    const browser = await this.ensureBrowser(context);
    const browserContext = await browser.newContext({
      baseURL: target.baseUrl,
      viewport: { width: 1366, height: 900 },
      storageState: target.storageState ? path.resolve(context.rootDir, target.storageState) : undefined,
    });
    const page = await browserContext.newPage();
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
          await this.runStep(page, step, test, index, context, target, artifacts);
          steps.push({ name: label, status: 'passed', durationMs: Math.round(performance.now() - started) });
        } catch (error) {
          const message = cleanPlaywrightError(error);
          steps.push({
            name: label,
            status: 'failed',
            durationMs: Math.round(performance.now() - started),
            error: message,
          });
          failed = true;
          failureMessage = `Step ${index + 1} (${label}) failed: ${message}`;
          if (target.screenshot !== 'never' && step.action !== 'screenshot') {
            await captureScreenshot(page, test, index + 1, 'failure', context, artifacts, true).catch(() => undefined);
          }
          break;
        }
      }

      if (!failed && target.screenshot === 'always' && test.steps.at(-1)?.action !== 'screenshot') {
        await captureScreenshot(page, test, test.steps.length, 'final', context, artifacts, true).catch(() => undefined);
      }
    } finally {
      await browserContext.close().catch(() => undefined);
    }

    return {
      status: failed ? 'failed' : 'passed',
      assertions: [],
      error: failureMessage,
      steps,
      artifacts,
    };
  }

  async dispose(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = undefined;
    }
  }

  private async ensureBrowser(context: RunnerContext): Promise<Browser> {
    if (this.browser) return this.browser;
    const target = context.config.targets.web;
    if (!target) throw new Error('No web target is configured.');
    const launcher = LAUNCHERS[target.browser] ?? chromium;
    try {
      this.browser = await launcher.launch({ headless: target.headless });
    } catch (error) {
      throw new Error(
        `Could not start ${target.browser}. Run "npx playwright install ${target.browser}" and try again. Details: ${errorMessage(error)}`,
      );
    }
    return this.browser;
  }

  private async runStep(
    page: Page,
    step: Step,
    test: TestCase,
    index: number,
    context: RunnerContext,
    target: NonNullable<RunnerContext['config']['targets']['web']>,
    artifacts: Artifact[],
  ): Promise<void> {
    const timeout = typeof step.timeoutMs === 'number' ? step.timeoutMs : target.timeoutMs;
    page.setDefaultTimeout(timeout);
    page.setDefaultNavigationTimeout(timeout);
    const firstLocator = (selector: string) => page.locator(selector).first();

    switch (step.action) {
      case 'goto':
        await page.goto(asString(step.url, 'url'), { waitUntil: 'load', timeout });
        return;
      case 'click':
        await firstLocator(asString(step.selector, 'selector')).click({ timeout });
        return;
      case 'fill':
        await firstLocator(asString(step.selector, 'selector')).fill(asString(step.value, 'value'), { timeout });
        return;
      case 'press':
        await firstLocator(asString(step.selector, 'selector')).press(asString(step.key, 'key'), { timeout });
        return;
      case 'select':
        await firstLocator(asString(step.selector, 'selector')).selectOption(asString(step.value, 'value'), { timeout });
        return;
      case 'waitFor':
        await firstLocator(asString(step.selector, 'selector')).waitFor({ state: 'visible', timeout });
        return;
      case 'expectVisible':
        await firstLocator(asString(step.selector, 'selector')).waitFor({ state: 'visible', timeout });
        return;
      case 'expectHidden':
        await firstLocator(asString(step.selector, 'selector')).waitFor({ state: 'hidden', timeout });
        return;
      case 'expectText': {
        const selector = asString(step.selector, 'selector');
        const locator = firstLocator(selector);
        await locator.waitFor({ state: 'visible', timeout });
        const actual = await locator.innerText({ timeout });
        const match = matchString(actual, step, `text of ${selector}`);
        if (!match.passed) throw new Error(match.error);
        return;
      }
      case 'expectValue': {
        const selector = asString(step.selector, 'selector');
        const locator = firstLocator(selector);
        await locator.waitFor({ state: 'visible', timeout });
        const actual = await locator.inputValue({ timeout });
        const match = matchString(actual, step, `value of ${selector}`);
        if (!match.passed) throw new Error(match.error);
        return;
      }
      case 'expectCount': {
        const selector = asString(step.selector, 'selector');
        const expected = Number(step.equals);
        const deadline = Date.now() + timeout;
        let count = -1;
        do {
          count = await page.locator(selector).count();
          if (count === expected) return;
          await page.waitForTimeout(150);
        } while (Date.now() < deadline);
        throw new Error(`Expected ${expected} element(s) for ${selector}, found ${count}.`);
      }
      case 'expectUrl': {
        const deadline = Date.now() + timeout;
        let actual = page.url();
        let match = matchString(actual, step, 'URL', false);
        while (!match.passed && Date.now() < deadline) {
          await page.waitForTimeout(150);
          actual = page.url();
          match = matchString(actual, step, 'URL', false);
        }
        if (!match.passed) throw new Error(match.error);
        return;
      }
      case 'screenshot': {
        const name = typeof step.name === 'string' ? step.name : 'screenshot';
        await captureScreenshot(page, test, index + 1, name, context, artifacts, Boolean(step.fullPage));
        return;
      }
      case 'wait':
        await page.waitForTimeout(Number(step.ms));
        return;
      default:
        throw new Error(`Unknown web step action "${step.action}".`);
    }
  }
}

function asString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`Step field "${name}" must be a string.`);
  return value;
}

function describeStep(step: Step): string {
  switch (step.action) {
    case 'goto':
      return `goto ${String(step.url)}`;
    case 'fill':
      // Never put filled values in step names or reports: they may be passwords.
      return `fill ${String(step.selector)}`;
    case 'click':
    case 'press':
    case 'select':
    case 'waitFor':
    case 'expectVisible':
    case 'expectHidden':
    case 'expectText':
    case 'expectValue':
    case 'expectCount':
      return `${step.action} ${String(step.selector)}`;
    case 'expectUrl':
      return 'expectUrl';
    case 'screenshot':
      return `screenshot ${typeof step.name === 'string' ? step.name : ''}`.trim();
    case 'wait':
      return `wait ${String(step.ms)} ms`;
    default:
      return step.action;
  }
}

async function captureScreenshot(
  page: Page,
  test: TestCase,
  stepNumber: number,
  name: string,
  context: RunnerContext,
  artifacts: Artifact[],
  fullPage: boolean,
): Promise<void> {
  const safeName = `${test.id}-step-${String(stepNumber).padStart(2, '0')}-${name}`
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  const directory = path.join(context.artifactDir, 'screenshots');
  await mkdir(directory, { recursive: true });
  const filename = `${safeName}.png`;
  const absolute = path.join(directory, filename);
  await page.screenshot({ path: absolute, fullPage });
  const label = name.replace(/\s+/g, ' ').trim().slice(0, 60) || safeName;
  artifacts.push({ kind: 'screenshot', name: label, file: `screenshots/${filename}` });
}

function cleanPlaywrightError(error: unknown): string {
  const message = errorMessage(error)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !line.startsWith('Call log:'))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return message.length > 600 ? `${message.slice(0, 597)}...` : message || 'Step failed.';
}
