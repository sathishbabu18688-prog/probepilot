import { describe, expect, it } from 'vitest';
import {
  formatDuration,
  renderHtmlReport,
  renderJunitReport,
  renderMarkdownReport,
  renderReport,
  reportFilename,
} from '../src/reporting/reporters.js';
import { makeResult, makeRunResult } from './helpers.js';

function sampleRun() {
  const failingWeb = makeResult({
    id: 'WEB-1',
    name: 'Fails <b>badly</b> & "loudly"',
    type: 'web',
    severity: 'critical',
    status: 'failed',
    durationMs: 1234,
    tags: ['smoke', 'regression'],
    error: 'Step 2 (click #buy) failed: Expected a < b & c > d',
    assertions: [
      { description: 'Price shown', passed: true, expected: 'price exists', actual: '19.99' },
      { description: 'Check <total>', passed: false, expected: 'total equals 20', actual: '19.99' },
    ],
    steps: [
      { name: 'goto /cart', status: 'passed', durationMs: 100 },
      { name: 'click #buy', status: 'failed', durationMs: 900, error: 'Timeout 500ms exceeded' },
    ],
    artifacts: [{ kind: 'screenshot', name: 'cart-failure', file: 'screenshots/WEB-1-step-02-failure.png' }],
  });
  const passedApi = makeResult({ id: 'API-1', name: 'Health | works', type: 'api', status: 'passed', durationMs: 40 });
  const erroredDb = makeResult({
    id: 'DB-1',
    name: 'Database is reachable',
    type: 'db',
    status: 'error',
    error: 'connect ECONNREFUSED 127.0.0.1:5432',
  });
  const skippedMobile = makeResult({
    id: 'MOB-1',
    name: 'Mobile login',
    type: 'mobile',
    status: 'skipped',
    durationMs: 0,
    skipReason: 'No mobile target is configured.',
  });
  return makeRunResult([failingWeb, passedApi, erroredDb, skippedMobile], {
    id: 'run-report-1',
    project: 'proj',
    suite: 'regression',
    trigger: 'schedule',
    scheduleName: 'nightly',
    durationMs: 3500,
    sync: {
      status: 'ok',
      dryRun: false,
      message: 'Jira: 1 created, 0 updated, 0 failed',
      actions: [
        { integration: 'jira', testId: 'WEB-1', action: 'created', target: 'QA-77', message: 'Created QA-77' },
        { integration: 'zephyr', testId: 'API-1', action: 'execution', target: 'QA-E9', message: 'Recorded "Pass".' },
      ],
    },
  });
}

describe('reporters', () => {
  it('formats durations in milliseconds, seconds and minutes', () => {
    expect(formatDuration(0)).toBe('0 ms');
    expect(formatDuration(999)).toBe('999 ms');
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(65_000)).toBe('1m 5s');
  });

  it('maps report formats to stable file names and renders JSON', () => {
    expect(reportFilename('json')).toBe('report.json');
    expect(reportFilename('html')).toBe('report.html');
    expect(reportFilename('junit')).toBe('junit.xml');
    expect(reportFilename('markdown')).toBe('summary.md');
    const run = sampleRun();
    expect(JSON.parse(renderReport('json', run))).toEqual(run);
  });

  it('renders valid JUnit XML with failures, errors, skipped tests and escaped names', () => {
    const xml = renderJunitReport(sampleRun());
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<testsuites name="ProbePilot proj" tests="4" failures="1" errors="1" skipped="1" time="3.500">');
    expect(xml).toContain('name="WEB-1 Fails &lt;b&gt;badly&lt;/b&gt; &amp; &quot;loudly&quot;"');
    expect(xml).toContain('<failure type="AssertionError"');
    expect(xml).toContain('Expected a &lt; b &amp; c &gt; d');
    expect(xml).toContain('<error type="Error" message="connect ECONNREFUSED 127.0.0.1:5432">');
    expect(xml).toContain('<skipped message="No mobile target is configured." />');
    expect(xml).toContain('name="API-1 Health | works"');
    // No raw unescaped test name should remain.
    expect(xml).not.toContain('Fails <b>badly</b>');
  });

  it('renders escaped failure details and screenshots in the HTML report', () => {
    const html = renderHtmlReport(sampleRun());
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('<h1>proj test report</h1>');
    expect(html).toContain('Failures need attention');
    expect(html).toContain('WEB-1: Fails &lt;b&gt;badly&lt;/b&gt; &amp; &quot;loudly&quot;');
    expect(html).not.toContain('<b>badly</b>');
    expect(html).toContain('Expected a &lt; b &amp; c &gt; d');
    expect(html).toContain('Check &lt;total&gt;');
    expect(html).toContain('<img src="screenshots/WEB-1-step-02-failure.png"');
    expect(html).toContain('Timeout 500ms exceeded');
    expect(html).toContain('schedule (nightly)');
    expect(html).toContain('QA-77');
    expect(html).toContain('Reporting');
    expect(html).toContain('No mobile target is configured.');
  });

  it('renders a readable Markdown report with results, failures and sync actions', () => {
    const markdown = renderMarkdownReport(sampleRun());
    expect(markdown).toContain('# ProbePilot test report: proj');
    expect(markdown).toContain('| 4 | 1 | 1 | 1 | 1 |');
    expect(markdown).toContain('| PASSED | API-1 - Health \\| works | api | major | 40 ms |');
    expect(markdown).toContain('### WEB-1: Fails <b>badly</b> & "loudly"');
    expect(markdown).toContain('**Tags:** smoke, regression');
    expect(markdown).toContain('| Check <total> | total equals 20 | 19.99 |');
    expect(markdown).toContain('| click #buy | Timeout 500ms exceeded |');
    expect(markdown).toContain('`screenshots/WEB-1-step-02-failure.png`');
    expect(markdown).toContain('## Reporting');
    expect(markdown).toContain('**Status:** ok');
    expect(markdown).not.toContain('(dry run)');
    expect(markdown).toContain('[jira] created QA-77');
  });
});
