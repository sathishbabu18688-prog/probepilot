import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { evaluateAssertions } from '../core/assertions.js';
import type { DbConnectionConfig, RunnerContext, RunnerOutcome, TestCase } from '../core/types.js';
import type { TestRunner } from './runner.js';

interface QueryResult {
  rows: unknown[];
  rowCount: number;
}

export class DbRunner implements TestRunner {
  private readonly sqliteConnections = new Map<string, DatabaseSync>();

  async run(test: TestCase, context: RunnerContext): Promise<RunnerOutcome> {
    const target = context.config.targets.db;
    if (!target) {
      return { status: 'skipped', assertions: [], skipReason: 'No database target is configured.' };
    }
    if (!test.query) {
      throw new Error('Database test has no query.');
    }

    const connectionName = test.connection ?? 'main';
    const connection = target.connections[connectionName];
    if (!connection) {
      const known = Object.keys(target.connections);
      throw new Error(
        `Database connection "${connectionName}" is not defined in targets.db.connections. Configured names: ${known.join(', ') || '(none)'}.`,
      );
    }

    const result = await this.query(connection, test.query, test.params ?? [], context);
    const assertionResults = evaluateAssertions(test.assert, {
      rows: result.rows,
      rowCount: result.rowCount,
      first: result.rows[0],
    });
    const failed = assertionResults.filter((assertion) => !assertion.passed);

    return {
      status: failed.length === 0 ? 'passed' : 'failed',
      assertions: assertionResults,
      error:
        failed.length > 0
          ? `Assertion failed: ${failed[0].description}. Expected ${failed[0].expected}, got ${failed[0].actual}.${
              failed.length > 1 ? ` (+${failed.length - 1} more failed assertions)` : ''
            }`
          : undefined,
    };
  }

  async dispose(): Promise<void> {
    for (const database of this.sqliteConnections.values()) {
      try {
        database.close();
      } catch {
        // The handle may already be closed after a failed query.
      }
    }
    this.sqliteConnections.clear();
  }

  private async query(
    connection: DbConnectionConfig,
    sql: string,
    params: unknown[],
    context: RunnerContext,
  ): Promise<QueryResult> {
    switch (connection.driver) {
      case 'sqlite':
        return this.querySqlite(connection.url, sql, params, context.rootDir);
      case 'postgres':
        return this.queryPostgres(connection, sql, params);
      case 'mysql':
        return this.queryMysql(connection, sql, params);
    }
  }

  private querySqlite(url: string, sql: string, params: unknown[], rootDir: string): QueryResult {
    const location = url === ':memory:' || url.startsWith('file:')
      ? url
      : path.isAbsolute(url)
        ? url
        : path.resolve(rootDir, url);

    let database = this.sqliteConnections.get(location);
    if (!database) {
      database = new DatabaseSync(location, { readOnly: true });
      this.sqliteConnections.set(location, database);
    }
    const statement = database.prepare(sql);
    const rawRows = statement.all(...(params as Array<string | number | bigint | null | Uint8Array>));
    const rows = rawRows.map((row) => ({ ...(row as Record<string, unknown>) }));
    return { rows, rowCount: rows.length };
  }

  private async queryPostgres(connection: DbConnectionConfig, sql: string, params: unknown[]): Promise<QueryResult> {
    const { Client } = await import('pg');
    const client = new Client({
      connectionString: connection.url,
      ssl: connection.ssl ? { rejectUnauthorized: false } : undefined,
    });
    await client.connect();
    try {
      const result = await client.query(sql, params);
      return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length };
    } finally {
      await client.end().catch(() => undefined);
    }
  }

  private async queryMysql(connection: DbConnectionConfig, sql: string, params: unknown[]): Promise<QueryResult> {
    const mysql = await import('mysql2/promise');
    let client: Awaited<ReturnType<typeof mysql.createConnection>>;
    if (connection.ssl) {
      const url = new URL(connection.url);
      client = await mysql.createConnection({
        host: url.hostname,
        port: url.port ? Number(url.port) : 3306,
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: url.pathname.replace(/^\//, ''),
        ssl: { rejectUnauthorized: false },
      });
    } else {
      client = await mysql.createConnection(connection.url);
    }
    try {
      const [result] = await client.query(sql, params);
      if (Array.isArray(result)) {
        const rows = result.map((row) => ({ ...(row as Record<string, unknown>) }));
        return { rows, rowCount: rows.length };
      }
      const header = result as { affectedRows?: number };
      return { rows: [], rowCount: header.affectedRows ?? 0 };
    } finally {
      await client.end().catch(() => undefined);
    }
  }
}
