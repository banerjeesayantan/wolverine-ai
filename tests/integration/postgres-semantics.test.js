import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

// Verifies, against a REAL PostgreSQL, the database behaviour the services rely on.
// The SQL below mirrors what Prisma emits for: updateMany({ where: {id, nextRecurringDate: <read value>} }),
// { balance: { increment } }, and interactive $transaction (READ COMMITTED by default).
// Needs DATABASE_URL pointing at a throwaway database. Runs in an isolated schema and cleans up.

const url = process.env.DATABASE_URL;
const schema = `wolv_it_${Math.random().toString(36).slice(2, 8)}`;
const pool = new pg.Pool({ connectionString: url, max: 40 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function inTx(fn) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query(`SET LOCAL search_path TO ${schema}`);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}

beforeAll(async () => {
  await pool.query(`CREATE SCHEMA ${schema}`);
  await pool.query(`CREATE TABLE ${schema}.sched (id int PRIMARY KEY, next timestamptz, posted int NOT NULL DEFAULT 0)`);
  await pool.query(`CREATE TABLE ${schema}.acct (id int PRIMARY KEY, balance numeric(65,30) NOT NULL)`);
  await pool.query(`CREATE TABLE ${schema}.approval (id int PRIMARY KEY, status text NOT NULL, executed int NOT NULL DEFAULT 0)`);
});
afterAll(async () => {
  await pool.query(`DROP SCHEMA ${schema} CASCADE`);
  await pool.end();
});

describe("compare-and-set claim (recurring transactions)", () => {
  it("lets exactly one of many concurrent workers claim the same schedule slot", async () => {
    await pool.query(`INSERT INTO ${schema}.sched VALUES (1, '2026-12-17T00:00:00Z', 0)`);
    const worker = () =>
      inTx(async (c) => {
        const r = await c.query(`UPDATE sched SET next = '2027-01-17T00:00:00Z' WHERE id = 1 AND next = '2026-12-17T00:00:00Z'`);
        if (r.rowCount !== 1) return "lost";
        await c.query(`UPDATE sched SET posted = posted + 1 WHERE id = 1`);
        await sleep(40); // hold the row lock so the others really contend
        return "won";
      });
    const results = await Promise.all(Array.from({ length: 12 }, worker));
    expect(results.filter((r) => r === "won")).toHaveLength(1);
    expect((await pool.query(`SELECT posted FROM ${schema}.sched WHERE id = 1`)).rows[0].posted).toBe(1);
  });

  it("rolls the claim back when the posting that follows it fails, so a retry can succeed", async () => {
    await pool.query(`INSERT INTO ${schema}.sched VALUES (2, '2026-12-17T00:00:00Z', 0)`);
    await expect(
      inTx(async (c) => {
        await c.query(`UPDATE sched SET next = '2027-01-17T00:00:00Z' WHERE id = 2 AND next = '2026-12-17T00:00:00Z'`);
        throw new Error("posting failed");
      })
    ).rejects.toThrow("posting failed");
    expect((await pool.query(`SELECT next FROM ${schema}.sched WHERE id = 2`)).rows[0].next.toISOString()).toBe("2026-12-17T00:00:00.000Z");
  });
});

describe("balances", () => {
  it("atomic increments never lose updates and stay exact in NUMERIC", async () => {
    await pool.query(`INSERT INTO ${schema}.acct VALUES (1, 1000)`);
    await Promise.all(
      Array.from({ length: 50 }, () => inTx(async (c) => { await c.query(`UPDATE acct SET balance = balance + 0.10 WHERE id = 1`); await sleep(5); }))
    );
    expect((await pool.query(`SELECT balance::text AS b FROM ${schema}.acct WHERE id = 1`)).rows[0].b).toBe("1005.000000000000000000000000000000");
  });

  it("(why we do not read-modify-write) a read-then-write version loses updates under concurrency", async () => {
    await pool.query(`INSERT INTO ${schema}.acct VALUES (2, 1000)`);
    await Promise.all(
      Array.from({ length: 30 }, () =>
        inTx(async (c) => {
          const { b } = (await c.query(`SELECT balance::numeric AS b FROM acct WHERE id = 2`)).rows[0];
          await sleep(15);
          await c.query(`UPDATE acct SET balance = $1::numeric + 0.10 WHERE id = 2`, [b]);
        })
      )
    );
    const final = Number((await pool.query(`SELECT balance::float8 AS b FROM ${schema}.acct WHERE id = 2`)).rows[0].b);
    expect(final).toBeLessThan(1003); // 30 x 0.10 should have given 1003.00; lost updates prove the point
  });

  it("a rolled-back transaction leaves the balance untouched", async () => {
    await pool.query(`INSERT INTO ${schema}.acct VALUES (3, 500)`);
    await expect(inTx(async (c) => { await c.query(`UPDATE acct SET balance = balance - 100 WHERE id = 3`); throw new Error("audit write failed"); })).rejects.toThrow();
    expect(Number((await pool.query(`SELECT balance::float8 AS b FROM ${schema}.acct WHERE id = 3`)).rows[0].b)).toBe(500);
  });

  it("numeric(65,30) keeps decimal sums exact where floats do not", async () => {
    const r = await pool.query(`SELECT (0.1::numeric + 0.2::numeric)::text AS s`);
    expect(r.rows[0].s).toBe("0.3");
  });
});

describe("approval decision claim", () => {
  it("only one of many concurrent approvals can win and execute", async () => {
    await pool.query(`INSERT INTO ${schema}.approval VALUES (1, 'PENDING', 0)`);
    const decide = () =>
      inTx(async (c) => {
        const r = await c.query(`UPDATE approval SET status = 'APPROVED' WHERE id = 1 AND status = 'PENDING'`);
        if (r.rowCount !== 1) return false;
        await c.query(`UPDATE approval SET executed = executed + 1 WHERE id = 1`);
        await sleep(30);
        return true;
      });
    const wins = (await Promise.all(Array.from({ length: 10 }, decide))).filter(Boolean);
    expect(wins).toHaveLength(1);
    expect((await pool.query(`SELECT executed FROM ${schema}.approval WHERE id = 1`)).rows[0].executed).toBe(1);
  });
});
