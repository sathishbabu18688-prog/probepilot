import path from 'node:path';
import type { RunResult } from '../core/types.js';
import { formatDuration, reportFilename } from './reporters.js';

export function printRunSummary(run: RunResult, reportDirectory: string): void {
  const lines: string[] = [];
  const suite = run.suite ?? 'all tests';
  lines.push('');
  lines.push(`ProbePilot run ${run.id}`);
  lines.push(`Project: ${run.project} | Suite: ${suite} | Trigger: ${run.trigger}${run.scheduleName ? ` (${run.scheduleName})` : ''}`);
  lines.push('');

  for (const result of run.results) {
    lines.push(`${statusTag(result.status)} ${result.id}  ${result.name} (${formatDuration(result.durationMs)})`);
    if (result.status === 'failed' || result.status === 'error') {
      if (result.error) lines.push(`       ${firstLine(result.error)}`);
    } else if (result.status === 'skipped' && result.skipReason) {
      lines.push(`       ${result.skipReason}`);
    }
  }

  const { summary } = run;
  lines.push('');
  lines.push(
    `${run.status === 'passed' ? 'PASSED' : 'FAILED'}: ${summary.passed} passed, ${summary.failed} failed, ${summary.error} errors, ${summary.skipped} skipped (${summary.total} total) in ${formatDuration(run.durationMs)}`,
  );

  const reportFiles = run.reportFormats
    .map((format) => reportFilename(format))
    .filter((filename) => filename.length > 0);
  if (reportFiles.length > 0) {
    lines.push(`Reports: ${reportDirectory}`);
    lines.push(`         ${reportFiles.join(', ')}`);
  }

  if (run.sync) {
    const tag = run.sync.status.toUpperCase();
    lines.push(`Reporting: ${tag}${run.sync.dryRun ? ' (dry run)' : ''}${run.sync.message ? ` - ${run.sync.message}` : ''}`);
    for (const action of run.sync.actions.filter((item) => item.action === 'failed')) {
      lines.push(`  ! [${action.integration}] ${action.testId ? `${action.testId}: ` : ''}${action.message ?? 'failed'}`);
    }
  }
  lines.push('');
  console.log(lines.join('\n'));
}

export function printValidateSummary(input: {
  project: string;
  configPath: string;
  testDir: string;
  testCount: number;
  suiteCounts: Array<{ name: string; count: number }>;
  scheduleCount: number;
  reportDirectory: string;
}): void {
  console.log(`Config OK: ${input.configPath}`);
  console.log(`Project: ${input.project}`);
  console.log(`Tests: ${input.testCount} in ${input.testDir}`);
  if (input.suiteCounts.length > 0) {
    console.log(`Suites: ${input.suiteCounts.map((suite) => `${suite.name} (${suite.count})`).join(', ')}`);
  }
  console.log(`Schedules: ${input.scheduleCount}`);
  console.log(`Reports will be written to: ${input.reportDirectory}`);
}

export function reportDirectoryFor(rootDir: string, reportsDirectory: string, runId: string): string {
  return path.resolve(rootDir, reportsDirectory, runId);
}

function statusTag(status: string): string {
  switch (status) {
    case 'passed':
      return '[PASS] ';
    case 'failed':
      return '[FAIL] ';
    case 'skipped':
      return '[SKIP] ';
    case 'error':
      return '[ERROR]';
    default:
      return '[????] ';
  }
}

function firstLine(value: string): string {
  const line = value.split('\n')[0].trim();
  return line.length > 220 ? `${line.slice(0, 217)}...` : line;
}
