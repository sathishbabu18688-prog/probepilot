import { isDeepStrictEqual } from 'node:util';
import type { Assertion, AssertionResult } from './types.js';

type AssertionOperator = Exclude<keyof Assertion, 'source' | 'description'>;

const OPERATORS: AssertionOperator[] = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'matches',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'hasLength',
  'exists',
];

/**
 * Resolve a value with a small path syntax: dot notes and array indexes.
 * Examples: "status", "json.items[0].name", "headers.content-type", "rows.0.count".
 */
export function getPath(input: unknown, path: string | undefined): unknown {
  if (!path || path === '.' || path === '$') return input;
  const normalized = path.replace(/^\$\.?/, '');
  const segments = normalized
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter((segment) => segment.length > 0);

  let current: unknown = input;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function evaluateAssertion(assertion: Assertion, context: unknown): AssertionResult {
  const source = assertion.source;
  const actualValue = getPath(context, source);
  const sourceLabel = source && source !== '.' ? source : 'value';
  const operators = OPERATORS.filter((operator) => assertion[operator] !== undefined);

  if (operators.length !== 1) {
    return {
      description: assertion.description ?? `Assertion on ${sourceLabel}`,
      passed: false,
      expected: 'exactly one assertion operator',
      actual: `${operators.length} operators configured`,
    };
  }

  const operator = operators[0];
  const expected = assertion[operator];
  let passed = false;

  switch (operator) {
    case 'equals':
      passed = isDeepStrictEqual(actualValue, expected);
      break;
    case 'notEquals':
      passed = !isDeepStrictEqual(actualValue, expected);
      break;
    case 'contains':
      passed = containsValue(actualValue, expected);
      break;
    case 'notContains':
      passed = !containsValue(actualValue, expected);
      break;
    case 'matches':
      passed = new RegExp(String(expected)).test(stringify(actualValue));
      break;
    case 'greaterThan':
      passed = isNumber(actualValue) && actualValue > Number(expected);
      break;
    case 'greaterThanOrEqual':
      passed = isNumber(actualValue) && actualValue >= Number(expected);
      break;
    case 'lessThan':
      passed = isNumber(actualValue) && actualValue < Number(expected);
      break;
    case 'lessThanOrEqual':
      passed = isNumber(actualValue) && actualValue <= Number(expected);
      break;
    case 'hasLength':
      passed =
        (typeof actualValue === 'string' || Array.isArray(actualValue)) &&
        actualValue.length === Number(expected);
      break;
    case 'exists':
      passed = (actualValue !== undefined && actualValue !== null) === Boolean(expected);
      break;
  }

  return {
    description: assertion.description ?? describeAssertion(operator, sourceLabel, expected),
    passed,
    expected: `${sourceLabel} ${operatorSymbol(operator)} ${summarize(expected)}`.trim(),
    actual: summarize(actualValue),
  };
}

export function evaluateAssertions(assertions: Assertion[] | undefined, context: unknown): AssertionResult[] {
  return (assertions ?? []).map((assertion) => evaluateAssertion(assertion, context));
}

function containsValue(actual: unknown, expected: unknown): boolean {
  if (typeof actual === 'string') {
    return actual.includes(String(expected));
  }
  if (Array.isArray(actual)) {
    return actual.some((item) => isDeepStrictEqual(item, expected) || (typeof item === 'string' && item.includes(String(expected))));
  }
  return false;
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  const json = JSON.stringify(value);
  return json === undefined ? String(value) : json;
}

export function summarize(value: unknown, maxLength = 240): string {
  if (value === undefined) return 'undefined';
  let text: string;
  if (typeof value === 'string') {
    text = JSON.stringify(value);
  } else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

function operatorSymbol(operator: AssertionOperator): string {
  switch (operator) {
    case 'equals':
      return 'equals';
    case 'notEquals':
      return 'does not equal';
    case 'contains':
      return 'contains';
    case 'notContains':
      return 'does not contain';
    case 'matches':
      return 'matches';
    case 'greaterThan':
      return '>';
    case 'greaterThanOrEqual':
      return '>=';
    case 'lessThan':
      return '<';
    case 'lessThanOrEqual':
      return '<=';
    case 'hasLength':
      return 'has length';
    case 'exists':
      return 'exists:';
  }
}

function describeAssertion(operator: AssertionOperator, sourceLabel: string, expected: unknown): string {
  if (operator === 'exists') {
    return `${sourceLabel} ${expected ? 'exists' : 'does not exist'}`;
  }
  return `${sourceLabel} ${operatorSymbol(operator)} ${summarize(expected, 80)}`;
}
