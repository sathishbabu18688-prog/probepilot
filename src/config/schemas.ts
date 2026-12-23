import { Cron } from 'croner';
import { z, type ZodError } from 'zod';
import { errorMessage } from '../core/errors.js';
import {
  REPORT_FORMATS,
  SEVERITIES,
  TEST_TYPES,
  type Assertion,
  type ProbeConfig,
  type TestCase,
} from '../core/types.js';

/** Booleans may come from env placeholders as the strings "true" or "false". */
export const envBoolean = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const lowered = value.trim().toLowerCase();
  if (lowered === 'true') return true;
  if (lowered === 'false') return false;
  return value;
}, z.boolean());

const nonEmpty = z.string().trim().min(1, 'Must not be empty');

const dbConnectionSchema = z
  .object({
    driver: z.enum(['postgres', 'mysql', 'sqlite']),
    url: nonEmpty,
    ssl: envBoolean.optional(),
  })
  .strict();

const apiConfigSchema = z
  .object({
    baseUrl: nonEmpty,
    headers: z.record(z.string(), z.string()).default({}),
    timeoutMs: z.number().int().positive().default(15_000),
  })
  .strict();

const dbConfigSchema = z
  .object({
    connections: z.record(z.string(), dbConnectionSchema).refine((value) => Object.keys(value).length > 0, {
      message: 'Add at least one database connection.',
    }),
  })
  .strict();

const screenshotMode = z.enum(['on-failure', 'always', 'never']);

const webConfigSchema = z
  .object({
    baseUrl: nonEmpty,
    browser: z.enum(['chromium', 'firefox', 'webkit']).default('chromium'),
    headless: envBoolean.default(true),
    timeoutMs: z.number().int().positive().default(10_000),
    screenshot: screenshotMode.default('on-failure'),
    storageState: z.string().optional(),
  })
  .strict();

const mobileConfigSchema = z
  .object({
    serverUrl: nonEmpty,
    capabilities: z.record(z.string(), z.unknown()).default({}),
    timeoutMs: z.number().int().positive().default(10_000),
    screenshot: screenshotMode.default('on-failure'),
  })
  .strict();

const suiteSchema = z
  .object({
    tags: z.array(nonEmpty).optional(),
    types: z.array(z.enum(TEST_TYPES)).optional(),
    ids: z.array(nonEmpty).optional(),
  })
  .strict();

const scheduleSchema = z
  .object({
    name: nonEmpty,
    cron: nonEmpty,
    suite: nonEmpty,
    enabled: envBoolean.default(true),
    timezone: z.string().optional(),
  })
  .strict();

const jiraSchema = z
  .object({
    enabled: envBoolean.default(false),
    dryRun: envBoolean.default(false),
    baseUrl: z.string().default(''),
    email: z.string().default(''),
    apiToken: z.string().default(''),
    projectKey: z.string().default(''),
    issueType: nonEmpty.default('Bug'),
    labels: z.array(nonEmpty).default([]),
    dedupe: envBoolean.default(true),
    severities: z.array(z.enum(SEVERITIES)).default([...SEVERITIES]),
  })
  .strict();

const zephyrSchema = z
  .object({
    enabled: envBoolean.default(false),
    dryRun: envBoolean.default(false),
    baseUrl: nonEmpty.default('https://api.zephyrscale.smartbear.com/v2'),
    apiToken: z.string().default(''),
    projectKey: z.string().default(''),
    autoCreateTestCases: envBoolean.default(true),
    testCycleName: z.string().optional(),
    folderId: z.number().int().positive().optional(),
    labels: z.array(nonEmpty).default([]),
    statuses: z
      .object({
        passed: nonEmpty.default('Pass'),
        failed: nonEmpty.default('Fail'),
        skipped: nonEmpty.default('Not Executed'),
      })
      .strict()
      .default({ passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' }),
  })
  .strict();

const configSchema = z
  .object({
    version: z.literal(1).default(1),
    project: z
      .object({
        name: nonEmpty,
        description: z.string().optional(),
      })
      .strict(),
    testDir: nonEmpty.default('tests'),
    targets: z
      .object({
        api: apiConfigSchema.optional(),
        db: dbConfigSchema.optional(),
        web: webConfigSchema.optional(),
        mobile: mobileConfigSchema.optional(),
      })
      .strict()
      .default({}),
    suites: z.record(z.string(), suiteSchema).default({}),
    schedule: z.array(scheduleSchema).default([]),
    scheduler: z
      .object({
        timezone: z.string().optional(),
      })
      .strict()
      .default({}),
    integrations: z
      .object({
        sync: envBoolean.default(true),
        jira: jiraSchema.default({
          enabled: false,
          dryRun: false,
          baseUrl: '',
          email: '',
          apiToken: '',
          projectKey: '',
          issueType: 'Bug',
          labels: [],
          dedupe: true,
          severities: [...SEVERITIES],
        }),
        zephyr: zephyrSchema.default({
          enabled: false,
          dryRun: false,
          baseUrl: 'https://api.zephyrscale.smartbear.com/v2',
          apiToken: '',
          projectKey: '',
          autoCreateTestCases: true,
          labels: [],
          statuses: { passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' },
        }),
      })
      .strict()
      .default({
        sync: true,
        jira: {
          enabled: false,
          dryRun: false,
          baseUrl: '',
          email: '',
          apiToken: '',
          projectKey: '',
          issueType: 'Bug',
          labels: [],
          dedupe: true,
          severities: [...SEVERITIES],
        },
        zephyr: {
          enabled: false,
          dryRun: false,
          baseUrl: 'https://api.zephyrscale.smartbear.com/v2',
          apiToken: '',
          projectKey: '',
          autoCreateTestCases: true,
          labels: [],
          statuses: { passed: 'Pass', failed: 'Fail', skipped: 'Not Executed' },
        },
      }),
    reports: z
      .object({
        directory: nonEmpty.default('reports'),
        formats: z.array(z.enum(REPORT_FORMATS)).default([...REPORT_FORMATS]),
      })
      .strict()
      .default({ directory: 'reports', formats: [...REPORT_FORMATS] }),
  })
  .strict()
  .superRefine((config, ctx) => {
    const addIssue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });

    const seenSchedules = new Set<string>();
    config.schedule.forEach((item, index) => {
      if (seenSchedules.has(item.name)) {
        addIssue(['schedule', index, 'name'], `Schedule name "${item.name}" is used more than once.`);
      }
      seenSchedules.add(item.name);
      if (!(item.suite in config.suites)) {
        addIssue(['schedule', index, 'suite'], `Suite "${item.suite}" is not defined in suites.`);
      }
      try {
        new Cron(item.cron, { paused: true, timezone: item.timezone ?? config.scheduler.timezone });
      } catch (error) {
        addIssue(['schedule', index, 'cron'], `Invalid cron expression "${item.cron}": ${errorMessage(error)}`);
      }
    });

    if (config.integrations.jira.enabled) {
      const jira = config.integrations.jira;
      if (!jira.projectKey) addIssue(['integrations', 'jira', 'projectKey'], 'Set JIRA_PROJECT_KEY when Jira is enabled.');
      if (!jira.dryRun) {
        if (!jira.baseUrl) addIssue(['integrations', 'jira', 'baseUrl'], 'Set JIRA_BASE_URL when Jira is enabled.');
        if (!jira.email) addIssue(['integrations', 'jira', 'email'], 'Set JIRA_EMAIL when Jira is enabled.');
        if (!jira.apiToken) addIssue(['integrations', 'jira', 'apiToken'], 'Set JIRA_API_TOKEN when Jira is enabled.');
      }
      if (jira.baseUrl) {
        try {
          const url = new URL(jira.baseUrl);
          if (url.protocol !== 'https:' && url.protocol !== 'http:') {
            addIssue(['integrations', 'jira', 'baseUrl'], 'Must be an http or https URL.');
          }
        } catch {
          addIssue(['integrations', 'jira', 'baseUrl'], 'Must be a valid URL.');
        }
      }
    }

    if (config.integrations.zephyr.enabled) {
      const zephyr = config.integrations.zephyr;
      if (!zephyr.projectKey) {
        addIssue(['integrations', 'zephyr', 'projectKey'], 'Set ZEPHYR_PROJECT_KEY when Zephyr is enabled.');
      }
      if (!zephyr.dryRun && !zephyr.apiToken) {
        addIssue(['integrations', 'zephyr', 'apiToken'], 'Set ZEPHYR_API_TOKEN when Zephyr is enabled.');
      }
      try {
        const url = new URL(zephyr.baseUrl);
        if (url.protocol !== 'https:' && url.protocol !== 'http:') {
          addIssue(['integrations', 'zephyr', 'baseUrl'], 'Must be an http or https URL.');
        }
      } catch {
        addIssue(['integrations', 'zephyr', 'baseUrl'], 'Must be a valid URL.');
      }
    }
  });

const ASSERTION_OPERATORS = [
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
] as const;

const assertionSchema = z
  .object({
    source: z.string().optional(),
    description: z.string().optional(),
    equals: z.unknown().optional(),
    notEquals: z.unknown().optional(),
    contains: z.unknown().optional(),
    notContains: z.unknown().optional(),
    matches: z.string().optional(),
    greaterThan: z.number().optional(),
    greaterThanOrEqual: z.number().optional(),
    lessThan: z.number().optional(),
    lessThanOrEqual: z.number().optional(),
    hasLength: z.number().int().nonnegative().optional(),
    exists: z.boolean().optional(),
  })
  .strict()
  .superRefine((assertion, ctx) => {
    const used = ASSERTION_OPERATORS.filter((operator) => assertion[operator] !== undefined);
    if (used.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message: `Use exactly one operator (${ASSERTION_OPERATORS.join(', ')}); found ${used.length}.`,
      });
    }
    if (assertion.matches !== undefined) {
      try {
        new RegExp(assertion.matches);
      } catch {
        ctx.addIssue({ code: 'custom', path: ['matches'], message: 'Must be a valid regular expression.' });
      }
    }
  });

const zephyrLinkSchema = z
  .object({
    testCaseKey: z.string().regex(/^[A-Z][A-Z0-9_]*-T[0-9]+$/, 'Use a Zephyr test case key such as QA-T12.').optional(),
  })
  .strict();

const testBase = {
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/, 'Use letters, numbers, dots, dashes or underscores.'),
  name: nonEmpty,
  description: z.string().optional(),
  tags: z.array(nonEmpty).default([]),
  severity: z.enum(SEVERITIES).default('major'),
  timeoutMs: z.number().int().positive().optional(),
  zephyr: zephyrLinkSchema.optional(),
};

const apiTestSchema = z
  .object({
    ...testBase,
    type: z.literal('api'),
    request: z
      .object({
        method: z.string().trim().min(1).default('GET'),
        path: nonEmpty,
        headers: z.record(z.string(), z.string()).optional(),
        query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
        json: z.unknown().optional(),
        body: z.string().optional(),
      })
      .strict()
      .superRefine((request, ctx) => {
        if (request.json !== undefined && request.body !== undefined) {
          ctx.addIssue({ code: 'custom', message: 'Use either json or body, not both.' });
        }
      }),
    assert: z.array(assertionSchema).min(1, 'Add at least one assertion.'),
  })
  .strict();

const dbTestSchema = z
  .object({
    ...testBase,
    type: z.literal('db'),
    connection: nonEmpty.default('main'),
    query: nonEmpty,
    params: z.array(z.unknown()).optional(),
    assert: z.array(assertionSchema).min(1, 'Add at least one assertion.'),
  })
  .strict();

type MatcherFields = { equals?: string; contains?: string; matches?: string };
const matcherRefine = (value: MatcherFields, ctx: z.RefinementCtx) => {
  const count = [value.equals, value.contains, value.matches].filter((item) => item !== undefined).length;
  if (count !== 1) {
    ctx.addIssue({ code: 'custom', message: 'Use exactly one of equals, contains or matches.' });
  }
  if (value.matches !== undefined) {
    try {
      new RegExp(value.matches);
    } catch {
      ctx.addIssue({ code: 'custom', path: ['matches'], message: 'Must be a valid regular expression.' });
    }
  }
};

const expectTextSchema = z
  .object({
    action: z.literal('expectText'),
    selector: nonEmpty,
    equals: z.string().optional(),
    contains: z.string().optional(),
    matches: z.string().optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine(matcherRefine);

const expectValueSchema = z
  .object({
    action: z.literal('expectValue'),
    selector: nonEmpty,
    equals: z.string().optional(),
    contains: z.string().optional(),
    matches: z.string().optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine(matcherRefine);

const expectUrlSchema = z
  .object({
    action: z.literal('expectUrl'),
    equals: z.string().optional(),
    contains: z.string().optional(),
    matches: z.string().optional(),
    timeoutMs: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine(matcherRefine);

const webStepSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('goto'), url: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('click'), selector: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('fill'), selector: nonEmpty, value: z.string(), timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('press'), selector: nonEmpty, key: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('select'), selector: nonEmpty, value: z.string(), timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('waitFor'), selector: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('expectVisible'), selector: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('expectHidden'), selector: nonEmpty, timeoutMs: z.number().int().positive().optional() }).strict(),
  expectTextSchema,
  expectValueSchema,
  expectUrlSchema,
  z.object({ action: z.literal('expectCount'), selector: nonEmpty, equals: z.number().int().nonnegative(), timeoutMs: z.number().int().positive().optional() }).strict(),
  z.object({ action: z.literal('screenshot'), name: nonEmpty.optional(), fullPage: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('wait'), ms: z.number().int().nonnegative() }).strict(),
]);

const webTestSchema = z
  .object({
    ...testBase,
    type: z.literal('web'),
    steps: z.array(webStepSchema).min(1, 'Add at least one step.'),
  })
  .strict();

const mobileStepCommon = {
  using: nonEmpty,
  value: nonEmpty,
  timeoutMs: z.number().int().positive().optional(),
};

const mobileExpectTextSchema = z
  .object({
    action: z.literal('expectText'),
    ...mobileStepCommon,
    equals: z.string().optional(),
    contains: z.string().optional(),
    matches: z.string().optional(),
  })
  .strict()
  .superRefine(matcherRefine);

const mobileExpectAttributeSchema = z
  .object({
    action: z.literal('expectAttribute'),
    ...mobileStepCommon,
    name: nonEmpty,
    equals: z.string().optional(),
    contains: z.string().optional(),
    matches: z.string().optional(),
  })
  .strict()
  .superRefine(matcherRefine);

const mobileStepSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('click'), ...mobileStepCommon }).strict(),
  z.object({ action: z.literal('sendKeys'), ...mobileStepCommon, text: z.string(), clear: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('expectVisible'), ...mobileStepCommon }).strict(),
  mobileExpectTextSchema,
  mobileExpectAttributeSchema,
  z.object({ action: z.literal('screenshot'), name: nonEmpty.optional() }).strict(),
  z.object({ action: z.literal('back') }).strict(),
  z.object({ action: z.literal('wait'), ms: z.number().int().nonnegative() }).strict(),
]);

const mobileTestSchema = z
  .object({
    ...testBase,
    type: z.literal('mobile'),
    steps: z.array(mobileStepSchema).min(1, 'Add at least one step.'),
  })
  .strict();

export const testCaseSchema = z.discriminatedUnion('type', [
  apiTestSchema,
  dbTestSchema,
  webTestSchema,
  mobileTestSchema,
]);

export const testFileSchema = z
  .object({
    version: z.literal(1).optional(),
    tests: z.array(testCaseSchema).min(1, 'Add at least one test to the file.'),
  })
  .strict();

export function parseConfig(raw: unknown): ProbeConfig {
  return configSchema.parse(raw) as ProbeConfig;
}

export function parseTestFile(raw: unknown): TestCase[] {
  const parsed = testFileSchema.parse(raw) as { tests: Array<Omit<TestCase, 'sourceFile'>> };
  return parsed.tests.map((test) => ({ ...test, sourceFile: '' }));
}

export function formatZodError(error: ZodError, prefix = ''): string {
  const lines = error.issues.slice(0, 12).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : '(root)';
    return `${prefix}${path}: ${issue.message}`;
  });
  if (error.issues.length > 12) {
    lines.push(`${prefix}... and ${error.issues.length - 12} more issues`);
  }
  return lines.join('\n');
}

export type ParsedAssertion = Assertion;
