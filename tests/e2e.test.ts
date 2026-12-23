import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { afterEach, describe, expect, it } from 'vitest';
import { startDemoServer } from '../examples/demo-app/app.ts';
import { loadConfig } from '../src/config/load.js';
import { runProbe } from '../src/core/engine.js';
import { RunStore } from '../src/core/store.js';
import { makeTempRoot } from './helpers.js';

let demo: Awaited<ReturnType<typeof startDemoServer>> | undefined;

afterEach(async () => {
  if (demo) await demo.close();
  demo = undefined;
});

describe('end-to-end regression against the Demo Shop', () => {
  it('runs API, database and web tests, skips mobile, writes every report, and saves history', async () => {
    const rootDir = await makeTempRoot('probepilot-e2e-');
    const demoDb = path.join(rootDir, 'demo.sqlite');
    demo = await startDemoServer({ port: 0, dbPath: demoDb });

    const testDir = path.resolve('examples/tests');
    const configText = YAML.stringify({
      version: 1,
      project: { name: 'e2e-shop' },
      testDir,
      targets: {
        api: { baseUrl: `${demo.url}/api`, timeoutMs: 4000 },
        db: { connections: { main: { driver: 'sqlite', url: demoDb } } },
        web: { baseUrl: demo.url, timeoutMs: 6000, screenshot: 'on-failure' },
      },
      suites: {
        smoke: { tags: ['smoke'] },
        regression: { tags: ['regression'] },
      },
      integrations: { sync: false },
      reports: { directory: 'reports', formats: ['json', 'html', 'junit', 'markdown'] },
    });
    const configPath = path.join(rootDir, 'probepilot.config.yaml');
    await writeFile(configPath, configText, 'utf8');

    const loaded = await loadConfig(configPath, {});
    const run = await runProbe({
      config: loaded.config,
      rootDir: loaded.rootDir,
      env: {},
      suite: 'regression',
      runId: 'run-e2e-regression',
    });

    expect(run.status).toBe('passed');
    expect(run.summary).toEqual({ total: 17, passed: 16, failed: 0, error: 0, skipped: 1 });
    expect(run.trigger).toBe('manual');
    expect(run.suite).toBe('regression');
    expect(run.sync?.status).toBe('skipped');

    const byId = new Map(run.results.map((result) => [result.id, result]));
    for (const id of ['API-001', 'API-008', 'DB-001', 'DB-005', 'WEB-001', 'WEB-002', 'WEB-003']) {
      expect(byId.get(id)?.status, id).toBe('passed');
    }
    expect(byId.get('MOB-001')?.status).toBe('skipped');
    expect(byId.get('MOB-001')?.skipReason).toBe('No mobile target is configured.');
    expect(byId.get('API-001')?.assertions.every((assertion) => assertion.passed)).toBe(true);
    expect(byId.get('API-001')?.assertions.length).toBe(5);

    const webResult = byId.get('WEB-001');
    expect(webResult?.steps).toHaveLength(11);
    expect(webResult?.steps?.every((step) => step.status === 'passed')).toBe(true);
    expect(webResult?.artifacts?.[0]?.file).toBe('screenshots/WEB-001-step-11-inventory.png');
    expect(webResult?.artifacts?.[0]?.name).toBe('inventory');

    const runDir = path.join(rootDir, 'reports', run.id);
    const images = (await readFile(path.join(runDir, webResult!.artifacts![0].file))).subarray(0, 4).toString('hex');
    expect(images).toBe('89504e47');
    expect(existsSync(path.join(runDir, 'screenshots', 'WEB-002-step-12-search-lamp.png'))).toBe(true);
    expect(existsSync(path.join(runDir, 'screenshots', 'WEB-003-step-08-login-error.png'))).toBe(true);

    for (const file of ['report.json', 'report.html', 'junit.xml', 'summary.md']) {
      expect(existsSync(path.join(runDir, file)), file).toBe(true);
    }

    const json = JSON.parse(await readFile(path.join(runDir, 'report.json'), 'utf8'));
    expect(json).toEqual(run);

    const html = await readFile(path.join(runDir, 'report.html'), 'utf8');
    expect(html).toContain('<h1>e2e-shop test report</h1>');
    expect(html).toContain('All checks passed');
    expect(html).toContain('No failures in this run.');
    expect(html).toContain('WEB-001-step-11-inventory.png');
    expect(html).toContain('MOB-001');
    expect(html).toContain('SKIPPED');

    const junit = await readFile(path.join(runDir, 'junit.xml'), 'utf8');
    expect(junit).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(junit).toContain('tests="17" failures="0" errors="0" skipped="1"');
    expect(junit).toContain('<testcase classname="e2e-shop.web" name="WEB-001 User signs in and sees the product inventory"');
    expect(junit).toContain('<skipped message="No mobile target is configured." />');

    const markdown = await readFile(path.join(runDir, 'summary.md'), 'utf8');
    expect(markdown).toContain('# ProbePilot test report: e2e-shop');
    expect(markdown).toContain('| 17 | 16 | 0 | 0 | 1 |');
    expect(markdown).toContain('No failures in this run.');

    const store = new RunStore(rootDir);
    const history = await store.list();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ id: 'run-e2e-regression', suite: 'regression', status: 'passed' });
    expect((await store.get('run-e2e-regression'))?.summary.passed).toBe(16);
  }, 45_000);
});
