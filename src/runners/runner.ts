import type { RunnerContext, RunnerOutcome, TestCase } from '../core/types.js';

export interface TestRunner {
  run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome>;
  dispose?(): Promise<void>;
}
