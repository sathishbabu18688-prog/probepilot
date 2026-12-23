import { evaluateAssertions } from '../core/assertions.js';
import { errorMessage } from '../core/errors.js';
import type { RunnerContext, RunnerOutcome, TestCase } from '../core/types.js';
import type { TestRunner } from './runner.js';

export function createApiRunner(): TestRunner {
  return {
    async run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome> {
      const target = context.config.targets.api;
      if (!target) {
        return { status: 'skipped', assertions: [], skipReason: 'No API target is configured.' };
      }
      if (!test.request) {
        throw new Error('API test has no request.');
      }

      const request = test.request;
      const method = request.method.toUpperCase();
      const url = buildUrl(target.baseUrl, request.path, request.query);
      const headers = mergeHeaders(target.headers, request.headers);
      let body: string | undefined;

      if (request.json !== undefined) {
        body = JSON.stringify(request.json);
        if (!hasHeader(headers, 'content-type')) headers['content-type'] = 'application/json';
      } else if (request.body !== undefined) {
        body = request.body;
      }
      if (body !== undefined && !hasHeader(headers, 'content-type')) {
        headers['content-type'] = 'text/plain; charset=utf-8';
      }
      if (!hasHeader(headers, 'accept')) headers.accept = 'application/json, text/plain;q=0.9, */*;q=0.8';

      const timeoutMs = test.timeoutMs ?? target.timeoutMs;
      const started = performance.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      let response: Response;
      try {
        response = await context.fetchImpl(url, {
          method,
          headers,
          body,
          signal: controller.signal,
          redirect: 'follow',
        });
      } catch (error) {
        if (controller.signal.aborted) {
          throw new Error(`${method} ${url} timed out after ${timeoutMs} ms.`);
        }
        throw new Error(`${method} ${url} failed: ${describeFetchError(error)}`);
      } finally {
        clearTimeout(timer);
      }

      const text = await response.text();
      const durationMs = Math.round(performance.now() - started);
      const responseHeaders: Record<string, string> = {};
      response.headers.forEach((value, key) => {
        responseHeaders[key.toLowerCase()] = value;
      });

      let json: unknown;
      const contentType = responseHeaders['content-type'] ?? '';
      if (text.length > 0 && contentType.toLowerCase().includes('json')) {
        try {
          json = JSON.parse(text);
        } catch {
          throw new Error(
            `${method} ${url} returned ${response.status} with a JSON content type but an invalid JSON body: ${truncate(text, 160)}`,
          );
        }
      }

      const assertionResults = evaluateAssertions(test.assert, {
        status: response.status,
        json,
        text,
        headers: responseHeaders,
        durationMs,
      });
      const failed = assertionResults.filter((assertion) => !assertion.passed);

      return {
        status: failed.length === 0 ? 'passed' : 'failed',
        assertions: assertionResults,
        error: failed.length > 0 ? formatAssertionError(failed) : undefined,
      };
    },
  };
}

export function buildUrl(
  baseUrl: string,
  requestPath: string,
  query?: Record<string, string | number | boolean>,
): string {
  let url: URL;
  if (/^https?:\/\//i.test(requestPath)) {
    url = new URL(requestPath);
  } else {
    url = new URL(`${baseUrl.replace(/\/+$/, '')}/${requestPath.replace(/^\/+/, '')}`);
  }
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

function mergeHeaders(base: Record<string, string>, extra?: Record<string, string>): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) merged[key.toLowerCase()] = value;
  for (const [key, value] of Object.entries(extra ?? {})) merged[key.toLowerCase()] = value;
  return merged;
}

function hasHeader(headers: Record<string, string>, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(headers, name.toLowerCase());
}

function formatAssertionError(failed: Array<{ description: string; expected: string; actual: string }>): string {
  const first = failed[0];
  const more = failed.length > 1 ? ` (+${failed.length - 1} more failed assertions)` : '';
  return `Assertion failed: ${first.description}. Expected ${first.expected}, got ${first.actual}.${more}`;
}

function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object' && 'code' in cause) {
    return `${error.message} (${String((cause as { code: unknown }).code)})`;
  }
  return errorMessage(error);
}

function truncate(value: string, max: number): string {
  const singleLine = value.replace(/\s+/g, ' ').trim();
  return singleLine.length > max ? `${singleLine.slice(0, max - 3)}...` : singleLine;
}
