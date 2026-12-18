export type SqlValue = string | number | boolean | null;

const TENANT_PARAM = /\?1(?!\d)/;

/**
 * The only way to query tenant data. The tenant id is always bound as `?1`, and a statement
 * that doesn't use `?1` throws before it reaches D1, so no query can run unscoped.
 * Write your own parameters from `?2` on.
 */
export class TenantDb {
  readonly #d1: D1Database;

  constructor(
    d1: D1Database,
    readonly tenantId: string,
  ) {
    this.#d1 = d1;
    if (!tenantId) throw new Error("tenantId is required");
  }

  prepare(sql: string, ...params: SqlValue[]): D1PreparedStatement {
    if (!TENANT_PARAM.test(sql)) throw new Error(`Unscoped query, it must use ?1 for tenant_id: ${sql}`);
    return this.#d1.prepare(sql).bind(this.tenantId, ...params.map(toD1));
  }

  async all<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
    return (await this.prepare(sql, ...params).all<T>()).results;
  }

  first<T>(sql: string, ...params: SqlValue[]): Promise<T | null> {
    return this.prepare(sql, ...params).first<T>();
  }

  run(sql: string, ...params: SqlValue[]): Promise<D1Result> {
    return this.prepare(sql, ...params).run();
  }

  /** Runs statements from `prepare` in one transaction. */
  batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    return this.#d1.batch(statements);
  }
}

export function forTenant(d1: D1Database, tenantId: string): TenantDb {
  return new TenantDb(d1, tenantId);
}

function toD1(value: SqlValue): string | number | null {
  return typeof value === "boolean" ? (value ? 1 : 0) : value;
}

export const toJson = (value: unknown): string => JSON.stringify(value);
export const fromJson = <T>(text: string): T => JSON.parse(text) as T;
export const now = (): string => new Date().toISOString();
