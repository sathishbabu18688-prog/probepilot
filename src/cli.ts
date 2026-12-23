#!/usr/bin/env node
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { loadConfig, loadTests } from './config/load.js';
import { runProbe } from './core/engine.js';
import { ConfigError, errorMessage } from './core/errors.js';
import { selectTests } from './core/selection.js';
import { TEST_TYPES, type RunTrigger, type TestType } from './core/types.js';
import { printRunSummary, printValidateSummary, reportDirectoryFor } from './reporting/console.js';
import { startServer } from './server.js';

interface RunCliOptions {
  config: string;
  suite?: string;
  type?: string;
  tag?: string;
  id?: string;
  trigger: string;
  sync: boolean;
  dryRunSync?: boolean;
  json?: boolean;
}

interface ServeCliOptions {
  config: string;
  port: string;
  host: string;
  scheduler: boolean;
}

interface ValidateCliOptions {
  config: string;
}

const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version?: string;
};

const program = new Command();

program
  .name('probepilot')
  .description('Open-source testing agent for APIs, databases, web apps and mobile apps.')
  .version(packageJson.version ?? '0.0.0', '-V, --version', 'Show the ProbePilot version')
  .showHelpAfterError('(run with --help for usage)');

program
  .command('run')
  .description('Run tests, sync results, and write reports')
  .option('-c, --config <path>', 'Path to the config file', 'probepilot.config.yaml')
  .option('-s, --suite <name>', 'Suite name from the config (default: all tests)')
  .option('-t, --type <types>', 'Comma-separated test types: api, db, web, mobile')
  .option('--tag <tags>', 'Comma-separated tags. A test needs at least one')
  .option('--id <ids>', 'Comma-separated test ids')
  .option('--trigger <trigger>', 'manual or ci', 'manual')
  .option('--no-sync', 'Do not send results to Jira or Zephyr')
  .option('--dry-run-sync', 'Build the Jira and Zephyr payloads without sending them')
  .option('--json', 'Print the full run result as JSON')
  .action(async (options: RunCliOptions) => {
    if (options.trigger !== 'manual' && options.trigger !== 'ci') {
      throw new ConfigError('--trigger must be "manual" or "ci".');
    }
    const loaded = await loadConfig(options.config);
    const types = parseTypes(options.type);
    const tags = parseList(options.tag);
    const ids = parseList(options.id);

    const run = await runProbe({
      config: loaded.config,
      rootDir: loaded.rootDir,
      env: process.env,
      suite: options.suite,
      types,
      tags,
      ids,
      trigger: options.trigger as RunTrigger,
      sync: options.sync,
      dryRunSync: options.dryRunSync === true,
    });

    if (options.json) {
      console.log(JSON.stringify(run, null, 2));
    } else {
      printRunSummary(run, reportDirectoryFor(loaded.rootDir, loaded.config.reports.directory, run.id));
    }

    if (run.status === 'failed' || run.sync?.status === 'failed' || run.sync?.status === 'partial') {
      process.exitCode = 1;
    }
  });

program
  .command('serve')
  .description('Start the local dashboard, API and scheduler')
  .option('-c, --config <path>', 'Path to the config file', 'probepilot.config.yaml')
  .option('-p, --port <port>', 'Port to listen on', String(process.env.PORT ?? 4310))
  .option('--host <host>', 'Host interface to bind', process.env.HOST ?? '127.0.0.1')
  .option('--no-scheduler', 'Do not start scheduled regression runs')
  .action(async (options: ServeCliOptions) => {
    const port = Number(options.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new ConfigError('--port must be a whole number between 0 and 65535.');
    }
    const loaded = await loadConfig(options.config);
    const server = await startServer({
      config: loaded.config,
      rootDir: loaded.rootDir,
      env: process.env,
      host: options.host,
      port,
      scheduler: options.scheduler,
    });

    console.log('');
    console.log(`ProbePilot dashboard: ${server.url}`);
    console.log(`Project: ${loaded.config.project.name} | Config: ${loaded.configPath}`);
    console.log(
      `Scheduler: ${server.schedules.length} active job${server.schedules.length === 1 ? '' : 's'}${
        server.schedules.length > 0
          ? ` (${server.schedules.map((job) => `${job.name} -> ${job.nextRun()?.toISOString() ?? 'no next run'}`).join('; ')})`
          : ''
      }`,
    );
    console.log('Keep this process running. Press Ctrl+C to stop.');
    console.log('');

    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      console.log('\nStopping ProbePilot...');
      await server.close();
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown());
    process.on('SIGTERM', () => void shutdown());
  });

program
  .command('validate')
  .description('Validate the config and test files without running tests')
  .option('-c, --config <path>', 'Path to the config file', 'probepilot.config.yaml')
  .action(async (options: ValidateCliOptions) => {
    const loaded = await loadConfig(options.config);
    const testDir = path.resolve(loaded.rootDir, loaded.config.testDir);
    const loadedTests = await loadTests(testDir, process.env);
    const suiteCounts = Object.entries(loaded.config.suites).map(([name]) => ({
      name,
      count: selectTests(loadedTests.tests, { suite: name }, loaded.config.suites).length,
    }));
    printValidateSummary({
      project: loaded.config.project.name,
      configPath: loaded.configPath,
      testDir,
      testCount: loadedTests.tests.length,
      suiteCounts,
      scheduleCount: loaded.config.schedule.filter((schedule) => schedule.enabled).length,
      reportDirectory: path.resolve(loaded.rootDir, loaded.config.reports.directory),
    });
  });

async function main(): Promise<void> {
  if (process.argv.length <= 2) {
    program.outputHelp();
    return;
  }
  await program.parseAsync(process.argv);
}

main().catch((error: unknown) => {
  console.error(`Error: ${errorMessage(error)}`);
  process.exitCode = error instanceof ConfigError ? 2 : 1;
});

function parseList(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return parts.length > 0 ? parts : undefined;
}

function parseTypes(value: string | undefined): TestType[] | undefined {
  const parts = parseList(value);
  if (!parts) return undefined;
  for (const part of parts) {
    if (!(TEST_TYPES as readonly string[]).includes(part)) {
      throw new ConfigError(`Unknown test type "${part}". Use api, db, web or mobile.`);
    }
  }
  return parts as TestType[];
}
