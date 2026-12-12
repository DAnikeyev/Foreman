import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { EVENT_KINDS, MIGRATIONS } from "../../src/core/index.ts";

const DOC = join(resolve(dirname(fileURLToPath(import.meta.url)), "..", ".."), "docs", "ARCHITECTURE.md");
const lines = readFileSync(DOC, "utf8").split("\n");

/** The lines of the first block of SQL after the line that starts with `after`. */
function sqlBlock(after: string): string[] {
  const start = lines.findIndex((line) => line.startsWith(after));
  assert.notEqual(start, -1, `the document has a line that starts with "${after}"`);
  const open = lines.indexOf("```sql", start);
  const close = lines.indexOf("```", open + 1);
  return lines.slice(open + 1, close);
}

test("the SQL of every migration is the SQL block of §6.1 that has its number, blank line for blank line", () => {
  MIGRATIONS.forEach((migration, index) => {
    assert.deepEqual(migration.sql.split("\n"), sqlBlock(`**Migration ${index + 1}.**`), migration.name);
    assert.equal(migration.version, index + 1);
  });
});

test("EVENT_KINDS is the table of §6.24, kind for kind, in its order", () => {
  const start = lines.findIndex((line) => line.startsWith("### 6.24 The events"));
  assert.notEqual(start, -1, "the document has the section of the events");
  const kinds: string[] = [];
  for (const line of lines.slice(start)) {
    if (line.startsWith("## ")) break;
    const row = /^\| `([a-z.]+)` \|/.exec(line);
    if (row !== null) kinds.push(row[1]);
  }
  assert.deepEqual([...EVENT_KINDS], kinds);
});

test("every migration only adds, and its first line moves the version with it", () => {
  assert.ok(MIGRATIONS.length > 0);
  const ADDS = /^(CREATE TABLE( IF NOT EXISTS)? |CREATE (UNIQUE )?INDEX( IF NOT EXISTS)? |ALTER TABLE [A-Za-z_]+ ADD COLUMN )/;
  MIGRATIONS.forEach((migration, index) => {
    assert.equal(migration.version, index + 1, "the versions are 1, 2, 3… in the order of the list");
    assert.ok(migration.name !== "");
    assert.equal(migration.sql.split("\n")[0], `PRAGMA user_version = ${migration.version};`, `${migration.name}: the version is set by the first line, inside the same transaction`);
    const statements = migration.sql
      .split(";")
      .map((statement) => statement.trim())
      .filter((statement) => statement !== "")
      .slice(1);
    assert.ok(statements.length > 0);
    for (const statement of statements) {
      assert.match(statement, ADDS, `${migration.name}: only what adds is allowed, and this is not: "${statement.slice(0, 48)}"`);
    }
  });
});
