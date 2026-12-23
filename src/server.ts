import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { loadTests } from './config/load.js';
import { runProbe } from './core/engine.js';
import { ConfigError, errorMessage } from './core/errors.js';
import { selectTests } from './core/selection.js';
import { RunStore } from './core/store.js';
import type { ProbeConfig, RunTrigger, TestCase } from './core/types.js';
import { startScheduler, type ScheduledRun } from './scheduler.js';

export interface ServerOptions {
  config: ProbeConfig;
  rootDir: string;
  env: NodeJS.ProcessEnv;
  host?: string;
  port?: number;
  /** Set to false in tests to skip cron jobs. */
  scheduler?: boolean;
}

export interface ServerHandle {
  url: string;
  port: number;
  schedules: ScheduledRun[];
  close(): Promise<void>;
}

interface RunRequest {
  suite?: string;
  trigger: RunTrigger;
  scheduleName?: string;
}

/**
 * Start the local ProbePilot dashboard, JSON API and optional scheduler.
 * There is no login on this server. Keep the default 127.0.0.1 host unless a
 * trusted reverse proxy adds authentication in front of it.
 */
export async function startServer(options: ServerOptions): Promise<ServerHandle> {
  const { config, rootDir, env } = options;
  const loadedTests = await loadTests(path.resolve(rootDir, config.testDir), env);
  const tests = loadedTests.tests;
  const store = new RunStore(rootDir);
  const reportsDir = path.resolve(rootDir, config.reports.directory);
  const dashboardDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dashboard');
  const app = express();
  const schedules: ScheduledRun[] = [];
  let activeRun: { suite?: string; trigger: RunTrigger } | null = null;

  const executeRun = async (request: RunRequest) => {
    activeRun = { suite: request.suite, trigger: request.trigger };
    try {
      return await runProbe({
        config,
        rootDir,
        env,
        suite: request.suite,
        trigger: request.trigger,
        scheduleName: request.scheduleName,
      });
    } finally {
      activeRun = null;
    }
  };

  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'probepilot' });
  });

  app.get('/api/overview', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      project: config.project,
      generatedAt: new Date().toISOString(),
      counts: {
        total: tests.length,
        byType: countByType(tests),
      },
      tests: tests.map((test) => ({
        id: test.id,
        name: test.name,
        type: test.type,
        severity: test.severity,
        tags: test.tags,
        description: test.description,
      })),
      suites: Object.entries(config.suites).map(([name, suite]) => ({
        name,
        count: selectTests(tests, { suite: name }, config.suites).length,
        tags: suite.tags ?? [],
        types: suite.types ?? [],
      })),
      schedules: config.schedule.map((item) => {
        const running = schedules.find((job) => job.name === item.name);
        return {
          name: item.name,
          cron: item.cron,
          suite: item.suite,
          enabled: item.enabled,
          timezone: item.timezone ?? config.scheduler.timezone,
          nextRun: running?.nextRun()?.toISOString() ?? null,
        };
      }),
      integrations: {
        sync: config.integrations.sync,
        jira: {
          enabled: config.integrations.jira.enabled,
          dryRun: config.integrations.jira.dryRun,
          dedupe: config.integrations.jira.dedupe,
        },
        zephyr: {
          enabled: config.integrations.zephyr.enabled,
          dryRun: config.integrations.zephyr.dryRun,
          autoCreateTestCases: config.integrations.zephyr.autoCreateTestCases,
        },
      },
      reportsDirectory: config.reports.directory,
    });
  });

  app.get('/api/runs', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ runs: await store.list(50), active: activeRun !== null });
    } catch (error) {
      next(error);
    }
  });

  app.get('/api/runs/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const run = await store.get(String(req.params.id ?? ''));
      if (!run) {
        res.status(404).json({ error: 'Run not found.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ run });
    } catch (error) {
      next(error);
    }
  });

  app.post('/api/runs', async (req: Request, res: Response) => {
    const rawSuite = req.body?.suite;
    if (rawSuite !== undefined && typeof rawSuite !== 'string') {
      res.status(400).json({ error: 'Field "suite" must be a string.' });
      return;
    }
    const suite = typeof rawSuite === 'string' && rawSuite.trim() !== '' ? rawSuite.trim() : undefined;
    if (suite && !(suite in config.suites)) {
      res.status(400).json({ error: `Unknown suite "${suite}".` });
      return;
    }
    if (activeRun) {
      res.status(409).json({ error: 'A test run is already in progress. Wait for it to finish.' });
      return;
    }

    try {
      const run = await executeRun({ suite, trigger: 'manual' });
      res.status(201).json({ run });
    } catch (error) {
      if (error instanceof ConfigError) {
        res.status(400).json({ error: error.message });
        return;
      }
      console.error('[server] Manual run failed:', error);
      res.status(500).json({ error: errorMessage(error) });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use('/artifacts', express.static(reportsDir, { fallthrough: false, index: false }));
  app.use(express.static(dashboardDir, { index: 'index.html' }));

  app.use((_req: Request, res: Response) => {
    res.status(404).type('text').send('Not found');
  });

  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const status = typeof error === 'object' && error !== null && 'status' in error ? Number((error as { status: unknown }).status) : 500;
    if (status === 400) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }
    if (status === 404) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    console.error('[server] Request failed:', error);
    res.status(500).json({ error: 'Unexpected server error.' });
  });

  if (options.scheduler !== false) {
    schedules.push(
      ...startScheduler(config, async (schedule) => {
        if (activeRun) {
          console.warn(`[scheduler] Skipping "${schedule.name}" because a run is already in progress.`);
          return;
        }
        const run = await executeRun({ suite: schedule.suite, trigger: 'schedule', scheduleName: schedule.name });
        console.log(
          `[scheduler] ${schedule.name}: ${run.status} (${run.summary.passed}/${run.summary.total} passed, ${run.summary.skipped} skipped) - run ${run.id}`,
        );
      }),
    );
  }

  const server: Server = createServer(app);
  const host = options.host ?? '127.0.0.1';
  const wantedPort = options.port ?? 4310;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(wantedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : wantedPort;

  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    schedules,
    async close() {
      for (const job of schedules) job.stop();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function countByType(tests: TestCase[]): Record<string, number> {
  const counts: Record<string, number> = { api: 0, db: 0, web: 0, mobile: 0 };
  for (const test of tests) counts[test.type] = (counts[test.type] ?? 0) + 1;
  return counts;
}
