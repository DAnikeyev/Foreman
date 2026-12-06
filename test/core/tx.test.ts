import assert from "node:assert/strict";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { addEvent, execute, ForemanError, iso, nextId, openLedger, query, queryOne, recentEvents, Refusal, tx } from "../../src/core/index.ts";
import type { Ctx, Ledger, Param } from "../../src/core/index.ts";
import { failure } from "./helpers/check.ts";
import { makeTempDir, removeDir, sleep } from "./helpers/world.ts";

/** A ledger of the test's own, closed before its folder goes. */
function ledgerOf(t: TestContext): Ledger {
  const root = makeTempDir("foreman-tx-");
  const ledger = openLedger(join(root, "state", "foreman.db"));
  t.after(async () => {
    ledger.close();
    await removeDir(root);
  });
  return ledger;
}

const names = (ledger: Ledger): string[] => recentEvents(ledger).map((one) => one.message).reverse();

/** A value that is no Param, given as one: the types stop it, and the ledger must stop it again at run time. */
const notA = (value: unknown): Param => value as unknown as Param;

test("7. tx undoes everything when the change throws", (t) => {
  const ledger = ledgerOf(t);
  const error = failure(
    () =>
      tx(ledger, () => {
        addEvent(ledger, { at: iso(0), kind: "first", message: "written first" });
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('job', 1)");
        throw new Refusal(409, "j-1 is done, not leased");
      }),
    "refused",
    "j-1 is done, not leased",
  );
  assert.ok(error instanceof Refusal);
  assert.equal(error.status, 409, "the error of the change gets out as it is, with its class");
  assert.deepEqual(recentEvents(ledger), [], "the row before the failure is gone too");
  assert.deepEqual(query(ledger, "SELECT * FROM counters"), []);
  assert.equal(ledger.db.isTransaction, false, "no transaction is left open");

  // The ledger answers again after the undo.
  tx(ledger, () => execute(ledger, "INSERT INTO counters (name, value) VALUES ('a', 1)"));
  assert.deepEqual(query(ledger, "SELECT name FROM counters"), [{ name: "a" }]);
});

test("8. tx inside tx: the undo of the outer undoes both; an inner change that throws, inside an outer that catches its error, undoes the inner change alone and leaves the outer's, which commits", (t) => {
  const ledger = ledgerOf(t);
  const put = (message: string): number => addEvent(ledger, { at: iso(0), kind: "test", message });

  assert.throws(
    () =>
      tx(ledger, () => {
        put("outer first");
        tx(ledger, () => put("inner"));
        throw new Error("the outer is undone");
      }),
    /the outer is undone/,
  );
  assert.deepEqual(names(ledger), [], "the undo of the outer undoes both");

  let caught: unknown;
  const result = tx(ledger, () => {
    put("outer first");
    try {
      tx(ledger, () => {
        put("inner");
        throw new Refusal(404, "no job j-9");
      });
    } catch (error) {
      caught = error;
    }
    // The outer goes on after the failure of the inner: its transaction is still open.
    put("outer last");
    return "the value of the change";
  });
  assert.equal(result, "the value of the change");
  assert.ok(caught instanceof Refusal, "the error of the inner change reached the outer as it was");
  assert.equal(caught.status, 404);
  assert.deepEqual(names(ledger), ["outer first", "outer last"], "the inner change alone was undone, and the outer's committed");

  // Three deep: the innermost fails, the middle one catches and goes on.
  tx(ledger, () => {
    put("a");
    tx(ledger, () => {
      put("b");
      assert.throws(() =>
        tx(ledger, () => {
          put("c");
          throw new Error("c failed");
        }),
      );
      put("d");
    });
    put("e");
  });
  assert.deepEqual(names(ledger), ["outer first", "outer last", "a", "b", "d", "e"]);
});

test("9. a tx whose change returns a promise throws, and nothing is committed", async (t) => {
  const ledger = ledgerOf(t);
  const stray: unknown[] = [];
  // A rejection that nobody awaits would end a server. The test listens, so that it is seen and not fatal.
  const onStray = (reason: unknown): void => {
    stray.push(reason);
  };
  process.on("unhandledRejection", onStray);
  t.after(() => {
    process.off("unhandledRejection", onStray);
  });

  failure(
    () =>
      tx(ledger, async () => {
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('promised', 1)");
      }),
    "ledger.promise",
    /returned a promise/,
  );
  assert.deepEqual(query(ledger, "SELECT * FROM counters"), []);

  // A change that fails after its first await: what it wrote is undone, and its rejection is spent.
  failure(
    () =>
      tx(ledger, async () => {
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('late', 1)");
        await Promise.resolve();
        throw new Error("the failure came late");
      }),
    "ledger.promise",
  );
  assert.deepEqual(query(ledger, "SELECT * FROM counters"), []);

  // A promise from an inner change undoes the inner change and refuses the outer as well.
  failure(
    () =>
      tx(ledger, () => {
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('outer', 1)");
        tx(ledger, async () => {
          execute(ledger, "INSERT INTO counters (name, value) VALUES ('inner', 1)");
        });
      }),
    "ledger.promise",
  );
  assert.deepEqual(query(ledger, "SELECT * FROM counters"), []);

  // The outer that catches it keeps its own change.
  tx(ledger, () => {
    execute(ledger, "INSERT INTO counters (name, value) VALUES ('outer', 1)");
    assert.throws(() =>
      tx(ledger, async () => {
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('inner', 1)");
      }),
    );
  });
  assert.deepEqual(query(ledger, "SELECT name FROM counters"), [{ name: "outer" }]);

  // A thenable that is no promise is refused the same way.
  failure(() => tx(ledger, () => ({ then: () => undefined })), "ledger.promise");

  await sleep(50);
  assert.deepEqual(stray, [], "no rejection is left for nobody to await");
  assert.equal(ledger.db.isTransaction, false);
});

test("a change that returned a promise runs on after tx threw, and nothing is run from it: no write of it lands outside a transaction", async (t) => {
  const ledger = ledgerOf(t);
  let loose: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    loose = resolve;
  });
  const met: unknown[] = [];
  failure(
    () =>
      tx(ledger, async () => {
        execute(ledger, "INSERT INTO counters (name, value) VALUES ('early', 1)");
        await gate;
        // The change runs on here, long after its tx threw and was undone.
        for (const call of [
          () => execute(ledger, "INSERT INTO counters (name, value) VALUES ('late', 1)"),
          () => query(ledger, "SELECT * FROM counters"),
          () => tx(ledger, () => execute(ledger, "INSERT INTO counters (name, value) VALUES ('later', 1)")),
        ]) {
          try {
            call();
          } catch (error) {
            met.push(error);
          }
        }
      }),
    "ledger.promise",
    /returned a promise/,
  );

  // Everybody else uses the ledger as before, while the change waits.
  assert.deepEqual(query(ledger, "SELECT * FROM counters"), [], "what it wrote before its wait was undone");
  assert.equal(execute(ledger, "INSERT INTO counters (name, value) VALUES ('other', 1)"), 1);
  const ctx = { ledger, company: { ids: { run: "r-", job: "j-" } } } as unknown as Ctx;
  assert.equal(tx(ledger, () => nextId(ctx, "job")), "j-1");

  loose();
  await sleep(25);
  assert.equal(met.length, 3, "each of its three steps on the ledger was refused");
  for (const error of met) assert.ok(error instanceof ForemanError && error.code === "ledger.promise", String(error));
  assert.match((met[0] as Error).message, /runs on after its tx threw/);
  assert.deepEqual(query(ledger, "SELECT name FROM counters ORDER BY name"), [{ name: "job" }, { name: "other" }], "nothing of it was written");
  assert.equal(ledger.db.isTransaction, false);
});

test("10. tx, query and execute on a closed ledger throw", (t) => {
  const ledger = ledgerOf(t);
  ledger.close();
  assert.equal(ledger.isOpen, false);
  for (const call of [() => tx(ledger, () => 1), () => query(ledger, "SELECT 1"), () => queryOne(ledger, "SELECT 1"), () => execute(ledger, "SELECT 1")]) {
    failure(call, "ledger.closed", /is closed: open it again/);
  }
  // A second close does nothing.
  ledger.close();
  assert.equal(ledger.isOpen, false);
});

test("11. a boolean parameter is refused with a message that names its place; 1 and 0 are bound", (t) => {
  const ledger = ledgerOf(t);
  const statement = "UPDATE workers SET stopRequested = ? WHERE name = ?";
  const error = failure(() => execute(ledger, statement, [notA(true), "ann"]), "ledger.boolean");
  assert.match(error.message, /parameter 1 of the statement "UPDATE workers SET stopRequested = \? WHERE name = \?"/);
  assert.match(error.message, /give 1 or 0/);
  failure(() => execute(ledger, statement, [0, notA(false)]), "ledger.boolean", /parameter 2 .* is false/);
  failure(() => query(ledger, "SELECT name FROM workers WHERE stopRequested = ?", [notA(false)]), "ledger.boolean", /parameter 1/);

  assert.equal(execute(ledger, "INSERT INTO workers (name, stopRequested, jobsTaken) VALUES (?, ?, ?)", ["ann", 1, 0]), 1);
  assert.deepEqual(query(ledger, "SELECT name, stopRequested, jobsTaken FROM workers"), [{ name: "ann", stopRequested: 1, jobsTaken: 0 }]);
  assert.equal(execute(ledger, "UPDATE workers SET stopRequested = 0 WHERE name = ?", ["ann"]), 1);
  assert.equal(queryOne(ledger, "SELECT stopRequested FROM workers WHERE name = ?", ["ann"])?.stopRequested, 0);
});

test("query gives rows that are plain objects, and execute says how many rows changed", (t) => {
  const ledger = ledgerOf(t);
  assert.deepStrictEqual(query(ledger, "SELECT 1 AS one, 'x' AS text, NULL AS none"), [{ one: 1, text: "x", none: null }]);
  assert.deepStrictEqual(queryOne(ledger, "SELECT 2 AS two"), { two: 2 });
  assert.equal(queryOne(ledger, "SELECT 1 AS one WHERE 0"), undefined);
  assert.equal(execute(ledger, "INSERT INTO counters (name, value) VALUES ('a', 1), ('b', 2)"), 2);
  assert.equal(execute(ledger, "UPDATE counters SET value = 9 WHERE name = 'nobody'"), 0);
  assert.equal(execute(ledger, "UPDATE counters SET value = 9 WHERE name = 'a'"), 1);
  assert.deepEqual(query(ledger, "SELECT name, value FROM counters ORDER BY name"), [
    { name: "a", value: 9 },
    { name: "b", value: 2 },
  ]);
  // No parameters at all is the common case.
  assert.deepEqual(query(ledger, "SELECT COUNT(*) AS n FROM counters"), [{ n: 2 }]);
});

test("a parameter node:sqlite cannot bind is refused by its place, and is not kept as null", (t) => {
  const ledger = ledgerOf(t);
  execute(ledger, "INSERT INTO counters (name, value) VALUES ('job', 1)");
  for (const [value, shown] of [
    [NaN, "NaN"],
    [Infinity, "Infinity"],
  ] as const) {
    const error = failure(() => execute(ledger, "UPDATE counters SET value = ? WHERE name = ?", [value, "job"]), "ledger.param", /give a finite number/);
    assert.match(error.message, new RegExp(`parameter 1 of the statement .* is ${shown}`));
  }
  for (const value of [undefined, { value: 2 }, [2]]) {
    failure(() => execute(ledger, "UPDATE counters SET value = ? WHERE name = ?", [notA(value), "job"]), "ledger.param", /parameter 1 .* cannot be bound/);
  }
  assert.deepEqual(query(ledger, "SELECT value FROM counters WHERE name = 'job'"), [{ value: 1 }], "nothing was written");
});

test("a statement that fails inside a change leaves the transaction to the change, and a foreign key is kept", (t) => {
  const ledger = ledgerOf(t);
  const result = tx(ledger, () => {
    execute(ledger, "INSERT INTO counters (name, value) VALUES ('job', 1)");
    assert.throws(() => execute(ledger, "INSERT INTO counters (name, value) VALUES ('job', 2)"), /UNIQUE constraint failed/);
    // The transaction survived the failure of one statement: the change goes on and commits.
    assert.equal(ledger.db.isTransaction, true);
    execute(ledger, "INSERT INTO counters (name, value) VALUES ('run', 1)");
    return "committed";
  });
  assert.equal(result, "committed");
  assert.deepEqual(query(ledger, "SELECT name FROM counters ORDER BY name"), [{ name: "job" }, { name: "run" }]);
  // foreign_keys is on: a row that names a job that is not there is refused.
  assert.throws(() => execute(ledger, "INSERT INTO job_attempts (jobId, attempt, worker, startedAt, outcome) VALUES ('j-nope', 1, 'ann', ?, 'running')", [iso(0)]), /FOREIGN KEY constraint failed/);
});
