import { Cron } from 'croner';
import type { ProbeConfig, ScheduleConfig } from './core/types.js';

export interface ScheduledRun {
  name: string;
  cron: string;
  suite: string;
  timezone?: string;
  nextRun(): Date | null;
  stop(): void;
}

/**
 * Start every enabled schedule from the config. Croner keeps the next run in
 * memory; nothing is written to the system crontab.
 */
export function startScheduler(
  config: ProbeConfig,
  onRun: (schedule: ScheduleConfig) => Promise<void>,
  logger: Pick<Console, 'info' | 'error'> = console,
): ScheduledRun[] {
  const started: ScheduledRun[] = [];

  for (const schedule of config.schedule) {
    if (!schedule.enabled) continue;
    const timezone = schedule.timezone ?? config.scheduler.timezone;
    const job = new Cron(schedule.cron, { timezone, protect: true }, async () => {
      try {
        await onRun(schedule);
      } catch (error) {
        logger.error(
          `[scheduler] ${schedule.name} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    });

    started.push({
      name: schedule.name,
      cron: schedule.cron,
      suite: schedule.suite,
      timezone,
      nextRun: () => job.nextRun(),
      stop: () => job.stop(),
    });
  }

  return started;
}
