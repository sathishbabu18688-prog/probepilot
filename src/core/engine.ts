import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { loadTests } from '../config/load.js';
import { errorMessage, ConfigError } from './errors.js';
import { selectTests } from './selection.js';
import { createRunId, RunStore } from './store.js';
import type {
  RunnerContext,
  RunnerOutcome,
  RunOptions,
  RunResult,
  RunSummaryCounts,
  TestCase,
  TestResult,
  TestType,
} from './types.js';
import { syncRun } from '../integrations/sync.js';
import { writeReports } from '../reporting/reporters.js';
import { createApiRunner } from '../runners/api.js';
import { DbRunner } from '../runners/db.js';
import { MobileRunner } from '../runners/mobile.js';
import type { TestRunner } from '../runners/runner.js';
import { WebRunner } from '../runners/web.js';

const SAFE_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

/**
 * Execute the selected tests, sync results to Jira/Zephyr when configured,
 * write reports, and save the run to local history.
 */
export async function runProbe(options: RunOptions): Promise<RunResult> {
  const { config, rootDir } = options;
  const env = options.env;
  const loaded = await loadTests(path.resolve(rootDir, config.testDir), env);

  const selected = selectTests(
    loaded.tests,
    {
      suite: options.suite,
      types: options.types,
      tags: options.tags,
      ids: options.ids,
    },
    config.suites,
  );
  if (selected.length === 0) {
    throw new ConfigError(
      `No tests matched${options.suite ? ` suite "${options.suite}"` : ''}. Check the suite rules, tags, types and ids.`,
    );
  }

  const runStarted = new Date();
  const runId = options.runId ?? createRunId(runStarted);
  if (!SAFE_RUN_ID.test(runId)) {
    throw new ConfigError('Run ids may only use letters, numbers, dots, dashes and underscores.');
  }

  const artifactDir = path.resolve(rootDir, config.reports.directory, runId);
  await mkdir(artifactDir, { recursive: true });

  const trigger = options.trigger ?? 'manual';
  const runners = new Map<TestType, TestRunner>();
  const results: TestResult[] = [];

  const getRunner = (type: TestType): TestRunner => {
    let runner = runners.get(type);
    if (!runner) {
      switch (type) {
        case 'api':
          runner = createApiRunner();
          break;
        case 'db':
          runner = new DbRunner();
          break;
        case 'web':
          runner = new WebRunner();
          break;
        case 'mobile':
          runner = new MobileRunner();
          break;
      }
      runners.set(type, runner);
    }
    return runner;
  };

  const context: RunnerContext = {
    runId,
    artifactDir,
    config,
    rootDir,
    env,
    fetchImpl: options.fetchImpl ?? fetch,
  };

  let runEnded = runStarted;
  try {
    for (const test of selected) {
      results.push(await executeTest(test, getRunner(test.type), context));
    }
    runEnded = new Date();

    const summary = summarize(results);
    const run: RunResult = {
      id: runId,
      project: config.project.name,
      suite: options.suite,
      trigger,
      scheduleName: options.scheduleName,
      startedAt: runStarted.toISOString(),
      finishedAt: runEnded.toISOString(),
      durationMs: Math.max(0, runEnded.getTime() - runStarted.getTime()),
      status: summary.failed + summary.error > 0 ? 'failed' : 'passed',
      summary,
      results,
      reportFormats: [...config.reports.formats],
    };

    if (options.sync === false) {
      run.sync = { status: 'skipped', message: 'Result sync was turned off for this run.', actions: [] };
    } else {
      try {
        run.sync = await syncRun({
          run,
          tests: selected,
          config,
          rootDir,
          dryRun: options.dryRunSync,
          fetchImpl: options.fetchImpl,
        });
      } catch (error) {
        run.sync = {
          status: 'failed',
          message: `Result sync failed: ${errorMessage(error)}`,
          actions: [],
        };
      }
    }

    await writeReports(run, config, rootDir);
    const store = new RunStore(rootDir);
    await store.save(run);

    return run;
  } finally {
    for (const runner of runners.values()) {
      if (runner.dispose) {
        await runner.dispose().catch(() => undefined);
      }
    }
  }
}

async function executeTest(test: TestCase, runner: TestRunner, context: RunnerContext): Promise<TestResult> {
  const startedAt = new Date();
  const started = performance.now();
  let outcome: RunnerOutcome;

  try {
    outcome = await runner.run(test, context);
  } catch (error) {
    outcome = {
      status: 'error',
      assertions: [],
      error: errorMessage(error),
    };
  }

  const finishedAt = new Date();
  const result: TestResult = {
    id: test.id,
    name: test.name,
    type: test.type,
    severity: test.severity,
    tags: [...test.tags],
    status: outcome.status,
    durationMs: Math.max(0, Math.round(performance.now() - started)),
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    assertions: outcome.assertions,
  };
  if (outcome.error !== undefined) result.error = outcome.error;
  if (outcome.skipReason !== undefined) result.skipReason = outcome.skipReason;
  if (outcome.steps && outcome.steps.length > 0) result.steps = outcome.steps;
  if (outcome.artifacts && outcome.artifacts.length > 0) result.artifacts = outcome.artifacts;
  return result;
}

function summarize(results: TestResult[]): RunSummaryCounts {
  const summary: RunSummaryCounts = { total: results.length, passed: 0, failed: 0, skipped: 0, error: 0 };
  for (const result of results) summary[result.status] += 1;
  return summary;
}
