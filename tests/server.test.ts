import { afterEach, describe, expect, it } from 'vitest';
import path from 'node:path';
import { startDemoServer } from '../examples/demo-app/app.ts';
import { startServer, type ServerHandle } from '../src/server.js';
import { createConfig, makeTempRoot, writeTestFile } from './helpers.js';

let demo: Awaited<ReturnType<typeof startDemoServer>> | undefined;
let probe: ServerHandle | undefined;

afterEach(async () => {
  if (probe) await probe.close();
  if (demo) await demo.close();
  probe = undefined;
  demo = undefined;
});

async function getJson(url: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const response = await fetch(url, init);
  return { status: response.status, body: await response.json() };
}

describe('local dashboard server', () => {
  it('serves the UI, exposes safe config data, runs a suite, and returns run details and reports', async () => {
    demo = await startDemoServer({ port: 0, dbPath: path.join(await makeTempRoot(), 'demo.sqlite') });
    const rootDir = await makeTempRoot('probepilot-server-');
    await writeTestFile(rootDir, 'tests/health.yaml', [
      {
        id: 'API-1',
        name: 'Health endpoint',
        type: 'api',
        tags: ['smoke'],
        request: { method: 'GET', path: '/health' },
        assert: [
          { source: 'status', equals: 200 },
          { source: 'json.status', equals: 'ok' },
        ],
      },
    ]);

    const config = createConfig({
      project: { name: 'server-test' },
      targets: { api: { baseUrl: `${demo.url}/api`, headers: {}, timeoutMs: 3000 } },
      suites: { smoke: { tags: ['smoke'] }, empty: { ids: ['NOPE'] } },
      schedule: [
        { name: 'nightly', cron: '0 2 * * *', suite: 'smoke', enabled: false, timezone: 'UTC' },
      ],
      scheduler: { timezone: 'UTC' },
      integrations: {
        sync: false,
        jira: {
          enabled: false,
          dryRun: false,
          baseUrl: 'https://jira.example.invalid',
          email: 'secret@example.com',
          apiToken: 'super-secret-token',
          projectKey: 'QA',
          issueType: 'Bug',
          labels: [],
          dedupe: true,
          severities: ['blocker', 'critical', 'major', 'minor', 'trivial'],
        },
        zephyr: {
          enabled: false,
          dryRun: false,
          baseUrl: 'https://zephyr.example.invalid/v2',
          apiToken: 'another-secret',
          projectKey: 'QA',
          autoCreateTestCases: true,
          labels: [],
          statuses: { passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' },
        },
      },
      reports: { directory: 'reports', formats: ['json', 'html'] },
    });

    probe = await startServer({ config, rootDir, env: {}, host: '127.0.0.1', port: 0, scheduler: false });
    expect(probe.schedules).toHaveLength(0);

    const home = await fetch(`${probe.url}/`);
    expect(home.status).toBe(200);
    expect(home.headers.get('content-type')).toContain('text/html');
    expect(home.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await home.text()).toContain('ProbePilot');

    const css = await fetch(`${probe.url}/styles.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');

    const overview = await getJson(`${probe.url}/api/overview`);
    expect(overview.status).toBe(200);
    expect(overview.body.project.name).toBe('server-test');
    expect(overview.body.counts).toEqual({ total: 1, byType: { api: 1, db: 0, web: 0, mobile: 0 } });
    expect(overview.body.tests).toEqual([
      { id: 'API-1', name: 'Health endpoint', type: 'api', severity: 'major', tags: ['smoke'], description: undefined },
    ]);
    expect(overview.body.suites).toEqual([
      { name: 'smoke', count: 1, tags: ['smoke'], types: [] },
      { name: 'empty', count: 0, tags: [], types: [] },
    ]);
    expect(overview.body.schedules).toEqual([
      { name: 'nightly', cron: '0 2 * * *', suite: 'smoke', enabled: false, timezone: 'UTC', nextRun: null },
    ]);
    expect(overview.body.integrations.sync).toBe(false);
    expect(overview.body.integrations.jira.enabled).toBe(false);

    // Secrets and target URLs must never appear in the dashboard data.
    const overviewText = JSON.stringify(overview.body);
    expect(overviewText).not.toContain('super-secret-token');
    expect(overviewText).not.toContain('secret@example.com');
    expect(overviewText).not.toContain('another-secret');
    expect(overviewText).not.toContain(demo.url);
    expect(overviewText).not.toContain('jira.example.invalid');

    const badSuite = await getJson(`${probe.url}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suite: 'missing' }),
    });
    expect(badSuite.status).toBe(400);
    expect(badSuite.body.error).toContain('Unknown suite');

    const badJson = await fetch(`${probe.url}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    expect(badJson.status).toBe(400);
    expect((await badJson.json()).error).toBe('Invalid request body.');

    expect((await getJson(`${probe.url}/api/nope`)).status).toBe(404);
    expect((await getJson(`${probe.url}/api/runs/nope`)).status).toBe(404);

    const started = await getJson(`${probe.url}/api/runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ suite: 'smoke' }),
    });
    expect(started.status).toBe(201);
    expect(started.body.run.status).toBe('passed');
    expect(started.body.run.summary).toEqual({ total: 1, passed: 1, failed: 0, error: 0, skipped: 0 });
    expect(started.body.run.trigger).toBe('manual');
    const runId = started.body.run.id;

    const runs = await getJson(`${probe.url}/api/runs`);
    expect(runs.body.active).toBe(false);
    expect(runs.body.runs).toHaveLength(1);
    expect(runs.body.runs[0]).toMatchObject({ id: runId, suite: 'smoke', status: 'passed' });

    const detail = await getJson(`${probe.url}/api/runs/${runId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.run.results[0].id).toBe('API-1');
    expect(detail.body.run.results[0].error).toBeUndefined();

    const report = await fetch(`${probe.url}/artifacts/${runId}/report.html`);
    expect(report.status).toBe(200);
    const reportHtml = await report.text();
    expect(reportHtml).toContain('server-test test report');
    expect(reportHtml).toContain('All checks passed');

    const missingArtifact = await fetch(`${probe.url}/artifacts/${runId}/missing-file.txt`);
    expect(missingArtifact.status).toBe(404);
    expect((await missingArtifact.json()).error).toBe('File not found.');
  });
});
