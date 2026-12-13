// The schema of the ledger, as one ordered list. A ledger is never half migrated: every opening
// applies what is missing inside one transaction (ledger.ts), and the version moves with the change.
//
// A migration that has shipped is never edited, and a new one only adds: a table, an index, a column.
// It never drops, renames, retypes, and never changes a row. A ledger of an earlier version is
// opened by a later Foreman as it is; one of a later version is refused, and nothing is written.
import type { Migration } from "./types.ts";

/** Version 1: the ten tables of version 0, with their indexes. */
const VERSION_1 = `PRAGMA user_version = 1;

CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE queue_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  lastKind TEXT
);

CREATE TABLE settings (
  key       TEXT PRIMARY KEY,
  value     TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE events (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  kind    TEXT NOT NULL,
  message TEXT NOT NULL,
  jobId   TEXT,
  runId   TEXT,
  data    TEXT
);
CREATE INDEX events_job ON events (jobId, id);
CREATE INDEX events_run ON events (runId, id);

CREATE TABLE runs (
  id          TEXT PRIMARY KEY,
  pipeline    TEXT NOT NULL,
  status      TEXT NOT NULL,
  origin      TEXT NOT NULL,
  createdAt   TEXT NOT NULL,
  startedAt   TEXT,
  endedAt     TEXT,
  error       TEXT,
  owner       INTEGER,
  heartbeatAt TEXT,
  waitingFor  TEXT
);

CREATE TABLE stages (
  runId        TEXT NOT NULL REFERENCES runs (id),
  name         TEXT NOT NULL,
  title        TEXT NOT NULL,
  position     INTEGER NOT NULL,
  kind         TEXT NOT NULL,
  status       TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  limitMinutes INTEGER,
  activeMs     INTEGER NOT NULL DEFAULT 0,
  waitedMs     INTEGER NOT NULL DEFAULT 0,
  startedAt    TEXT,
  endedAt      TEXT,
  error        TEXT,
  log          TEXT NOT NULL DEFAULT '',
  jobId        TEXT,
  PRIMARY KEY (runId, name)
);

CREATE TABLE jobs (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  status          TEXT NOT NULL,
  role            TEXT,
  title           TEXT NOT NULL,
  prompt          TEXT,
  promptChars     INTEGER,
  task            TEXT NOT NULL,
  writes          TEXT NOT NULL,
  origin          TEXT NOT NULL,
  parentId        TEXT REFERENCES jobs (id),
  runId           TEXT REFERENCES runs (id),
  stage           TEXT,
  onceKey         TEXT,
  createdAt       TEXT NOT NULL,
  availableAt     TEXT,
  leaseUntil      TEXT,
  leasedBy        TEXT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  maxAttempts     INTEGER NOT NULL DEFAULT 0,
  doneAt          TEXT,
  result          TEXT,
  error           TEXT,
  note            TEXT,
  cancelRequested INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX jobs_ready ON jobs (kind, status, availableAt);
CREATE INDEX jobs_role ON jobs (role, status);
CREATE INDEX jobs_run ON jobs (runId, status);
CREATE UNIQUE INDEX jobs_once ON jobs (onceKey) WHERE onceKey IS NOT NULL;

CREATE TABLE job_attempts (
  jobId     TEXT NOT NULL REFERENCES jobs (id),
  attempt   INTEGER NOT NULL,
  worker    TEXT NOT NULL,
  startedAt TEXT NOT NULL,
  endedAt   TEXT,
  wallMs    INTEGER,
  outcome   TEXT NOT NULL,
  error     TEXT,
  PRIMARY KEY (jobId, attempt)
);

CREATE TABLE timers (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  kind         TEXT NOT NULL,
  everyMinutes INTEGER,
  time         TEXT,
  weekday      INTEGER,
  at           TEXT,
  enabled      INTEGER NOT NULL DEFAULT 0,
  nextRunAt    TEXT,
  lastFiredAt  TEXT,
  lastFiredKey TEXT,
  lastError    TEXT,
  updatedAt    TEXT NOT NULL
);

CREATE TABLE workers (
  name              TEXT PRIMARY KEY,
  lastVisitAt       TEXT,
  sittingStartedAt  TEXT,
  sittingMaxJobs    INTEGER,
  sittingMaxMinutes INTEGER,
  jobsTaken         INTEGER NOT NULL DEFAULT 0,
  stopRequested     INTEGER NOT NULL DEFAULT 0
);`;

/** Version 2: what a worker reports of its usage with its report, on the row of its attempt and apart from what was measured (§6.11). */
const VERSION_2 = `PRAGMA user_version = 2;

ALTER TABLE job_attempts ADD COLUMN reported TEXT;`;

/** Version 3: the refusals the report of an attempt met, on the row of the attempt (§6.2.8, D100). */
const VERSION_3 = `PRAGMA user_version = 3;

ALTER TABLE job_attempts ADD COLUMN refusals TEXT;`;

/** The migrations, version 1 first (§6.1). */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: "the tables of version 0", sql: VERSION_1 },
  { version: 2, name: "the usage a worker reports", sql: VERSION_2 },
  { version: 3, name: "the refusals a report met", sql: VERSION_3 },
];
