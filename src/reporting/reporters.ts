import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProbeConfig, ReportFormat, RunResult, TestResult } from '../core/types.js';

export interface WrittenReports {
  directory: string;
  files: Partial<Record<ReportFormat, string>>;
}

export async function writeReports(
  run: RunResult,
  config: ProbeConfig,
  rootDir: string,
): Promise<WrittenReports> {
  const directory = path.resolve(rootDir, config.reports.directory, run.id);
  await mkdir(directory, { recursive: true });
  const files: Partial<Record<ReportFormat, string>> = {};

  for (const format of config.reports.formats) {
    const filename = reportFilename(format);
    const content = renderReport(format, run);
    await writeFile(path.join(directory, filename), content, 'utf8');
    files[format] = filename;
  }
  return { directory, files };
}

export function reportFilename(format: ReportFormat): string {
  switch (format) {
    case 'json':
      return 'report.json';
    case 'html':
      return 'report.html';
    case 'junit':
      return 'junit.xml';
    case 'markdown':
      return 'summary.md';
  }
}

export function renderReport(format: ReportFormat, run: RunResult): string {
  switch (format) {
    case 'json':
      return `${JSON.stringify(run, null, 2)}\n`;
    case 'html':
      return renderHtmlReport(run);
    case 'junit':
      return renderJunitReport(run);
    case 'markdown':
      return renderMarkdownReport(run);
  }
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  return `${minutes}m ${rest}s`;
}

export function renderJunitReport(run: RunResult): string {
  const failures = run.summary.failed;
  const errors = run.summary.error;
  const skipped = run.summary.skipped;
  const totalTime = (run.durationMs / 1000).toFixed(3);
  const lines: string[] = [];
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push(
    `<testsuites name="${escapeXml(`ProbePilot ${run.project}`)}" tests="${run.summary.total}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalTime}">`,
  );
  lines.push(
    `  <testsuite name="${escapeXml(`${run.project}${run.suite ? ` / ${run.suite}` : ''}`)}" tests="${run.summary.total}" failures="${failures}" errors="${errors}" skipped="${skipped}" time="${totalTime}" timestamp="${escapeXml(run.startedAt)}">`,
  );
  for (const result of run.results) {
    const time = (result.durationMs / 1000).toFixed(3);
    const open = `    <testcase classname="${escapeXml(`${run.project}.${result.type}`)}" name="${escapeXml(`${result.id} ${result.name}`)}" time="${time}"`;
    if (result.status === 'passed') {
      lines.push(`${open} />`);
      continue;
    }
    lines.push(`${open}>`);
    if (result.status === 'skipped') {
      lines.push(`      <skipped message="${escapeXml(result.skipReason ?? 'Skipped')}" />`);
    } else if (result.status === 'error') {
      lines.push(
        `      <error type="Error" message="${escapeXml(truncate(result.error ?? 'Test error', 600))}">${escapeXml(detailText(result))}</error>`,
      );
    } else {
      lines.push(
        `      <failure type="AssertionError" message="${escapeXml(truncate(result.error ?? 'Test failed', 600))}">${escapeXml(detailText(result))}</failure>`,
      );
    }
    lines.push('    </testcase>');
  }
  lines.push('  </testsuite>');
  lines.push('</testsuites>');
  return `${lines.join('\n')}\n`;
}

export function renderMarkdownReport(run: RunResult): string {
  const lines: string[] = [];
  lines.push(`# ProbePilot test report: ${run.project}`);
  lines.push('');
  lines.push(`**Status:** ${run.status.toUpperCase()}  `);
  lines.push(`**Run ID:** \`${run.id}\`  `);
  lines.push(`**Suite:** ${run.suite ?? 'all tests'}  `);
  lines.push(`**Trigger:** ${triggerText(run)}  `);
  lines.push(`**Started:** ${run.startedAt}  `);
  lines.push(`**Duration:** ${formatDuration(run.durationMs)}  `);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| Total | Passed | Failed | Errors | Skipped |');
  lines.push('| ---: | ---: | ---: | ---: | ---: |');
  lines.push(
    `| ${run.summary.total} | ${run.summary.passed} | ${run.summary.failed} | ${run.summary.error} | ${run.summary.skipped} |`,
  );
  lines.push('');
  lines.push('## Results');
  lines.push('');
  lines.push('| Status | Test | Type | Severity | Time |');
  lines.push('| --- | --- | --- | --- | ---: |');
  for (const result of run.results) {
    lines.push(
      `| ${statusLabel(result.status)} | ${escapeMarkdown(`${result.id} - ${result.name}`)} | ${result.type} | ${result.severity} | ${formatDuration(result.durationMs)} |`,
    );
  }
  lines.push('');

  const attention = run.results.filter((result) => result.status === 'failed' || result.status === 'error');
  lines.push('## Needs attention');
  lines.push('');
  if (attention.length === 0) {
    lines.push('No failures in this run.');
    lines.push('');
  }
  for (const result of attention) {
    lines.push(`### ${result.id}: ${result.name}`);
    lines.push('');
    lines.push(`- **Status:** ${statusLabel(result.status)}`);
    lines.push(`- **Type:** ${result.type}`);
    lines.push(`- **Severity:** ${result.severity}`);
    lines.push(`- **Tags:** ${result.tags.length > 0 ? result.tags.join(', ') : 'untagged'}`);
    lines.push('');
    if (result.error) {
      lines.push('```text');
      lines.push(result.error);
      lines.push('```');
      lines.push('');
    }
    const failedAssertions = result.assertions.filter((assertion) => !assertion.passed);
    if (failedAssertions.length > 0) {
      lines.push('| Failed assertion | Expected | Actual |');
      lines.push('| --- | --- | --- |');
      for (const assertion of failedAssertions) {
        lines.push(
          `| ${escapeMarkdown(assertion.description)} | ${escapeMarkdown(assertion.expected)} | ${escapeMarkdown(assertion.actual)} |`,
        );
      }
      lines.push('');
    }
    const failedSteps = (result.steps ?? []).filter((step) => step.status === 'failed');
    if (failedSteps.length > 0) {
      lines.push('| Failed step | Error |');
      lines.push('| --- | --- |');
      for (const step of failedSteps) {
        lines.push(`| ${escapeMarkdown(step.name)} | ${escapeMarkdown(step.error ?? '')} |`);
      }
      lines.push('');
    }
    if (result.artifacts && result.artifacts.length > 0) {
      lines.push(`Screenshots: ${result.artifacts.map((artifact) => `\`${artifact.file}\``).join(', ')}`);
      lines.push('');
    }
  }

  if (run.sync) {
    lines.push('## Reporting');
    lines.push('');
    lines.push(`- **Status:** ${run.sync.status}${run.sync.dryRun ? ' (dry run)' : ''}`);
    if (run.sync.message) lines.push(`- **Message:** ${escapeMarkdown(run.sync.message)}`);
    const actions = run.sync.actions.filter((action) => action.action !== 'execution');
    for (const action of actions.slice(0, 25)) {
      const target = action.target ? ` ${action.target}` : '';
      lines.push(`- [${action.integration}] ${action.action}${target}${action.message ? `: ${escapeMarkdown(action.message)}` : ''}`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function renderHtmlReport(run: RunResult): string {
  const attention = run.results.filter((result) => result.status === 'failed' || result.status === 'error');
  const failedTotal = run.summary.failed + run.summary.error;
  const title = `${run.project} - ${run.suite ?? 'all tests'} - ${run.id}`;
  const sync = run.sync;

  const resultRows = run.results
    .map((result) => {
      const skipNote =
        result.status === 'skipped' && result.skipReason ? `<span class="skip-note">${esc(result.skipReason)}</span>` : '';
      const showArtifacts =
        result.artifacts && result.artifacts.length > 0 && result.status !== 'failed' && result.status !== 'error';
      const artifactLinks = showArtifacts
        ? `<span class="artifact-links">Screenshots: ${result.artifacts!
            .map((artifact) => `<a href="${escAttr(artifact.file)}">${esc(artifact.name)}</a>`)
            .join(', ')}</span>`
        : '';
      return `<tr>
        <td><span class="pill ${result.status}">${statusLabel(result.status)}</span></td>
        <td><strong>${esc(result.id)}</strong><span class="test-name">${esc(result.name)}</span>${skipNote}${artifactLinks}</td>
        <td>${esc(result.type)}</td>
        <td>${esc(result.severity)}</td>
        <td class="num">${esc(formatDuration(result.durationMs))}</td>
      </tr>`;
    })
    .join('\n');

  const attentionHtml =
    attention.length === 0
      ? '<p class="empty">No failures in this run.</p>'
      : attention.map((result) => renderHtmlFailure(result)).join('\n');

  const syncHtml = sync
    ? `<section class="panel">
        <div class="panel-head"><h2>Reporting</h2><span class="pill ${sync.status === 'failed' ? 'failed' : sync.status === 'ok' ? 'passed' : 'skipped'}">${esc(sync.status.toUpperCase())}${sync.dryRun ? ' / DRY RUN' : ''}</span></div>
        ${sync.message ? `<p class="muted">${esc(sync.message)}</p>` : ''}
        ${
          sync.actions.length === 0
            ? ''
            : `<ul class="sync-list">${sync.actions
                .slice(0, 40)
                .map(
                  (action) =>
                    `<li><span class="tag">${esc(action.integration)}</span><strong>${esc(action.action)}</strong>${action.target ? ` <code>${esc(action.target)}</code>` : ''}${action.message ? ` <span class="muted">${esc(action.message)}</span>` : ''}</li>`,
                )
                .join('')}</ul>`
        }
      </section>`
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --bg:#f4f3ee; --surface:#fff; --ink:#18231e; --muted:#68766f; --line:#dde3dc; --brand:#174a3c; --brand-2:#236b58; --lime:#d8f36b; --green:#17724f; --green-bg:#e2f4ea; --red:#b93127; --red-bg:#fbe8e5; --amber:#9a5b00; --amber-bg:#fdf0d8; --gray-bg:#eceeea; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif; }
  a { color:var(--brand-2); }
  .hero { background:linear-gradient(135deg,#12392f,#1c5a49); color:#fff; padding:34px 24px 64px; }
  .wrap { max-width:1120px; margin:0 auto; }
  .brand { display:flex; align-items:center; gap:10px; font-weight:800; letter-spacing:.02em; font-size:15px; }
  .brand-mark { width:28px; height:28px; border-radius:8px; background:var(--lime); color:#153b30; display:grid; place-items:center; font-weight:900; }
  .hero h1 { margin:28px 0 8px; font-size:clamp(26px,4vw,38px); line-height:1.1; letter-spacing:-.02em; }
  .hero p { margin:0; color:#cfe0d8; }
  .hero-meta { display:flex; flex-wrap:wrap; gap:8px 18px; margin-top:16px; font-size:13px; color:#d8e7df; }
  .content { padding:0 24px 48px; margin-top:-36px; }
  .cards { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:12px; }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:16px 18px; box-shadow:0 8px 24px rgba(18,45,35,.06); }
  .card .label { font-size:11px; text-transform:uppercase; letter-spacing:.09em; color:var(--muted); font-weight:700; }
  .card .value { font-size:30px; font-weight:800; line-height:1.15; margin-top:4px; font-variant-numeric:tabular-nums; }
  .card.failed .value { color:var(--red); } .card.passed .value { color:var(--green); }
  .panel { background:var(--surface); border:1px solid var(--line); border-radius:16px; padding:22px; margin-top:18px; box-shadow:0 8px 24px rgba(18,45,35,.04); }
  .panel h2 { margin:0 0 12px; font-size:18px; letter-spacing:-.01em; }
  .panel-head { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:12px; }
  .panel-head h2 { margin:0; }
  .muted { color:var(--muted); }
  .empty { color:var(--muted); margin:0; }
  table { width:100%; border-collapse:collapse; font-size:14px; }
  th { text-align:left; font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--muted); padding:8px 10px; border-bottom:1px solid var(--line); }
  td { padding:11px 10px; border-bottom:1px solid var(--line); vertical-align:top; }
  tr:last-child td { border-bottom:0; }
  .num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
  .test-name { display:block; color:var(--muted); font-size:13px; margin-top:2px; }
  .skip-note { display:block; color:#8a641f; font-size:11.5px; margin-top:3px; }
  .artifact-links { display:block; color:var(--muted); font-size:11.5px; margin-top:3px; }
  .artifact-links a { color:var(--brand-2); }
  .pill { display:inline-flex; align-items:center; border-radius:999px; padding:3px 9px; font-size:10.5px; font-weight:800; letter-spacing:.06em; white-space:nowrap; }
  .pill.passed { background:var(--green-bg); color:var(--green); }
  .pill.failed,.pill.error { background:var(--red-bg); color:var(--red); }
  .pill.skipped { background:var(--gray-bg); color:#59635d; }
  .pill.ok { background:var(--green-bg); color:var(--green); }
  .issue { border:1px solid var(--line); border-left:4px solid var(--red); border-radius:12px; padding:18px; margin-top:12px; background:#fffdfc; }
  .issue:first-of-type { margin-top:0; }
  .issue h3 { margin:0 0 4px; font-size:16px; }
  .issue-head { display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; }
  .issue-meta { color:var(--muted); font-size:13px; margin:6px 0 14px; }
  .error-box { background:#2a1a18; color:#ffe8e4; border-radius:10px; padding:12px 14px; font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; white-space:pre-wrap; overflow-wrap:anywhere; margin:10px 0 14px; }
  .issue h4 { margin:14px 0 6px; font-size:12px; text-transform:uppercase; letter-spacing:.08em; color:var(--muted); }
  .steps { list-style:none; padding:0; margin:0; }
  .steps li { padding:6px 0; border-bottom:1px dashed var(--line); font-size:13.5px; }
  .steps li:last-child { border-bottom:0; }
  .step-fail { color:var(--red); font-weight:700; }
  .shots { display:grid; grid-template-columns:repeat(auto-fill,minmax(260px,1fr)); gap:12px; margin-top:8px; }
  .shots figure { margin:0; border:1px solid var(--line); border-radius:10px; overflow:hidden; background:#fafafa; }
  .shots img { display:block; width:100%; height:auto; }
  .shots figcaption { padding:7px 10px; font-size:12px; color:var(--muted); overflow-wrap:anywhere; }
  .sync-list { list-style:none; margin:0; padding:0; }
  .sync-list li { padding:7px 0; border-bottom:1px dashed var(--line); font-size:13.5px; }
  .sync-list li:last-child { border-bottom:0; }
  .tag { display:inline-block; background:var(--gray-bg); border-radius:5px; padding:1px 6px; margin-right:6px; font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; }
  code { font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace; background:var(--gray-bg); padding:1px 5px; border-radius:4px; }
  footer { margin-top:22px; color:var(--muted); font-size:12.5px; text-align:center; }
  .no-print {}
  @media (max-width:760px) { .cards { grid-template-columns:repeat(2,minmax(0,1fr)); } .table-wrap { overflow-x:auto; } .hero { padding-bottom:58px; } }
  @media print { body { background:#fff; } .hero { background:#174a3c !important; -webkit-print-color-adjust:exact; print-color-adjust:exact; } .panel,.card { box-shadow:none; } }
</style>
</head>
<body>
<header class="hero">
  <div class="wrap">
    <div class="brand"><span class="brand-mark">P</span> ProbePilot</div>
    <h1>${esc(run.project)} test report</h1>
    <p>${esc(run.suite ? `Suite: ${run.suite}` : 'All selected tests')} &middot; <strong>${run.status === 'passed' ? 'All checks passed' : 'Failures need attention'}</strong></p>
    <div class="hero-meta">
      <span>Run <code>${esc(run.id)}</code></span>
      <span>Trigger: ${esc(triggerText(run))}</span>
      <span>Started: ${esc(run.startedAt)}</span>
      <span>Duration: ${esc(formatDuration(run.durationMs))}</span>
    </div>
  </div>
</header>
<main class="wrap content">
  <section class="cards" aria-label="Run summary">
    <div class="card"><div class="label">Total</div><div class="value">${run.summary.total}</div></div>
    <div class="card passed"><div class="label">Passed</div><div class="value">${run.summary.passed}</div></div>
    <div class="card failed"><div class="label">Failed</div><div class="value">${failedTotal}</div></div>
    <div class="card"><div class="label">Skipped</div><div class="value">${run.summary.skipped}</div></div>
    <div class="card"><div class="label">Duration</div><div class="value" style="font-size:22px;padding-top:6px">${esc(formatDuration(run.durationMs))}</div></div>
  </section>

  <section class="panel">
    <div class="panel-head"><h2>Needs attention</h2><span class="muted">${attention.length} issue${attention.length === 1 ? '' : 's'}</span></div>
    ${attentionHtml}
  </section>

  <section class="panel">
    <h2>All test results</h2>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Status</th><th>Test</th><th>Type</th><th>Severity</th><th class="num">Time</th></tr></thead>
        <tbody>${resultRows}</tbody>
      </table>
    </div>
  </section>

  ${syncHtml}

  <footer>Generated by ProbePilot on ${esc(run.finishedAt)}. This file is self-contained except for screenshots in the same run folder.</footer>
</main>
</body>
</html>
`;
}

function renderHtmlFailure(result: TestResult): string {
  const failedAssertions = result.assertions.filter((assertion) => !assertion.passed);
  const steps = result.steps ?? [];
  const artifacts = result.artifacts ?? [];

  const assertionTable =
    failedAssertions.length === 0
      ? ''
      : `<h4>Failed assertions</h4>
        <div class="table-wrap"><table>
          <thead><tr><th>Check</th><th>Expected</th><th>Actual</th></tr></thead>
          <tbody>${failedAssertions
            .map(
              (assertion) =>
                `<tr><td>${esc(assertion.description)}</td><td><code>${esc(assertion.expected)}</code></td><td><code>${esc(assertion.actual)}</code></td></tr>`,
            )
            .join('')}</tbody>
        </table></div>`;

  const stepList =
    steps.length === 0
      ? ''
      : `<h4>Steps</h4><ol class="steps">${steps
          .map(
            (step) =>
              `<li><span class="${step.status === 'failed' ? 'step-fail' : ''}">${step.status === 'failed' ? 'FAILED' : 'passed'}</span> &middot; ${esc(step.name)}${step.error ? `<div class="error-box">${esc(step.error)}</div>` : ''}</li>`,
          )
          .join('')}</ol>`;

  const shots =
    artifacts.length === 0
      ? ''
      : `<h4>Screenshots</h4><div class="shots">${artifacts
          .map(
            (artifact) =>
              `<figure><a href="${escAttr(artifact.file)}"><img src="${escAttr(artifact.file)}" alt="${escAttr(artifact.name)}" loading="lazy"></a><figcaption>${esc(artifact.name)}</figcaption></figure>`,
          )
          .join('')}</div>`;

  return `<article class="issue" id="test-${escAttr(result.id)}">
    <div class="issue-head">
      <span class="pill ${result.status}">${statusLabel(result.status)}</span>
      <h3>${esc(result.id)}: ${esc(result.name)}</h3>
    </div>
    <p class="issue-meta">${esc(result.type)} test &middot; severity ${esc(result.severity)} &middot; ${esc(formatDuration(result.durationMs))} &middot; tags: ${esc(result.tags.join(', ') || 'none')}</p>
    ${result.error ? `<div class="error-box">${esc(result.error)}</div>` : ''}
    ${assertionTable}
    ${stepList}
    ${shots}
  </article>`;
}

function detailText(result: TestResult): string {
  const parts: string[] = [];
  if (result.error) parts.push(result.error);
  if (result.skipReason) parts.push(result.skipReason);
  const failedAssertions = result.assertions.filter((assertion) => !assertion.passed);
  for (const assertion of failedAssertions) {
    parts.push(`${assertion.description}: expected ${assertion.expected}, got ${assertion.actual}`);
  }
  for (const step of result.steps ?? []) {
    if (step.status === 'failed') parts.push(`Step ${step.name}: ${step.error ?? 'failed'}`);
  }
  return parts.join('\n');
}

function statusLabel(status: TestResult['status']): string {
  switch (status) {
    case 'passed':
      return 'PASSED';
    case 'failed':
      return 'FAILED';
    case 'error':
      return 'ERROR';
    case 'skipped':
      return 'SKIPPED';
  }
}

function triggerText(run: RunResult): string {
  if (run.trigger === 'schedule' && run.scheduleName) return `schedule (${run.scheduleName})`;
  return run.trigger;
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escAttr(value: string): string {
  return esc(value).replace(/\n/g, ' ');
}

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeMarkdown(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 3)}...` : value;
}
