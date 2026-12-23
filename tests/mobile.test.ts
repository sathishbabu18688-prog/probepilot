import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runProbe } from '../src/core/engine.js';
import type { MobileTargetConfig } from '../src/core/types.js';
import { createConfig, makeTempRoot, startFakeServer, writeTestFile, type CapturedRequest, type FakeResponse, type FakeServer } from './helpers.js';

const TINY_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

interface ElementDef {
  id: string;
  name: string;
  using: string;
  value: string;
  text: string;
}

/** A tiny in-memory Appium/WebDriver server with a login screen and an inventory screen. */
function createFakeAppium(): FakeServer {
  let loggedIn = false;
  const typed: Record<string, string> = {};

  const catalog = (): ElementDef[] => {
    const base: ElementDef[] = [
      { id: 'el1', name: 'login_title', using: 'accessibility id', value: 'login_title', text: 'Sign in to Demo Shop' },
      { id: 'el2', name: 'email_input', using: 'id', value: 'email_input', text: '' },
      { id: 'el3', name: 'password_input', using: 'id', value: 'password_input', text: '' },
      { id: 'el4', name: 'login_button', using: 'id', value: 'login_button', text: 'Sign in' },
    ];
    if (loggedIn) {
      base.push(
        { id: 'el5', name: 'inventory_title', using: 'id', value: 'inventory_title', text: 'Product inventory' },
        { id: 'el6', name: 'product_list', using: 'id', value: 'product_list', text: 'Products' },
        { id: 'el7', name: 'product_count', using: 'accessibility id', value: 'product_count', text: 'Showing 5 of 5 products' },
      );
    }
    return base;
  };

  const textFor = (element: ElementDef): string => {
    if (element.name === 'email_input') return typed.email_input ?? '';
    if (element.name === 'password_input') return typed.password_input ?? '';
    return element.text;
  };

  return startFakeServer((request: CapturedRequest): FakeResponse => {
    const method = request.method;
    const url = request.path;
    const body = (request.body ?? {}) as Record<string, unknown>;

    if (method === 'POST' && url === '/session') {
      return { status: 200, body: { value: { sessionId: 'mock-session', capabilities: {} } } };
    }
    if (method === 'DELETE' && url === '/session/mock-session') {
      return { body: { value: null } };
    }

    const findElement = url.match(/^\/session\/mock-session\/element$/);
    if (method === 'POST' && findElement) {
      const found = catalog().find((element) => element.using === body.using && element.value === body.value);
      if (!found) {
        return {
          status: 404,
          body: {
            value: {
              error: 'no such element',
              message: 'An element could not be located on the page using the given search parameters.',
            },
          },
        };
      }
      return {
        status: 200,
        body: { value: { 'element-6066-11e4-a52e-4f735466cecf': found.id, ELEMENT: found.id } },
      };
    }

    const elementAction = url.match(/^\/session\/mock-session\/element\/([^/]+)\/(click|value|clear|text)$/);
    if (elementAction) {
      const element = catalog().find((item) => item.id === elementAction[1]);
      const action = elementAction[2];
      if (!element) return { status: 404, body: { value: { error: 'stale element reference', message: 'Element is gone.' } } };
      if (action === 'click' && method === 'POST') {
        if (element.name === 'login_button') {
          loggedIn = typed.email_input === 'qa@example.com' && typed.password_input === 'demo1234';
        }
        return { body: { value: null } };
      }
      if (action === 'value' && method === 'POST') {
        typed[element.name] = String(body.text ?? '');
        return { body: { value: null } };
      }
      if (action === 'clear' && method === 'POST') {
        typed[element.name] = '';
        return { body: { value: null } };
      }
      if (action === 'text' && method === 'GET') {
        return { body: { value: textFor(element) } };
      }
    }

    const attributeAction = url.match(/^\/session\/mock-session\/element\/([^/]+)\/attribute\/(.+)$/);
    if (method === 'GET' && attributeAction) {
      const element = catalog().find((item) => item.id === attributeAction[1]);
      if (!element) return { status: 404, body: { value: { error: 'stale element reference', message: 'Element is gone.' } } };
      const attribute = decodeURIComponent(attributeAction[2]);
      if (attribute === 'text' || attribute === 'name') return { body: { value: element.name } };
      if (attribute === 'value') return { body: { value: textFor(element) } };
      return { body: { value: null } };
    }

    if (method === 'GET' && url === '/session/mock-session/screenshot') {
      return { body: { value: TINY_PNG } };
    }
    if (method === 'POST' && url === '/session/mock-session/back') {
      return { body: { value: null } };
    }

    return { status: 404, body: { value: { error: 'unknown command', message: `No fake Appium route for ${method} ${url}` } } };
  });
}

function mobileConfig(serverUrl: string, screenshot: 'on-failure' | 'always' | 'never' = 'on-failure'): MobileTargetConfig {
  return {
    serverUrl,
    timeoutMs: 1200,
    screenshot,
    capabilities: {
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:deviceName': 'Fake Pixel',
      'appium:app': '/tmp/demo.apk',
    },
  };
}

const signInTest = {
  id: 'MOB-T1',
  name: 'Sign in through the fake Appium app',
  type: 'mobile',
  tags: ['smoke'],
  severity: 'critical',
  steps: [
    { action: 'expectText', using: 'accessibility id', value: 'login_title', equals: 'Sign in to Demo Shop' },
    { action: 'sendKeys', using: 'id', value: 'email_input', text: 'qa@example.com' },
    { action: 'sendKeys', using: 'id', value: 'password_input', text: 'demo1234' },
    { action: 'click', using: 'id', value: 'login_button' },
    { action: 'expectVisible', using: 'id', value: 'inventory_title' },
    { action: 'expectText', using: 'id', value: 'inventory_title', equals: 'Product inventory' },
    { action: 'expectText', using: 'accessibility id', value: 'product_count', equals: 'Showing 5 of 5 products' },
    { action: 'screenshot', name: 'inventory' },
  ],
};

let server: FakeServer | undefined;

afterEach(async () => {
  if (server) await server.close();
  server = undefined;
});

describe('mobile runner (Appium WebDriver protocol)', () => {
  it('creates a session, signs in, checks text, takes a screenshot and closes the session', async () => {
    server = await createFakeAppium();
    const rootDir = await makeTempRoot();
    await writeTestFile(rootDir, 'tests/mobile.yaml', [signInTest]);

    const run = await runProbe({
      config: createConfig({
        targets: { mobile: mobileConfig(server.url) },
        suites: { smoke: { tags: ['smoke'] } },
      }),
      rootDir,
      env: {},
      suite: 'smoke',
      runId: 'run-mobile-pass',
    });

    const result = run.results[0];
    expect(run.status).toBe('passed');
    expect(result.status).toBe('passed');
    expect(result.steps).toHaveLength(8);
    expect(result.steps?.every((step) => step.status === 'passed')).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.artifacts).toHaveLength(1);
    expect(result.artifacts?.[0].file).toBe('screenshots/MOB-T1-step-08-inventory.png');

    const image = await readFile(path.join(rootDir, 'reports', 'run-mobile-pass', result.artifacts![0].file));
    expect(image.subarray(0, 4).toString('hex')).toBe('89504e47');

    const paths = server.requests.map((request) => `${request.method} ${request.path}`);
    expect(paths).toContain('POST /session');
    expect(paths).toContain('POST /session/mock-session/element/el4/click');
    expect(paths).toContain('DELETE /session/mock-session');
    expect(server.requests.at(-1)?.method).toBe('DELETE');

    const sessionRequest = server.requests.find((request) => request.method === 'POST' && request.path === '/session');
    const body = sessionRequest?.body as { capabilities?: { alwaysMatch?: Record<string, unknown> } };
    expect(body.capabilities?.alwaysMatch?.platformName).toBe('Android');
    expect(body.capabilities?.alwaysMatch?.['appium:automationName']).toBe('UiAutomator2');
  });

  it('fails with a clear message, keeps a failure screenshot, and still closes the session', async () => {
    server = await createFakeAppium();
    const rootDir = await makeTempRoot();
    const failingTest = {
      id: 'MOB-T2',
      name: 'Inventory is not visible without sign in',
      type: 'mobile',
      steps: [
        { action: 'expectVisible', using: 'accessibility id', value: 'login_title' },
        { action: 'expectText', using: 'id', value: 'inventory_title', equals: 'Product inventory', timeoutMs: 300 },
      ],
    };
    await writeTestFile(rootDir, 'tests/mobile.yaml', [failingTest]);

    const run = await runProbe({
      config: createConfig({
        targets: { mobile: mobileConfig(server.url, 'on-failure') },
        reports: { directory: 'reports', formats: ['json'] },
      }),
      rootDir,
      env: {},
      runId: 'run-mobile-fail',
    });

    expect(run.status).toBe('failed');
    const result = run.results[0];
    expect(result.status).toBe('failed');
    expect(result.steps?.map((step) => step.status)).toEqual(['passed', 'failed']);
    expect(result.error).toContain('Element not found within 300 ms');
    expect(result.error).toContain('id: inventory_title');
    expect(result.artifacts?.[0].file).toBe('screenshots/MOB-T2-step-02-failure.png');
    expect(existsSync(path.join(rootDir, 'reports', 'run-mobile-fail', result.artifacts![0].file))).toBe(true);
    expect(server.requests.at(-1)?.method).toBe('DELETE');
  });

  it('reports a session start failure as a test error without hiding the driver message', async () => {
    server = await startFakeServer((request) => {
      if (request.method === 'POST' && request.path === '/session') {
        return { status: 500, body: { value: { error: 'session not created', message: 'No device is connected.' } } };
      }
      return { status: 404, body: { value: { error: 'unknown command', message: 'Not found' } } };
    });
    const rootDir = await makeTempRoot();
    await writeTestFile(rootDir, 'tests/mobile.yaml', [signInTest]);

    const run = await runProbe({
      config: createConfig({ targets: { mobile: mobileConfig(server.url) } }),
      rootDir,
      env: {},
      runId: 'run-mobile-session-error',
    });

    expect(run.status).toBe('failed');
    const result = run.results[0];
    expect(result.status).toBe('error');
    expect(result.error).toContain('Appium session could not start');
    expect(result.error).toContain('No device is connected');
  });

  it('skips mobile tests when no mobile target is configured', async () => {
    const rootDir = await makeTempRoot();
    await writeTestFile(rootDir, 'tests/mobile.yaml', [signInTest]);

    const run = await runProbe({
      config: createConfig({ reports: { directory: 'reports', formats: ['json'] } }),
      rootDir,
      env: {},
      runId: 'run-mobile-skip',
    });

    expect(run.status).toBe('passed');
    expect(run.summary.skipped).toBe(1);
    expect(run.results[0].status).toBe('skipped');
    expect(run.results[0].skipReason).toBe('No mobile target is configured.');
  });
});
