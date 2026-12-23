import { ConfigError } from './errors.js';

const PLACEHOLDER = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/**
 * Replace ${VAR} and ${VAR:-default} placeholders in a parsed YAML/JSON value.
 * Missing variables without a default throw a ConfigError. Values are never
 * written to logs or error messages.
 */
export function interpolateEnv<T>(value: T, env: NodeJS.ProcessEnv = process.env): T {
  return interpolateValue(value, env) as T;
}

function interpolateValue(value: unknown, env: NodeJS.ProcessEnv): unknown {
  if (typeof value === 'string') {
    return interpolateString(value, env);
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateValue(item, env));
  }
  if (isPlainObject(value)) {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      output[key] = interpolateValue(entry, env);
    }
    return output;
  }
  return value;
}

export function interpolateString(input: string, env: NodeJS.ProcessEnv = process.env): string {
  return input.replace(PLACEHOLDER, (_match, name: string, fallback: string | undefined) => {
    const value = env[name];
    if (value !== undefined && (value !== '' || fallback === undefined)) {
      return value;
    }
    if (fallback !== undefined) {
      return fallback;
    }
    throw new ConfigError(
      `Environment variable ${name} is not set. Add it to .env or use \${${name}:-default}.`,
    );
  });
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
