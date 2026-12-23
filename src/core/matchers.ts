import { summarize } from './assertions.js';

export interface StringMatcher {
  equals?: unknown;
  contains?: unknown;
  matches?: unknown;
  [key: string]: unknown;
}

export interface MatchResult {
  passed: boolean;
  expected: string;
  actual: string;
  error?: string;
}

/** Compare a text value with exactly one of equals, contains or matches. */
export function matchString(actual: string, matcher: StringMatcher, label: string, trim = true): MatchResult {
  const value = trim ? actual.trim() : actual;
  const shownActual = JSON.stringify(value);

  if (matcher.equals !== undefined) {
    const expected = String(matcher.equals);
    const expectedShown = JSON.stringify(trim ? expected.trim() : expected);
    const passed = trim ? value === expected.trim() : value === expected;
    return {
      passed,
      expected: `${label} equals ${expectedShown}`,
      actual: shownActual,
      error: passed ? undefined : `Expected ${label} to equal ${expectedShown}, got ${shownActual}.`,
    };
  }
  if (matcher.contains !== undefined) {
    const expected = String(matcher.contains);
    const passed = value.includes(expected);
    return {
      passed,
      expected: `${label} contains ${JSON.stringify(expected)}`,
      actual: shownActual,
      error: passed ? undefined : `Expected ${label} to contain ${JSON.stringify(expected)}, got ${shownActual}.`,
    };
  }
  if (matcher.matches !== undefined) {
    const pattern = String(matcher.matches);
    const passed = new RegExp(pattern).test(value);
    return {
      passed,
      expected: `${label} matches /${pattern}/`,
      actual: shownActual,
      error: passed ? undefined : `Expected ${label} to match /${pattern}/, got ${shownActual}.`,
    };
  }

  return {
    passed: false,
    expected: `${label} equals, contains or matches a value`,
    actual: summarize(actual),
    error: `Step has no equals, contains or matches check for ${label}.`,
  };
}
