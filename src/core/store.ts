import { randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RunResult, RunSummaryCounts, SyncResult, RunTrigger } from './types.js';

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;

export interface RunListItem {
  id: string;
  suite?: string;
  trigger: RunTrigger;
  scheduleName?: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  status: 'passed' | 'failed';
  summary: RunSummaryCounts;
  sync?: Pick<SyncResult, 'status' | 'dryRun' | 'message'>;
}

/** File-based run history. No database or server is needed for local use. */
export class RunStore {
  readonly directory: string;

  constructor(rootDir: string) {
    this.directory = path.join(rootDir, '.probepilot', 'runs');
  }

  async save(run: RunResult): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const target = this.filePath(run.id);
    const temporary = `${target}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    await rename(temporary, target);
  }

  async get(id: string): Promise<RunResult | null> {
    if (!SAFE_ID.test(id)) return null;
    try {
      const text = await readFile(this.filePath(id), 'utf8');
      return JSON.parse(text) as RunResult;
    } catch (error) {
      if (isEnoent(error)) return null;
      throw error;
    }
  }

  async list(limit = 100): Promise<RunListItem[]> {
    let entries: string[];
    try {
      entries = await readdir(this.directory);
    } catch (error) {
      if (isEnoent(error)) return [];
      throw error;
    }

    const items: RunListItem[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json') || entry.endsWith('.tmp')) continue;
      try {
        const text = await readFile(path.join(this.directory, entry), 'utf8');
        const run = JSON.parse(text) as RunResult;
        items.push({
          id: run.id,
          suite: run.suite,
          trigger: run.trigger,
          scheduleName: run.scheduleName,
          startedAt: run.startedAt,
          finishedAt: run.finishedAt,
          durationMs: run.durationMs,
          status: run.status,
          summary: run.summary,
          sync: run.sync
            ? { status: run.sync.status, dryRun: run.sync.dryRun, message: run.sync.message }
            : undefined,
        });
      } catch {
        // Ignore a damaged history file so one bad run never hides the others.
      }
    }

    items.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    return items.slice(0, limit);
  }

  private filePath(id: string): string {
    return path.join(this.directory, `${id}.json`);
  }
}

export function createRunId(date = new Date()): string {
  const stamp = date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .slice(0, 15);
  return `${stamp}-${randomBytes(3).toString('hex')}`;
}

function isEnoent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT';
}
