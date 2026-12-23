import { describe, expect, it } from 'vitest';
import { evaluateAssertion, getPath } from '../src/core/assertions.js';
import { interpolateEnv, interpolateString } from '../src/core/env.js';
import { ConfigError } from '../src/core/errors.js';
import { matchString } from '../src/core/matchers.js';
import { selectTests } from '../src/core/selection.js';
import type { TestCase } from '../src/core/types.js';

describe('environment interpolation', () => {
  it('replaces values, uses defaults, and handles empty env values', () => {
    const env = { NAME: 'shop', EMPTY: '' };
    expect(interpolateString('${NAME}-${MISSING:-fallback}-${EMPTY:-x}', env)).toBe('shop-fallback-x');
    expect(interpolateString('${EMPTY}', env)).toBe('');
  });

  it('does not change literal dollar signs', () => {
    expect(interpolateString('price is $5 and $${NAME}', { NAME: 'shop' })).toBe('price is $5 and $shop');
  });

  it('walks nested objects and arrays', () => {
    const input = { headers: { authorization: 'Bearer ${TOKEN}' }, urls: ['${BASE}/a'] };
    expect(interpolateEnv(input, { TOKEN: 'secret', BASE: 'https://x.test' })).toEqual({
      headers: { authorization: 'Bearer secret' },
      urls: ['https://x.test/a'],
    });
  });

  it('throws a clear error for a missing variable and does not leak other values', () => {
    expect(() => interpolateString('${MISSING}', {})).toThrowError(ConfigError);
    expect(() => interpolateString('${MISSING}', {})).toThrowError('MISSING');
  });
});

describe('assertions', () => {
  const context = {
    status: 200,
    json: { items: [{ id: 1, name: 'Lamp' }, { id: 2, name: 'Bottle' }], total: 2, token: null },
    headers: { 'content-type': 'application/json; charset=utf-8' },
    durationMs: 42,
  };

  it('reads dot paths, bracket indexes and header names with dashes', () => {
    expect(getPath(context, 'status')).toBe(200);
    expect(getPath(context, 'json.items[1].name')).toBe('Bottle');
    expect(getPath(context, 'headers.content-type')).toContain('application/json');
    expect(getPath(context, 'json.missing.deep')).toBeUndefined();
    expect(getPath(context, '')).toBe(context);
  });

  it('supports each operator', () => {
    expect(evaluateAssertion({ source: 'status', equals: 200 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'status', notEquals: 500 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.items', contains: { id: 1, name: 'Lamp' } }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'headers.content-type', contains: 'application/json' }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'headers.content-type', notContains: 'text/html' }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.items[0].name', matches: '^Lam' }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'durationMs', lessThan: 100 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'durationMs', lessThanOrEqual: 42 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.total', greaterThan: 1 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.total', greaterThanOrEqual: 2 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.items', hasLength: 2 }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.token', exists: false }, context).passed).toBe(true);
    expect(evaluateAssertion({ source: 'json.total', exists: true }, context).passed).toBe(true);
  });

  it('reports a failed assertion with expected and actual text', () => {
    const result = evaluateAssertion({ source: 'json.total', equals: 3, description: 'Two products' }, context);
    expect(result.passed).toBe(false);
    expect(result.description).toBe('Two products');
    expect(result.expected).toContain('json.total equals 3');
    expect(result.actual).toBe('2');
  });

  it('fails safely when the value has the wrong type', () => {
    expect(evaluateAssertion({ source: 'json.total', greaterThan: 1 }, { total: '2' }).passed).toBe(false);
    expect(evaluateAssertion({ source: 'json.token', hasLength: 2 }, context).passed).toBe(false);
  });

  it('requires exactly one operator at evaluation time as a second guard', () => {
    const none = evaluateAssertion({ source: 'status' }, context);
    expect(none.passed).toBe(false);
    const two = evaluateAssertion({ source: 'status', equals: 200, notEquals: 500 }, context);
    expect(two.passed).toBe(false);
  });
});

describe('text matchers', () => {
  it('trims text for equals and contains, and checks regexes', () => {
    expect(matchString('  Product inventory \n', { equals: 'Product inventory' }, 'text').passed).toBe(true);
    expect(matchString('Showing 5 of 5 products', { contains: '5 of 5' }, 'text').passed).toBe(true);
    expect(matchString('Order QA-123', { matches: 'QA-\\d+' }, 'text').passed).toBe(true);
    const failed = matchString('actual', { equals: 'expected' }, 'text');
    expect(failed.passed).toBe(false);
    expect(failed.error).toContain('Expected text to equal');
  });
});

describe('suite selection', () => {
  const tests: TestCase[] = [
    { id: 'A1', name: 'A', type: 'api', tags: ['smoke', 'regression'], severity: 'major', sourceFile: 'a' },
    { id: 'W1', name: 'W', type: 'web', tags: ['regression'], severity: 'major', sourceFile: 'a' },
    { id: 'M1', name: 'M', type: 'mobile', tags: ['mobile'], severity: 'major', sourceFile: 'a' },
  ];
  const suites = {
    smoke: { tags: ['smoke'] },
    regression: { tags: ['regression'] },
    apiOnly: { types: ['api' as const] },
    ids: { ids: ['W1', 'M1'] },
    everything: {},
  };

  it('matches any tag inside a suite and combines rules with AND', () => {
    expect(selectTests(tests, { suite: 'smoke' }, suites).map((test) => test.id)).toEqual(['A1']);
    expect(selectTests(tests, { suite: 'regression' }, suites).map((test) => test.id)).toEqual(['A1', 'W1']);
    expect(selectTests(tests, { suite: 'apiOnly' }, suites).map((test) => test.id)).toEqual(['A1']);
    expect(selectTests(tests, { suite: 'ids' }, suites).map((test) => test.id)).toEqual(['W1', 'M1']);
    expect(selectTests(tests, { suite: 'everything' }, suites)).toHaveLength(3);
  });

  it('applies CLI type, tag and id filters after the suite', () => {
    expect(selectTests(tests, { suite: 'regression', types: ['web'] }, suites).map((test) => test.id)).toEqual(['W1']);
    expect(selectTests(tests, { tags: ['mobile', 'smoke'] }, suites).map((test) => test.id)).toEqual(['A1', 'M1']);
    expect(selectTests(tests, { ids: ['A1'] }, suites).map((test) => test.id)).toEqual(['A1']);
  });

  it('rejects an unknown suite', () => {
    expect(() => selectTests(tests, { suite: 'nope' }, suites)).toThrowError(ConfigError);
    expect(() => selectTests(tests, { suite: 'nope' }, suites)).toThrowError('Available suites: smoke');
  });
});
