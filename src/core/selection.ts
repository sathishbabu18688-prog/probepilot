import { ConfigError } from './errors.js';
import type { SuiteConfig, TestCase, TestType } from './types.js';

export interface Selection {
  suite?: string;
  types?: TestType[];
  tags?: string[];
  ids?: string[];
}

/**
 * Select tests for a run. The suite rules combine with AND. Inside one rule,
 * any listed tag or id matches (OR). CLI filters are applied after the suite.
 */
export function selectTests(tests: TestCase[], selection: Selection, suites: Record<string, SuiteConfig>): TestCase[] {
  let selected = tests;

  if (selection.suite) {
    const suite = suites[selection.suite];
    if (!suite) {
      const available = Object.keys(suites);
      throw new ConfigError(
        `Unknown suite "${selection.suite}". ${available.length > 0 ? `Available suites: ${available.join(', ')}.` : 'No suites are defined in the config.'}`,
      );
    }
    selected = selected.filter((test) => matchesSuite(test, suite));
  }

  if (selection.types && selection.types.length > 0) {
    const types = new Set(selection.types);
    selected = selected.filter((test) => types.has(test.type));
  }
  if (selection.tags && selection.tags.length > 0) {
    const tags = new Set(selection.tags);
    selected = selected.filter((test) => test.tags.some((tag) => tags.has(tag)));
  }
  if (selection.ids && selection.ids.length > 0) {
    const ids = new Set(selection.ids);
    selected = selected.filter((test) => ids.has(test.id));
  }

  return selected;
}

function matchesSuite(test: TestCase, suite: SuiteConfig): boolean {
  if (suite.ids && suite.ids.length > 0 && !suite.ids.includes(test.id)) return false;
  if (suite.types && suite.types.length > 0 && !suite.types.includes(test.type)) return false;
  if (suite.tags && suite.tags.length > 0 && !test.tags.some((tag) => suite.tags?.includes(tag))) return false;
  return true;
}
