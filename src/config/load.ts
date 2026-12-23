import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { ZodError } from 'zod';
import YAML from 'yaml';
import { interpolateEnv } from '../core/env.js';
import { ConfigError } from '../core/errors.js';
import type { LoadedConfig, LoadedTests, TestCase } from '../core/types.js';
import { formatZodError, parseConfig, parseTestFile } from './schemas.js';

/**
 * Load and validate probepilot.config.yaml. Paths inside the config are
 * resolved by the caller against rootDir (the folder that holds the file).
 */
export async function loadConfig(configPath: string, env: NodeJS.ProcessEnv = process.env): Promise<LoadedConfig> {
  const absolutePath = path.resolve(configPath);
  let text: string;
  try {
    text = await readFile(absolutePath, 'utf8');
  } catch {
    throw new ConfigError(
      `Cannot read config file: ${absolutePath}. Pass --config <path> or create probepilot.config.yaml.`,
    );
  }

  let parsedYaml: unknown;
  try {
    parsedYaml = YAML.parse(text);
  } catch (error) {
    throw new ConfigError(`Invalid YAML in ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (parsedYaml === null || parsedYaml === undefined) {
    throw new ConfigError(`Config file is empty: ${absolutePath}`);
  }

  let raw: unknown;
  try {
    raw = interpolateEnv(parsedYaml, env);
  } catch (error) {
    throw new ConfigError(`Config error in ${absolutePath}: ${error instanceof Error ? error.message : String(error)}`);
  }

  try {
    const config = parseConfig(raw);
    return {
      config,
      rootDir: path.dirname(absolutePath),
      configPath: absolutePath,
    };
  } catch (error) {
    if (error instanceof ZodError) {
      throw new ConfigError(`Invalid config in ${absolutePath}:\n${formatZodError(error, '  ')}`);
    }
    throw error;
  }
}

/**
 * Load every YAML/JSON test file under testDir. Test ids must be unique.
 */
export async function loadTests(testDir: string, env: NodeJS.ProcessEnv = process.env): Promise<LoadedTests> {
  const absoluteDir = path.resolve(testDir);
  let dirInfo;
  try {
    dirInfo = await stat(absoluteDir);
  } catch {
    throw new ConfigError(`Test folder does not exist: ${absoluteDir}`);
  }
  if (!dirInfo.isDirectory()) {
    throw new ConfigError(`Test path is not a folder: ${absoluteDir}`);
  }

  const files = await findTestFiles(absoluteDir);
  if (files.length === 0) {
    throw new ConfigError(`No .yaml, .yml or .json test files found in ${absoluteDir}`);
  }

  const tests: TestCase[] = [];
  const seenIds = new Map<string, string>();

  for (const file of files) {
    const relativeFile = toPosix(path.relative(absoluteDir, file));
    const text = await readFile(file, 'utf8');
    let parsed: unknown;
    try {
      parsed = YAML.parse(text);
    } catch (error) {
      throw new ConfigError(
        `Invalid YAML in test file ${relativeFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    const normalized = Array.isArray(parsed) ? { tests: parsed } : parsed;
    let raw: unknown;
    try {
      raw = interpolateEnv(normalized, env);
    } catch (error) {
      throw new ConfigError(
        `Env error in test file ${relativeFile}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    let parsedTests: TestCase[];
    try {
      parsedTests = parseTestFile(raw);
    } catch (error) {
      if (error instanceof ZodError) {
        throw new ConfigError(`Invalid test file ${relativeFile}:\n${formatZodError(error, '  ')}`);
      }
      throw error;
    }

    for (const test of parsedTests) {
      test.sourceFile = relativeFile;
      const previous = seenIds.get(test.id);
      if (previous) {
        throw new ConfigError(`Duplicate test id "${test.id}" in ${relativeFile} (already defined in ${previous}).`);
      }
      seenIds.set(test.id, relativeFile);
      tests.push(test);
    }
  }

  return { tests, files };
}

async function findTestFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findTestFiles(fullPath)));
    } else if (entry.isFile() && /\.(ya?ml|json)$/i.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files.sort((a, b) => a.localeCompare(b));
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}
