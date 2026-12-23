import { errorMessage } from '../core/errors.js';
import type {
  ProbeConfig,
  RunResult,
  SyncAction,
  SyncResult,
  TestCase,
  ZephyrSyncSummary,
} from '../core/types.js';
import { syncJira } from './jira.js';
import { syncZephyr } from './zephyr.js';

export interface SyncRunInput {
  run: RunResult;
  tests: TestCase[];
  config: ProbeConfig;
  rootDir: string;
  /** Force dry-run for every enabled integration (CLI --dry-run-sync). */
  dryRun?: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Send failures to Jira and/or test results to Zephyr. Never throws: sync
 * problems are returned in SyncResult so the test results stay available.
 */
export async function syncRun(input: SyncRunInput): Promise<SyncResult> {
  const { run, tests, config, rootDir } = input;
  const { jira, zephyr } = config.integrations;
  const forceDryRun = input.dryRun === true;
  const actions: SyncAction[] = [];
  const warnings: string[] = [];

  if (!config.integrations.sync) {
    return { status: 'skipped', message: 'Result sync is turned off in the config.', actions };
  }
  if (!jira.enabled && !zephyr.enabled) {
    return { status: 'skipped', message: 'No reporting integration is enabled.', actions };
  }

  const result: SyncResult = {
    status: 'ok',
    dryRun: forceDryRun || (jira.enabled || jira.dryRun) && (zephyr.enabled || zephyr.dryRun),
    actions,
    warnings,
  };
  const messages: string[] = [];
  let anyFailed = false;
  let anySucceeded = false;

  if (jira.enabled) {
    try {
      const jiraSummary = await syncJira(
        run,
        { ...jira, dryRun: jira.dryRun || forceDryRun },
        input.fetchImpl,
      );
      result.jira = jiraSummary;
      actions.push(...jiraSummary.items);
      if (jiraSummary.failed > 0) anyFailed = true;
      if (jiraSummary.created + jiraSummary.commented + jiraSummary.planned > 0) anySucceeded = true;
      if (jiraSummary.planned > 0) {
        messages.push(`Jira (dry run): ${jiraSummary.planned} bug(s) planned`);
      } else if (jiraSummary.created + jiraSummary.commented + jiraSummary.failed === 0) {
        messages.push('Jira: no matching failures to report');
      } else {
        messages.push(
          `Jira: ${jiraSummary.created} created, ${jiraSummary.commented} updated, ${jiraSummary.failed} failed`,
        );
      }
    } catch (error) {
      anyFailed = true;
      warnings.push(`Jira sync failed: ${errorMessage(error)}`);
    }
  }

  if (zephyr.enabled) {
    try {
      const zephyrSummary: ZephyrSyncSummary = await syncZephyr({
        run,
        tests,
        zephyr: { ...zephyr, dryRun: zephyr.dryRun || forceDryRun },
        projectName: config.project.name,
        rootDir,
        fetchImpl: input.fetchImpl,
      });
      result.zephyr = zephyrSummary;
      actions.push(...zephyrSummary.items);
      if (zephyrSummary.failed > 0) anyFailed = true;
      if (zephyrSummary.executed + zephyrSummary.planned + zephyrSummary.testCasesCreated > 0) anySucceeded = true;
      if (zephyrSummary.planned > 0) {
        messages.push(`Zephyr (dry run): ${zephyrSummary.planned} result(s) planned`);
      } else if (zephyrSummary.cycleKey) {
        messages.push(
          `Zephyr: cycle ${zephyrSummary.cycleKey}, ${zephyrSummary.executed} result(s) sent, ${zephyrSummary.testCasesCreated} test case(s) created, ${zephyrSummary.failed} failed`,
        );
      } else if (zephyrSummary.failed > 0) {
        messages.push(`Zephyr: failed (${zephyrSummary.failed} error(s))`);
      }
    } catch (error) {
      anyFailed = true;
      warnings.push(`Zephyr sync failed: ${errorMessage(error)}`);
    }
  }

  if (anyFailed) {
    result.status = anySucceeded ? 'partial' : 'failed';
  } else {
    result.status = 'ok';
  }
  result.dryRun = forceDryRun || (jira.enabled && jira.dryRun && (!zephyr.enabled || zephyr.dryRun));
  result.message = [...messages, ...warnings].join('. ') || undefined;
  return result;
}
