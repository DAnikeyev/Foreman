# Foreman architecture, version 0: the build contract

This document is the contract that sixteen builders work from at the same time, each on one area, without talking to the others. It says what Foreman is, who owns which file, what every area exports and calls, what every contract is made of, and which tests each area must have. Where the brief left a question open, section 8 gives the answer this contract takes and the alternative.

## 0. How to read this document

- Sections 1 to 5: every builder reads them.
- Section 6 holds the cross-area contracts: what the areas promise each other.
- Section 7 has one part per area: its files, its exports, what it calls, the tests it must have, and where the scope text of its brief differs from this document.
- Section 8 lists every decision taken by default.

How to read the details:

- **"Must" and "never" bind. "May" is allowed. "Should" is advice.**
- A TypeScript block whose first line is `// path: <file>` is the exact content of that file's declarations. A `types.ts` is already written as its block says and belongs to the integrator alone: no builder edits it, adds to it or changes a name in it. What an implementation needs and the file lacks, the builder says in its result as a request to the integrator, and builds as far as the contract allows without it. Of the other blocks of this kind, `src/index.ts` is written too (the integrator's, §7.13); the helpers of §7.1, in `test/core/helpers`, the builder of foundation writes from theirs.
- Every implementation file an area's part names is there as a stub. A function or a class the contract declares has its signature and its doc comment, and its body throws `not built yet: <area>`. A value the contract gives, a number or the name, holds it; any other value throws when it is read, but the texts a stub leaves empty (`VERSION`, `DEFAULT_AUTOMATION_PROMPT`). A file whose functions the contract does not declare holds a comment that says what it will hold. The two files of the wiring and `src/cli/main.ts` are as §7.11 says. The builder of the area replaces the stubs under its paths with real implementations and changes no declaration: a signature, a name or a doc comment of the contract stays as it is written.
- A block titled **Exports** lists what the area's `index.ts` must offer, written as declarations. The bodies live in the area's other files.
- A TypeScript or JavaScript block whose first line is `// excerpt: <file>` shows the lines of a contract as they are in that file. The whole block is in the area's part, and a line of an excerpt is a line of the whole.
- A message in double quotes inside backticks is the exact text a user sees. `{name}` is filled in as the section says.
- Units. `ms`: milliseconds since the epoch, from the injected clock. `min`: minutes. Characters: UTF-16 code units, what `String.length` counts. Bytes: octets. Every moment in the ledger and in a JSON answer is `iso(ms)`: UTC, `YYYY-MM-DDTHH:MM:SS.sssZ`.
- Section numbers in the form §6.2 are links within this document.

## 1. The big picture

### 1.1 What the process does and never does

Foreman is one process, one command line and one SQLite file, the ledger. It keeps one queue of self-contained prompts. A worker (any coding agent, a chat, or a headless command line that Foreman starts) takes a job from the queue, does what the prompt says, and reports with one command. Before anything is accepted, code checks what the worker wrote, and a refusal names what to fix. Timers start runs of a pipeline and queue the roles' scheduled tasks. A page on the loopback address shows the board, the queue, the runs, the timers, the events and the health, and takes the operator's actions.

Foreman never calls a model. It never decides what a role would decide. It never publishes or sends anything. It holds no secret. A role is its charter and its files, not a session. Only the operator may make something public.

### 1.2 The eight design rules

| # | Rule | Where it lives in version 0 |
|---|---|---|
| 1 | The queue is the contract. | Every unit of model work is one row of `jobs` with its whole prompt, a lease, a backoff and a limited number of attempts (§6.2). The worker protocol is three commands (§6.18). |
| 2 | Output is checked by code before it is accepted, and the error names what to fix. | `Queue.complete` checks every file and runs the validators (§6.2, §6.8). Every refusal message in this document says what was wrong and what to give. |
| 3 | A role is its charter plus files, not a session. | A prompt names the charter, the previous report and the standing instructions (§6.6). No session state exists anywhere. |
| 4 | Code does what code can. | The kernel validates, times, counts, parses and resumes. A chat gets only what needs judgment, composition or a decision. |
| 5 | Prompts are bounded. | Fixed sections and caps (§6.6). A prompt names paths and commands; it never carries the content of a file or a status dump. |
| 6 | Authority is scoped. | The word `apply` (§6.6), the grants in `manages` (§6.10), the token and the loopback (§6.17), an external step only behind an operator stage (§6.3). |
| 7 | Every report line that begins `Needs the operator:` becomes a to-do. A refusal names its numbers so the next task can right it. | The report protocol (§6.7). Every refusal in this document carries its numbers. |
| 8 | Stages are idempotent and resume after a restart. Nothing public happens without the operator. | The run and stage state machine (§6.3). |

### 1.3 Non-goals

Each row names something version 0 must never contain, and what it does instead.

| Name | Never | Instead |
|---|---|---|
| `roles-in-kernel` | A role id, a title pattern, a command string, the company's name, the token header or an id pattern written in kernel code | All of them come from the company folder (§6.5) |
| `kernel-imports-module` | A kernel file that imports a module or company code | Modules register through the registries; only the composition root loads them (§4, §6.15) |
| `two-queues` | Two tables or two state machines, one for ticks and one for tasks | One table `jobs`, one implementation (§6.2) |
| `single-worker` | One worker at a time, or ticks always served before tasks | Any number of workers, and the fairness rule (§6.2) |
| `invisible-waiting` | A wait for a worker that spends the stage's time limit and shows nothing | Waiting is not work; health shows it (§6.3, §6.20) |
| `no-usage` | A job without its cost | One usage row per attempt (§6.11) |
| `two-truths` | One setting with a value in the file and another in the ledger | Each setting has one home (§6.23) |
| `procedure-outside-git` | The worker's procedure living only in an automation prompt outside the repository | `automation.md` in the company folder, printed by a command (§6.14) |
| `platform-paths` | Drive letters, hard-coded separators, shell command strings, a process stopped by its name | The rules of §2.3 |
| `all-knowing-controller` | One page controller that knows every product action | A generic shell and cards rendered on the server (§6.15, §7.2) |

### 1.4 Not in version 0

Not built now: fan-out shards, direct model API and idle-time transports, write-set checks, approval tiers, secrets, keeper, slots, journal, mailbox, planning bridge. A builder who finds that an area needs one of them stops and says so in the result.

## 2. Rules every builder follows

### 2.1 Language and toolchain

- TypeScript, run directly by Node 24 (type stripping). Erasable syntax only: no enums, no parameter properties, no namespaces, no angle-bracket assertions (write `x as T`).
- `verbatimModuleSyntax` is on: a type is imported with `import type`.
- A relative import ends in `.ts`. The build rewrites it to `.js`.
- No framework and no dependency: Node built-ins, `node:test`, `node:assert/strict`.
- Every export of every area's `index.ts` has a name no other area uses: the public API is the `export *` of all of them.
- Nothing decides from `Date.now()`: the clock is injected (`Ctx.clock`). A real interval (a look, a keep-alive) may use `setTimeout`, and its length is an option a test can shorten.
- `tx` never waits: its callback is synchronous and returns no promise.

### 2.2 Files

- Around 300 lines or less, split by responsibility. The structure test (§7.13) fails a file under `src` above 400 lines.
- The Files table of an area in section 7 names the files of the area as they are before the area is built. A file the area adds that the table does not name, a split that the rule above asks for, goes with a shared request for its row (the file and what it holds): the integrator adds the row. A file is never written outside the paths of the area (§3).
- Comments say why, not what.
- Static files of the page are `.html`, `.js` and `.css`; they are not type-checked and are copied to `dist/web/` by the build.

### 2.3 Windows, macOS and Linux

- `node:path` builds every path for a file operation. A path in config, in a prompt, in a message or in JSON is relative to the root with forward slashes.
- No drive letter, no hard-coded separator, no environment variable that exists on one system only, outside a branch on `process.platform`.
- No shell: a child is started with `spawn(file, args, …)`, an array of arguments, `windowsHide: true`, never with `shell: true`. No `.cmd` or `.bat` file: it needs a shell.
- A child is stopped by its handle or its pid, never by its name.
- Local times (a daily timer's `HH:MM`, the day of a report's name) come from the `Date` getters of the injected clock, which read the machine's zone.
- Paths are compared without case on `win32` and `darwin`, exactly on `linux`.

### 2.4 Tests

- `node --test "test/**/*.test.ts"`. Each test file runs in its own process.
- Temporary folders and fakes only: no credential store, no network, no real agent, an ephemeral port for a server (`0`), the injected clock instead of waiting.
- On Windows an open file cannot be removed: a test closes the ledger, the server and every child before it removes its temporary folder. The helpers of §7.1 do the retries.
- A test never writes into the repository's example folder: it copies the example to a temporary folder.
- A test that runs `doctor`, `start`, `stop` or `status` gives its company `server.port: 0`: then the command asks only a port of the test's own server, or none (§6.21), never the 8787 of the machine.
- A test of a local time computes it with the `Date` getters from the fake clock; it never writes a zone offset.
- The shared helpers are in `test/core/helpers`: inside the test root of foundation, so its builder writes them and no other builder does. Other areas import them and never edit them.
- Each area's tests are in its own folder and import the area through its `index.ts`.

### 2.5 The public repository

- No secret, token, credential, account handle or email address anywhere in the repository.
- No personal absolute path and no machine name: not in code, comments, docs, tests or the example.
- No code, text, name, file, person, channel, account or product of any private system. Read for the pattern elsewhere, then write your own here.
- No figure that was measured on a private system, and no story about one.

### 2.6 The scope text of a brief

Each builder's brief carries a scope text, written before this document. Where the two differ, this document wins: the builder builds what this document says, also where the part below does not name the difference, and it names that difference in its result, so that this document can. The last part of each area in section 7, **Against the scope text**, names the differences that were found when this document was written, so that nobody has to weigh two texts for them.

The paths an area may write are those of §3, the same as the first line of its part in section 7. A list of folders in a brief that nobody may touch names the folders of the other areas: when one of them is this area's own path, the path holds.

## 3. Ownership

| Area | Step | Paths | What lives there | Builder |
|---|---|---|---|---|
| foundation | 1 | `src/core`, `test/core` | The ledger and its migrations, errors, events, settings, ids, paths, the company file, the name and the version of the package, the context every area takes, and the test helpers (`test/core/helpers`) | Builder: foundation |
| web-shell | 1 | `src/web`, `test/web` | The page's static files: the document, the generic shell, the style sheet | Builder: web-shell |
| jobs | 2 | `src/jobs`, `test/jobs` | The one queue: ticks, tasks and to-dos; the validator registry; the queue settings | Builder: jobs |
| timers | 2 | `src/timers`, `test/timers` | The timer registry and its table; the never-twice rule | Builder: timers |
| roles | 3 | `src/roles`, `test/roles` | `roles.json`, the prompt builder, memory, the report protocol, report-section handlers, delegation | Builder: roles |
| pipeline | 4 | `src/pipeline`, `test/pipeline` | Runs and stages, the engine, the step registry, hooks, the routine timer, `pipeline.json` | Builder: pipeline |
| transports | 4 | `src/transports`, `test/transports` | The bridge and headless transports, the transport registry, `transports.json`, the worker loop, the automation prompt | Builder: transports |
| health | 4 | `src/health`, `test/health` | Health findings, the codes, the sweep of the server: it ends the leases that ran out and opens a to-do when nobody comes | Builder: health |
| usage | 4 | `src/usage`, `test/usage` | The usage rows and their sums | Builder: usage |
| http | 5 | `src/http`, `test/http` | The loopback server: security, the route table, the page and media, the live stream, the state document | Builder: http |
| cli | 5 | `src/cli`, `test/cli` | The command line: every command, one JSON line each | Builder: cli |
| modules | 6 | `src/modules`, `test/modules` | The module registry, the `html` tag, the kernel's own modules and cards | Builder: modules |
| app | 7 | `src/app`, `test/app` | The composition root, `serve`, the launcher, the module loader, the wiring of the command line, the structure test | Builder: app |
| example | 8 | `examples`, `test/e2e` | The example company and its fake worker | Builder: example |
| docs | 9 | `README.md`, `docs`, `test/docs` | The quick start, the company guide, the tests that keep the docs true | Builder: docs |
| smoke | 9 | `scripts`, `smoke`, `test/smoke` | The build's copy step, the pack smoke and its consumer | Builder: smoke |

Shared files belong to the integrator and to nobody else: every file named `types.ts`, `src/index.ts`, `package.json`, `tsconfig.json`, `tsconfig.build.json`, `.github/workflows/ci.yml`, `test/index.test.ts`, `.gitignore`. No builder makes a change in a shared file: it asks for it in its result, and the integrator makes it. Two changes are waited for, each asked for by the area that needs it (below).

No file is written by one builder and then by another. The wiring of the command line is two files, one for each area: `src/app/wiring.ts` holds `deps`, as a stub now and in full once app is built (§7.13); `src/cli/wiring.ts` is one line that re-exports it, is already written, and is changed by nobody (§7.11).

The two changes. `erasableSyntaxOnly` goes into `tsconfig.json` (D37): the builder of foundation asks for it in its first result, as a shared request (§7.1); the integrator applies it before the check of step 1; and from that check on the typecheck itself refuses an enum, a namespace and a parameter property, which the structure test holds (§7.13, test 40). And once the smoke area is built, `scripts.build` of `package.json` runs the copy of the page: the builder of smoke asks for it (§7.16). Every other shared file is already as this document says: `src/index.ts` is the public API of §7.13 from the first step on, and it exports `NAME` from the first step on.

## 4. How areas depend on each other

The steps are fixed:

| Step | Areas |
|---|---|
| 1 | foundation, web-shell |
| 2 | jobs, timers |
| 3 | roles |
| 4 | pipeline, transports, health, usage |
| 5 | http, cli |
| 6 | modules |
| 7 | app |
| 8 | example |
| 9 | docs, smoke |

The rules:

1. An area imports the real code only of areas of an earlier step. It never imports another area of its own step, and never a later one. The one exception is `src/cli/wiring.ts`: its one line re-exports `deps` from `src/app/wiring.ts`, a file of a later area (§7.11).
2. An area is imported only through its `index.ts`. No file outside an area imports one of its other files. The one exception is the same line of `src/cli/wiring.ts`.
3. What an area needs from a later area, or from one of its own step, is an interface in its own `types.ts`. The real implementation is given to it where everything is wired together: the composition root (`src/app`). An area never works around a missing implementation with a dynamic import.
4. No kernel file imports a module. Kernel files are everything under `src` except `src/modules` and `src/app`. Company code lives in the company folder and comes in through the module registry.
5. Every area's write is one transaction: alone when it is called alone, joined to the caller's when it is called inside one. `tx` joins under a savepoint: inside an open transaction it opens one, calls the function, releases the savepoint when the function returns, and rolls back to it when the function throws (§7.1).
6. An area writes only the tables named as its own in §6.1. It may read any table through `query`, `queryOne` and `execute` of foundation.
7. A ledger function never calls the engine, the server or a transport. A process that follows runs looks at the ledger on its own at least once per look, so a write from another process is seen within one look. A call to `Engine.wake()` only makes it sooner.
8. A company module has no runtime import of Foreman. It receives what it may use as its argument (§6.15); its imports of Foreman are `import type`.

## 5. Vocabulary

One word for one thing, everywhere: in this document, in the types, in the code, in the messages.

| Word | Meaning |
|---|---|
| root | The company's folder: where `foreman` runs. Absolute and real in `Ctx.root`. Given by `--root`, else `FOREMAN_ROOT`, else the working folder. |
| company | The operator's setup under `company/` of the root: its config, charters, reports, modules and state. |
| ledger | The one SQLite file, `company/state/foreman.db`. |
| operator | The person. The only one who may make something public. |
| role | One entry of `company/config/roles.json`. |
| charter | A role's markdown file. |
| job | One row of the one queue. Its `kind` is `tick`, `task` or `todo`. |
| tick | A job of kind `tick`: model work bound to a run's stage. |
| task | A job of kind `task`: a role's work. |
| to-do | A job of kind `todo`: the operator's. Never leased. The page's column "For you". |
| worker | Whoever takes jobs from the queue: a session using the command line, or a headless command line a transport starts. Known by a name (`--as`). The page leases under the name `page` (§6.15). |
| run | One pass of a pipeline. |
| stage | One ordered step of a pipeline. Its `kind` is `job`, `step` or `operator`. |
| step | Code a module registers, run by a stage of kind `step`. |
| pipeline | A named ordered list of stages, from `company/config/pipeline.json`. |
| timer | A registered schedule: `interval`, `daily`, `weekly` or `one-shot`. |
| the routine | The timer `routine`, which starts a run of a pipeline. |
| transport | The way a job reaches a worker: `bridge` (workers come to the queue) or a headless command line. |
| module | A bundle of registrations: cards, routes, slices, health checks, settings sections, timers, steps, validators, report handlers, transports, hooks. |
| card | What a module adds to the page: HTML rendered on the server. A main card, or a drawer card for one kind of item. |
| slice | One key a module adds to the state document. |
| state document | The JSON of `GET /api/state`: what the page shows. |
| sitting | The jobs one worker name takes in a row, between two stops. |
| finding | One line of health: a problem, a warning or an information, with its code and its fix. |

The board's four columns and the job states: **Queued** lists `queued` and `parked`, **Running** lists `leased`, **For you** lists `open`, **Done** lists `done`, `failed` and `cancelled`.

## 6. Cross-area contracts

### 6.1 The ledger

**Opening.** `openLedger(file)` creates the folder of the file when it is missing and opens the file with `new DatabaseSync(file, { timeout: busyTimeoutMs })`: the busy timeout (5000 ms) holds from the first statement. Then it sets two pragmas and nothing else: `journal_mode = WAL` (the server and a worker's command share the file) and `foreign_keys = ON`. SQLite does not wait for the lock that `journal_mode = WAL` takes when another process is making the same new file, and answers "locked" at once: `openLedger` asks again by itself until the busy timeout is over, and throws `ledger.locked` then. Write-ahead logging puts two more files beside the ledger, `-wal` and `-shm`: they belong to it.

**Binding.** node:sqlite binds no boolean: a flag is `1` or `0`, and `execute` refuses a boolean with a message that names the parameter. JSON is text. A moment is `iso(ms)` text; moments are compared as strings, which is chronological because every one has the same length and zone.

**The migration rule.**

1. Migrations are one ordered list in `src/core/migrations.ts`: `{ version, name, sql }`. Version 1 creates every table of version 0.
2. Opening always runs one `BEGIN IMMEDIATE` transaction, whatever the version: the version is read inside it, and every migration that is missing is applied inside it. `BEGIN IMMEDIATE` takes the write lock, so two processes that open one new file apply the migration once: the second waits for the first. A migration's `sql` is applied as it is, and its first line sets `PRAGMA user_version`, so the version moves with the change or not at all.
3. Additive only. A migration may `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` and `ALTER TABLE … ADD COLUMN`. It never drops, renames or retypes, and it never changes a row. A migration that has shipped is never edited: a change to the schema is a new migration at the end of the list.
4. A file whose `user_version` is higher than the newest migration is refused and nothing is written: `this ledger was written by a newer Foreman (schema {n}; this one knows {m})`.
5. An area that needs a column this section does not list does not add it. It says so in its result; the integrator adds a migration.

**Tables and who writes them.**

| Table | What one row is | Written by |
|---|---|---|
| `counters` | The last number given to an id kind (`run`, `job`) | foundation (`nextId`) |
| `queue_state` | One row: the kind of the last job leased, for the fairness rule | jobs |
| `settings` | One settings section: its id, its values as JSON, when it changed | foundation (`changeSettings`) |
| `events` | One line of the event log | every area, through `addEvent` |
| `runs` | One run | pipeline |
| `stages` | One stage of a run | pipeline |
| `jobs` | One job: a tick, a task or a to-do | jobs (pipeline and roles give it ticks and tasks through `Queue`) |
| `job_attempts` | One attempt of a job: the usage row | jobs |
| `timers` | One timer: its schedule and when it is due | timers |
| `workers` | One worker name: its last visit, its sitting, its stop flag | transports |

Any area may read any table. Only its writer writes it.

**Migration 1.** The text foundation applies, as it is:

```sql
PRAGMA user_version = 1;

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
);
```

**Columns of `jobs` in words.**

| Column | Of a tick or a task | Of a to-do |
|---|---|---|
| `kind` | `tick` or `task` | `todo` |
| `role` | The role's id | null |
| `title` | One line, at most 200 characters | The text after `Needs the operator:`, at most 200 characters |
| `prompt`, `promptChars` | The whole prompt, and its length in characters | null |
| `task` | JSON: the lines the task asks | JSON: the lines the operator is asked; `[the title]` unless the writer gives lines |
| `writes` | JSON: the relative paths the job must write, the report first | `[]` |
| `origin` | What queued it: `pipeline`, `timer`, `operator`, `role`, `report` | `report`, `pipeline`, `health`, `operator` |
| `parentId` | Of a delegated task: the manager's task | The job whose report asked, when one did |
| `runId`, `stage` | Of a tick: its run and its stage | null |
| `onceKey` | null, unless the writer wants a job made once (§6.2) | null, or the key that makes it once |
| `availableAt` | Not before this moment | null |
| `leaseUntil`, `leasedBy` | Of the current attempt | null |
| `attempts`, `maxAttempts` | Spent so far, and the most (copied from the settings at enqueue) | `0`, `0` |
| `doneAt` | When it ended | When it was done or cancelled |
| `result` | JSON `JobResult` | null |
| `error` | The last failure or refusal, or null | null |
| `note` | null, or what the operator wrote | Where it came from, or what the operator wrote |
| `cancelRequested` | 1 after the operator cancelled a leased job | 0 |

**Ids.** A run id is `{ids.run}{n}` and a job id is `{ids.job}{n}`, with `n` from `counters`, one more each time. The prefixes come from the company file. Ids are opaque everywhere else: nothing infers a kind from an id, and a lookup that finds nothing answers `no job {id}`.

### 6.2 The job state machine

#### 6.2.1 One table, one implementation

Ticks, tasks and to-dos are rows of `jobs`, told apart by `kind`. One implementation leases them, releases them, expires them and ends them. There is no second queue.

#### 6.2.2 The states

`JobStatus` has seven values.

| State | Meaning | Who gets here |
|---|---|---|
| `queued` | Waiting for a worker; `availableAt` says from when | ticks, tasks |
| `leased` | With a worker until `leaseUntil` | ticks, tasks |
| `done` | Accepted by code | all kinds |
| `failed` | Out of attempts | ticks, tasks |
| `cancelled` | Ended by the operator, by a cancelled run, or by a cancelled parent | all kinds |
| `parked` | Held by the operator until made ready | tasks only |
| `open` | A to-do not done yet | to-dos only |

`done` and `cancelled` are final. A to-do is only ever `open`, `done` or `cancelled`. A to-do is never leased: `leaseNext` and `lease` skip every row of kind `todo`.

**Origins.** `origin` says who queued the job, and is only ever shown: `pipeline` for a tick the engine queued, and for the to-do of an `operator` stage; `timer` for the routine and a role's schedule; `role` for **Run now** on a role (`POST /api/roles/{id}/run`); `operator` for `task add`, `todo add`, `POST /api/tasks` and `POST /api/todos`; `report` for the to-dos of the report protocol and for the tasks its handlers queue (§6.9); `health` for the to-do of the sweep. There is no origin `module`: a module changes the queue only through one of these roads, and the road says who queued.

#### 6.2.3 The transitions

| # | From | To | Who | Call |
|---|---|---|---|---|
| J1 | (new) | `queued` | The pipeline (a tick), a role timer, the operator, a manager's worker, a report handler (§6.9) | `Queue.enqueue` |
| J2 | (new) | `open` | The report protocol, an `operator` stage, the health sweep, the operator | `Queue.openTodo` |
| J3 | `queued` | `leased` | A worker of any transport, `tick next`, `worker`, the page | `leaseNext`, `lease` |
| J4 | `leased` | `done` | The worker that reports `--ok`, once code accepts the files | `complete` |
| J5 | `leased` | `queued` | The worker that reports `--fail`, or the queue when a lease runs out; only while `attempts < maxAttempts` | `fail`, `expire` |
| J6 | `leased` | `failed` | The same two, when `attempts = maxAttempts` | `fail`, `expire` |
| J7 | `leased` | `cancelled` | The queue, for a job with `cancelRequested`, when it reports or when its lease runs out | `complete`, `fail`, `expire` |
| J8 | `queued`, `failed` | `parked` | The operator; a report handler (§6.9). A task only | `park` |
| J9 | `queued`, `parked`, `failed` | `queued` | The operator | `retry` |
| J10 | `queued`, `parked`, `failed`, `open` | `cancelled` | The operator; the pipeline for the open ticks of a cancelled run; the cascade of a cancelled parent | `cancel`, `cancelRunJobs` |
| J11 | `leased` | `leased`, with `cancelRequested = 1` | The operator | `cancel` |
| J12 | `open` | `done` | The operator; `continueRun` | `finishTodo` |
| J13 | `open` | `cancelled` | The operator; `cancelRun` and `rejectRun` | `cancel` |

Every transition writes one event (§6.24) and notifies the listeners of `onChange`, after the commit. A refused call writes nothing and notifies nobody.

#### 6.2.4 Ready, and the fairness rule

A job is **ready** when it is `queued` and its `availableAt` is not after now.

`leaseNext` leases at most one job per call, in one transaction:

1. It ends the leases that ran out (`expire`, §6.2.7).
2. It finds the oldest ready tick and the oldest ready task. Oldest is by `createdAt`, then `id`; within a kind, a job that a timer queued goes after the others, so what the operator or a role asked for is served first.
3. A filter narrows both: `role` keeps only jobs of that role; `kind` keeps only that kind.
4. One candidate: it is leased. Two: **the kind that was leased last goes second.** The kind leased is kept in `queue_state.lastKind`, so workers in different processes alternate on one ledger. Nothing was ever leased (`lastKind` is null): **the tick goes first**, because a tick holds a run that goes on only through it. This is the fairness rule: a busy pipeline never starves the roles, and a busy role never starves the pipeline. The most a ready job waits behind the other kind is one lease.
5. None: `null`.

The transport loop, `tick next` and `worker` all lease through `leaseNext`, so the rule holds for every worker.

#### 6.2.5 The lease

A lease lasts `queue.leaseMinutes` (default 30), read from the settings at each lease. Leasing sets `status = leased`, `leasedBy` to the worker's name, `leaseUntil` to now plus the lease, `error` to null, adds 1 to `attempts`, writes a `job_attempts` row (`attempt`, `worker`, `startedAt = now`, `outcome = running`) and the event `job.leased`.

An attempt is spent when the lease is taken, not when it ends. A job has `maxAttempts` (default 3), copied from the settings when it was queued: a change of the setting later leaves the jobs in the queue as they are.

Version 0 has no renewal: one attempt ends within its lease. A worker that needs longer reports `--fail` before the lease runs out, with the reason.

#### 6.2.6 Backoff, and the third failed attempt

When an attempt ends badly, the job is released:

- `attempts < maxAttempts`: back to `queued`, with `availableAt = now + backoff`. The backoff is `queue.backoffMinutes` (default `[1, 5, 15, 60]`): the n-th failed attempt waits for the n-th number, the last number for every attempt after. With the defaults: after the first failed attempt 1 min, after the second 5 min.
- `attempts = maxAttempts`: `failed`, `doneAt = now`, never leased again by itself. With the defaults the third failed attempt fails the job.

In both cases `error` is `after {n} attempt{s}: {reason}`, the lease columns are cleared, the `job_attempts` row gets its `endedAt`, `wallMs` and `outcome`, and the event is `job.requeued` or `job.failed`.

A tick that fails fails its stage and its run (§6.3). A task that fails stays on the board in **Done** until the operator retries or cancels it.

#### 6.2.7 Lease expiry

A lease that ran out is ended when something looks: at the start of `leaseNext`, `lease`, `complete` and `fail`, and by the sweep of the server every 30 s (§6.20, §7.8). `expire()` ends every `leased` job whose `leaseUntil` is not after now: released with the reason `the lease ran out` (J5 or J6), or `cancelled` when `cancelRequested` is set (J7). It returns how many it ended.

A report that arrives after its lease ran out is refused, because `complete` expires first.

#### 6.2.8 Acceptance: `complete(id, file)`

Nothing is accepted before code has looked at it. In order:

1. `expire()`. The job must exist (`no job {id}`, 404), be of kind `tick` or `task` (`{id} is a to-do: it is ended with "{cli} job done {id}"`, 409) and be `leased` (`{id} is {status}, not leased: take it first with "{commands.next}"`, 409).
2. `file` is made a relative path with forward slashes (§7.1, `toRelative`) and compared to `writes`. It must be one of them, else `{id} is not accepted: "{file}" is not a file the job names. Write {writes joined with ", "}, and report one of them` (409).
3. **The built-in check**, on every path of `writes`: the file is there, is a file, is not empty, and is at most `limits.reportBytes` bytes. Each problem is one line: `{path}: missing`, `{path}: empty`, `{path}: is {n} bytes; the most a written file may be is {m}`.
4. **The validators** (§6.8): the one registered for the job's role, when there is one. It returns problems, each naming a file and what to fix.
5. Problems: one refusal, 409: `{id} is not accepted: {problems joined with "; "}`. The job stays `leased`: the attempt goes on, and the worker fixes what the message names and reports again.
6. One transaction. The job is read again. Not `leased` any more: `{id} is {status}: its lease ran out while the report was checked` (409). `cancelRequested` set: the job becomes `cancelled` (J7) and the answer is `{id} was cancelled by the operator while it ran` (409). Otherwise the job becomes `done`: `doneAt`, `result = { file, bytes, todos }`, no lease, no error; the `job_attempts` row ends with `outcome = done`; then the **accept steps** run (§6.7: the report protocol) and may add to `result.todos` or refuse; last the event `job.done`.
7. An accept step that throws undoes the whole transaction: the job stays `leased` and nothing it wrote remains. Its message is prefixed with `section "{heading}": ` when it is a section handler's.

The file of step 2 is the accepted file. The **report** of a job is the first path of `writes`.

#### 6.2.9 Cancel

- `queued`, `parked`, `failed`, `open`: `cancelled` at once.
- `leased`: the operator cannot stop a worker's session. `cancelRequested` is set (J11), the event says so, and the job becomes `cancelled` when the worker reports (J7, with the refusal of §6.2.8) or when its lease runs out. The headless transport stops its child for it within one look (§6.12).
- `done`, `cancelled`: `{id} is {status}: only a queued, leased, parked, failed or open job can be cancelled` (409).

**The cascade.** When a task becomes `cancelled`, the jobs whose `parentId` it is follow: `queued`, `parked`, `failed` and `open` ones are cancelled at once (and their own children with them), `leased` ones get `cancelRequested`, `done` and `cancelled` ones are left alone. The cascade runs when the parent becomes `cancelled`, so for a leased parent at its report or at the end of its lease.

`cancelRunJobs(runId)` is the pipeline's share of a cancelled run: every `queued` tick of the run is cancelled, every `leased` tick gets `cancelRequested`, and the rest is left alone. It returns how many it touched.

#### 6.2.10 Park and retry

**Park** is the operator's hold. `park` takes a `queued` or `failed` task to `parked`: `availableAt` becomes null, and nothing leases it until the operator makes it ready. Refusals, in this order: a leased job, `{id} is with {worker}: wait for its report, or cancel it`; a tick of any other status, `{id} is a tick of run {runId}: cancel or retry the run`, because a tick is its run's to hold; a job of another status, `{id} is {status}: only a queued or failed job can be parked`. A to-do gives the third: it is never parked (§6.2.2).

**Retry** starts a fresh cycle. `retry` takes a `queued`, `parked` or `failed` task to `queued` with `attempts = 0`, `availableAt = now` and no error. A job in a backoff is made ready at once by it. Refusals: a to-do (`{id} is {status}: only a queued, parked or failed task can be retried`); a tick, which its run decides: when its run is `failed`, `{id} is a tick of run {runId}, which is failed: retry the run with "{cli} run retry {runId}"`; else `{id} is a tick of run {runId}, which is {run status}: a tick is never retried by itself`.

#### 6.2.11 To-dos and `onceKey`

`openTodo` makes a row of kind `todo`, status `open`, no lease, `maxAttempts = 0`. Its `task` is the lines the operator is asked; left out, the title is its one line. With a `onceKey`, it is made once for ever: while a job with that key exists, whatever its status, `openTodo` returns that job and writes nothing. The unique index `jobs_once` is the guard, so it holds across processes.

The keys version 0 uses:

| To-do | `onceKey` | Opened by |
|---|---|---|
| A report line | none: the report is read once, inside the transaction that accepts it | the report protocol |
| The gate of an `operator` stage | `stage:{runId}:{stage}` | the pipeline |
| Nobody came for a waiting job | `nobody-came:{jobId}` | the health sweep |

`finishTodo(id, note)` takes `open` to `done`; otherwise `{id} is {status}, not open` (409).

#### 6.2.12 A tick's waiting time is not its stage's time

A stage of kind `job` has no time limit of its own, because it does no work: it puts one tick in the queue and waits. Waiting for a worker is not work, so it spends no limit. The bounds of a tick are its lease and its attempts (§6.2.5, §6.2.6). A limit in the pipeline belongs to a stage of kind `step` and counts that stage's own work only (§6.3). A tick that nobody takes waits until a worker comes; health says so (§6.20).

#### 6.2.13 What the queue refuses, in one place

Every refusal is a `Refusal` with its status; the command line prints it and exits 1.

| Situation | Message | Status |
|---|---|---|
| No such job | `no job {id}` | 404 |
| `complete` or `fail` on a job that is not leased | `{id} is {status}, not leased: take it first with "{commands.next}"` | 409 |
| `complete` or `fail` on a to-do | `{id} is a to-do: it is ended with "{cli} job done {id}"` | 409 |
| `fail` without a reason | `the reason must be a non-empty text` | 400 |
| `lease` on a job not ready | `{id} cannot be leased now: {why}`, with `why` one of `it is {status}`, `it is queued until {availableAt}`, `it is leased by {worker}` | 409 |
| `enqueue` with nothing to do | `a job needs a prompt`, `a job needs at least one file to write`, `a job needs a title`, `{path} is not a path relative to the root` | 400 |
| `enqueue` with a path that is the standing instructions | `{path} is the standing instructions: no job writes them` | 400 |
| `park` on a tick | `{id} is a tick of run {runId}: cancel or retry the run` | 409 |
| `park` on a job that is not `queued` or `failed` | `{id} is {status}: only a queued or failed job can be parked`; a leased job: `{id} is with {worker}: wait for its report, or cancel it` | 409 |

A reason is cut to 500 characters. A title is cut to 200.

### 6.3 The run and stage state machine

#### 6.3.1 Runs

A run is one pass of a pipeline. `RunStatus` has seven values: `queued`, `running`, `waiting`, `done`, `failed`, `rejected`, `cancelled`.

- `queued`: made, waiting for the pipeline to be free.
- `running`: followed by one process, its owner (§6.3.5).
- `waiting`: stopped at a stage of kind `operator` until the operator answers. A waiting run does not hold the pipeline.
- `done`, `failed`, `rejected`, `cancelled`: ended. Only `failed` can be continued, by a retry.

#### 6.3.2 Stages and their kinds

A stage is one row of `stages`. `StageStatus` has eight values: `pending`, `running`, `waiting`, `done`, `failed`, `rejected`, `skipped`, `cancelled`. **Settled** means `done` or `skipped`: the engine never visits a settled stage again.

| Kind | What the stage does | What bounds it |
|---|---|---|
| `job` | Puts one tick in the queue for the role it names, and waits for it | Nothing of its own: the tick's lease and its attempts (§6.2.12) |
| `step` | Runs code that a module registered, under a control that can stop it | `limitMinutes`: the stage's own work (§6.3.6) |
| `operator` | Opens a to-do and waits for the operator | Nothing |

**The tick of a `job` stage.** A stage has at most one tick that is open. When the stage starts (S2), the engine looks at the newest tick of that run and stage:

| That tick is | The engine |
|---|---|
| Not there, `failed` or `cancelled` | Puts a new tick in the queue (origin `pipeline`), with the prompt of §6.6 built for the stage. A tick that failed or was cancelled belongs to an earlier attempt of the stage, which ended before this one began (§6.3.10) |
| `queued` or `leased` | Waits for it: a worker may hold it from before a restart |
| `done` | Takes its result; the stage is `done` and no model work is repeated |

While the stage waits, the engine looks at the tick at least once per look and writes each change of its status to the stage's log. What the tick becomes then decides the stage:

| The tick | The stage |
|---|---|
| `done` | `done` (S3) |
| `queued` again after a failed attempt | Waits on: the tick has attempts left (§6.2.6) |
| `failed` | `failed` (S5), with `job {id} failed: {the tick's error}` |
| `cancelled` | `failed` (S5), with `job {id} was cancelled: cancel the run to stop it`. The operator cancelled the tick by hand, and the stage makes no new tick behind the operator's back. A retried run makes one (§6.3.10) |

The tick of a run that is being cancelled is not looked at: the canceller ends the stage itself (§6.3.9).

#### 6.3.3 The transitions of a run

| # | From | To | Who | Call |
|---|---|---|---|---|
| R1 | (new) | `queued` | The operator, the routine | `startRun` |
| R2 | `queued` | `running` | The engine, when no run is running: the oldest first | the claim |
| R3 | `running` | `done` | The engine, when every stage is settled | |
| R4 | `running`, `queued` | `failed` | The engine, when a stage fails; and at the claim, when the pipeline is refused with its steps, before any stage starts (§6.3.11) | |
| R5 | `running` | `waiting` | The engine, at an `operator` stage whose to-do is open | |
| R6 | `waiting` | `queued` | The operator, with `continueRun` or by marking the to-do done | `continueRun` |
| R7 | `waiting` | `rejected` | The operator, with `rejectRun` or by cancelling the to-do | `rejectRun` |
| R8 | `queued`, `running`, `waiting` | `cancelled` | The operator | `cancelRun` |
| R9 | `failed` | `queued` | The operator | `retryRun` |
| R10 | `running`, owner gone | `running`, new owner | The engine, at its start and at every look at which it follows no run | the recovery |

Every transition writes one event (§6.24).

#### 6.3.4 The transitions of a stage

| # | From | To | When |
|---|---|---|---|
| S1 | (new) | `pending` | R1: every stage of the pipeline is written at its position |
| S2 | `pending` | `running` | The engine starts the stage: `attempts` grows by one, `startedAt` is now, `endedAt` and `error` are cleared |
| S3 | `running` | `done` | A `job` stage: its tick is `done`. A `step`: it returned. An `operator` stage: its to-do was done already |
| S4 | `running` | `waiting` | An `operator` stage whose to-do is open (with R5) |
| S5 | `running` | `failed` | The tick failed for good; the step threw, exceeded its limit, or is not registered (with R4) |
| S6 | `running` | `cancelled` | R8 while a step still runs: the canceller writes the row; the engine only halts the step |
| S7 | `waiting` | `done` | R6: the operator continued the run |
| S8 | `waiting` | `rejected` | R7 |
| S9 | `waiting` | `cancelled` | R8 |
| S10 | `pending` | `skipped` | After a stage that failed; at R7; at R8; at R4 when the run was refused at its claim |
| S11 | `running` | `pending` | R10: the stage that ran when its owner died gets `error = interrupted: the owner is gone` and its `endedAt` |
| S12 | `failed`, `skipped` | `pending` | R9 |

**The events of a stage.** S2 writes `run.stage.started`. S3 and S7 write `run.stage.done`. S4 writes `run.stage.waiting`, S5 `run.stage.failed`, S8 `run.stage.rejected`, S6 and S9 `run.stage.cancelled`. S1, S10, S11 and S12 write no event of their own: the event of the run says it (`run.queued`, `run.rejected`, `run.cancelled`, `run.failed`, `run.resumed`, `run.retried`), and so no hook is called for them (§6.3.12). The event of S7 says `continued by the operator` where the others say the time (§6.24).

**`attempts` of a stage** counts every S2. A stage that starts again after a retry (R9) or a restart (R10) has 2, and each `run.stage.started` says its number.

#### 6.3.5 One at a time, the owner, the heartbeat, the resume

- **One run runs at a time.** The claim (R2) is one transaction that gives the pipeline to the oldest `queued` run only when no run is `running`. A run that waits (R5) gives the pipeline up; the next `queued` run starts.
- **The owner.** `runs.owner` is the pid of the process that follows the run. It is null when the run is not `running`.
- **The heartbeat.** While a process follows a run it writes `runs.heartbeatAt` whenever the last beat is 10 s old (`DEFAULT_HEARTBEAT_MS`). It beats while a step runs and while a stage waits for a tick.
- **What a run waits for.** A `waiting` run names its to-do in `waitingFor`, and the `startedAt` of its stage says since when. A `running` run whose `job` stage waits for a tick has the tick's id in that stage's `jobId`, since that stage's `startedAt`. Both are in the state document (§6.19); health says the first (§6.20, `run.waiting`).
- **Gone.** A `running` run is ownerless when its owner is null, when no process has that pid (`process.kill(pid, 0)` fails with `ESRCH`; `EPERM` means alive), or when its heartbeat is 10 min old (`DEFAULT_STALE_MS`). And a run is ownerless when it says the pid of this very process and no engine in it follows it: no other process can have that pid, so an engine that stopped left it (below), and the next start takes it up at once instead of waiting for its beat to grow old.
- **Resume after a restart (R10).** When the engine starts, and at every look at which it follows no run, before it claims one (D84), it takes up every `running` run that is ownerless: the stage that was `running` goes back to `pending` (S11), the owner becomes this process, the heartbeat is now, the event is `run.resumed`, and the run goes on from its first stage that is not settled. A stage that runs again finds what it made before and leaves what is valid (§6.3.13). A run whose owner is alive and beating belongs to another process and is left alone. So a run whose owner died while this server was up is taken up at the next look, and not only at a start.
- **A graceful stop** (`Engine.stop()`, called when the server stops): every step that runs is halted, its child is stopped by its handle, and the engine stops following. The rows are left as they are: the run stays `running` with its owner, and the next start of an engine, or the next look of one that is up and follows nothing once that owner is gone, takes the run up. A hard kill leaves the same rows, and the same recovery.

Ten minutes is long on purpose: a process that is busy may beat late, and a pid can be given to another process. The cost is that a run whose owner died with its pid reused at once waits at most ten minutes.

#### 6.3.6 A limit counts the stage's own work

A stage of kind `step` has `limitMinutes` (a whole number from 1 to 1440). The limit is measured by the stage's control from the moment the step starts, and it is checked while the step runs and when it returns. When it is exceeded, the step is halted and the stage fails with `stage {name} timed out: it exceeded its limit of {n} min of its own work`. `stages.activeMs` gets the time the step ran.

A stage of kind `job` has no `limitMinutes`: its waiting is not work (§6.2.12), and `stages.waitedMs` gets the time it waited for its tick.

#### 6.3.7 The log tail

`stages.log` holds the last 400 lines of the stage, joined with a line break. While the stage runs, the engine writes it at most every 500 ms; it writes it when the stage ends. The state document shows the last 40 lines; `GET /api/runs/{id}/stages/{stage}/log` gives them all.

#### 6.3.8 Waiting for the operator

An `operator` stage is the gate: nothing after it runs until the operator says so.

1. The stage starts (S2). The engine opens a to-do with `onceKey = stage:{runId}:{stage}`, the stage's title, and the note `run {runId} waits at stage {stage}`, unless one exists (§6.2.11).
2. The to-do is `done`: the stage is `done` at once (S3) and the run goes on. This is how a retried run passes a gate it already passed.
3. The to-do is `cancelled`: the operator said no. The stage is `rejected` (S8) and the run follows R7.
4. The to-do is `open`: the stage is `waiting` (S4), `stages.jobId` is the to-do's id, `runs.waitingFor` is the to-do's id, the run is `waiting` (R5), and the engine stops following it.
5. From there the operator, or the board:
   - **Continue.** `continueRun` (R6): the stage is `done` (S7), the to-do is `done` if it is still open, the run is `queued` and is claimed when the pipeline is free. The operator may instead mark the to-do done on the board or with `job done`: the engine sees it at its next look and calls `continueRun`.
   - **Reject.** `rejectRun(id, note)` (R7): the stage is `rejected` (S8) with the note or `rejected by the operator`, the stages after it are `skipped` (S10), the to-do is `cancelled`, the run is `rejected`. A to-do cancelled by hand leads here the same way.
   - **Cancel the run** (R8): the stage is `cancelled` (S9) and the to-do is `cancelled`.

`continueRun` on a run that is not `waiting`: `{id} is {status}, not waiting: only a waiting run can be continued` (409). `rejectRun` likewise.

#### 6.3.9 Cancel

`cancelRun` takes a `queued`, `running` or `waiting` run to `cancelled` (R8) in one transaction: the run gets its `endedAt` and `error = cancelled by the operator`; every `pending` stage becomes `skipped`; the stage that is `waiting` or `running` becomes `cancelled` (S6, S9); the open to-do of a waiting stage is cancelled; `cancelRunJobs` ends the open ticks (§6.2.9). A step that still runs is halted by the engine that runs it within one look, and its child is stopped. The canceller writes the rows, so a stage never stays `running` when the process that ran it is dead. A run that ended: `{id} is {status}: only a queued, running or waiting run can be cancelled` (409).

#### 6.3.10 Retry

`retryRun` takes a `failed` run back to `queued` (R9): every stage that is `failed` or `skipped` becomes `pending` (S12), which for a run refused at its claim is every stage of the pipeline; `endedAt` and `error` are cleared. When the run reaches the stage again it starts a new attempt (S2), and a `job` stage makes a new tick (§6.3.2). A run that is not `failed`: `{id} is {status}: only a failed run can be retried` (409).

#### 6.3.11 A registered step

A module registers a step definition (`StepDefinition`, §7.6): an id of the form `{module id}:{name}`, a title, its `effect`, and `run(ctx)`. The contract of `run`:

- It is idempotent: run again, it leaves alone what its valid output already did.
- It does its work through the `StepContext`: `log(line)` for the stage's log, `control.check()` often (it throws when the stage must stop), `control.sleep(ms)` instead of its own timer (it ends early when the stage must stop), and `runCommand(control, file, args, options)` from pipeline for a child process. A child started by hand is registered with `control.child(child)` so that a halt stops it.
- It never starts a child with a visible window, and never stops one by its name.
- `effect` is `internal` when the step changes nothing outside the company folder, and `external` when it does. An `external` step may run only in a pipeline that has an `operator` stage before it. The check needs the registered steps, and only the server has them: so the engine makes it before it claims a run, with `loadPipelines(ctx, steps)` (below), and nobody else does. Its message: `company/config/pipeline.json: {where}: the step "{uses}" acts outside the company folder, so an operator stage must come before it`. This is the code behind "nothing public happens without the operator".
- It throws to fail the stage; the message is the stage's `error`.

A stage whose `uses` names no registered step fails with `no step "{uses}": the registered steps are {list or "none"}`.

**A pipeline refused at the claim.** `startRun` reads `pipeline.json` and refuses what is wrong there before it queues a run: a pipeline nobody knows, a `job` stage with a role nobody knows. It reads the file with `loadPipelines(ctx)`, without the steps, so the rule of the external steps is not checked there, nor by `doctor`: what a command line gets of the company's modules (`Extensions`, §7.11) has no step, and only the server has the `StepRegistry`. The engine makes the check, at the claim, in two parts. Before the transaction of the claim it reads the pipeline of the run with `loadPipelines(ctx, steps)`, outside the transaction. In the transaction it reads the run again, and a refusal changes the run only while it is still `queued`: a run that was cancelled in between is left as it is, and nothing is written. A refusal fails the run before any stage starts (R4 from `queued`): the run is `failed`, its `error` is the refusal's message, every stage is `skipped` (S10), the event is `run.failed` (its `{stage}` is the first of the pipeline), and the engine goes on to the next `queued` run. So a step registered as `external`, or turned from `internal` to `external`, after runs were queued, stops those runs at the gate they were meant to pass.

#### 6.3.12 Hooks

Hooks are functions registered by modules (`PipelineHooks`, §7.6). They are called by the engine, in the server, from the event log. At the end of each look the engine reads, with `eventsAfter` (§7.1), every event of the log after the last one it read: in pages of 500, the oldest first, until a page holds fewer than 500. For each event it calls the hook of its row below: every registered hook list in the order of registration, awaited before the engine goes on, so a slow hook holds the engine.

| Hook | After the event | The transition |
|---|---|---|
| `runStarted` | `run.started` | R2 |
| `stageStarted` | `run.stage.started` | S2 |
| `stageEnded` | `run.stage.done`, `run.stage.waiting`, `run.stage.failed`, `run.stage.rejected`, `run.stage.cancelled` | S3, S4, S5, S6, S7, S8, S9 |
| `runEnded` | `run.done`, `run.failed`, `run.rejected`, `run.cancelled` | R3, R4, R7, R8 |

So a transition the engine made itself is hooked in the look that made it. One made by a command in another process, or by a route's handler, is hooked at the next look, within one look. Every `run.cancelled` event calls `runEnded`, also for a run that never started. Events written before the engine started are never hooked: a run that ended while no server ran is not announced again, and R1, R5, R6, R9 and R10 have no hook, because a run that goes on is neither started nor ended.

A hook never changes what happens to the run: it is called after the ledger write. One that throws is caught, and the event `hook.failed` is written: `hook {owner}.{name}: {message}`. `{owner}` is the id of the module that registered the hooks, and `{name}` the hook's own name (`stageEnded`); the composition root, if it ever registers one, is `app` (§7.6).

#### 6.3.13 Idempotence, in one paragraph

A stage that runs again after a restart or a retry finds what it made before. A `job` stage reuses its tick's result (§6.3.2). An `operator` stage reuses its to-do (§6.3.8). A `step` is written to leave valid output alone (§6.3.11). A tick is created only when the stage has none that is open or done.

#### 6.3.14 The refusals of the pipeline

| Situation | Message | Status |
|---|---|---|
| No such run | `no run {id}` | 404 |
| No such stage | `no stage {stage} in run {id}` | 404 |
| A pipeline that is not in the file | `no pipeline "{id}": the pipelines are {list or "none"}` | 404 |
| A `job` stage that names a role that is not in the file | `pipeline {id}, stage {stage}: there is no role "{role}" in company/config/roles.json` | 400 |
| A tick cancelled by hand while its stage waits (§6.3.2) | `job {id} was cancelled: cancel the run to stop it`, the stage's `error` and the run's | none: the tick's cancellation was asked for |
| A pipeline refused at the claim (§6.3.11) | The refusal's message, the run's `error` | none: no call is refused |
| Cancel, continue, reject, retry in the wrong state | §6.3.8, §6.3.9, §6.3.10 | 409 |

### 6.4 Timers

#### 6.4.1 The kinds

A timer has a spec of one of four kinds. A field that the kind does not use is refused, so is a field nobody uses.

| Kind | Fields | Rule |
|---|---|---|
| `interval` | `everyMinutes` | A whole number from 15 to 43200 (30 days) |
| `daily` | `time` | `HH:MM`, from `00:00` to `23:59`, the machine's local time |
| `weekly` | `time`, `weekday` | `weekday` is a whole number from 0 to 6, Sunday = 0 |
| `one-shot` | `at` | An ISO 8601 moment. Without a zone it is local time. It must be ahead when the timer is set |

The message of a bad field is `timer {id}: {field} {what is wrong}: give {the shape}`; for example `timer routine: time must be "HH:MM", from 00:00 to 23:59 (got "9:00")`.

A timer id matches `^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$`. The kernel uses `routine` and `role:{roleId}`; a module uses `{moduleId}:{name}`.

#### 6.4.2 The next moment

`nextAt(spec, after)` is the first moment after `after`: for an `interval`, `after` plus its minutes; for `daily`, today at `time` when that is still ahead, else tomorrow; for `weekly`, the first of the next seven days that is `weekday` at `time`; for a `one-shot`, `at` when it is ahead, else null.

#### 6.4.3 The never-twice rule

A due moment fires at most once, whatever happens: a restart, two processes, a clock that jumps, an action that fails.

A moment is identified by its instant: the `nextRunAt` that is due. `check()` is one transaction:

1. It takes every timer that is enabled, has a `nextRunAt`, and whose `nextRunAt` is not after now, the oldest first.
2. For each: `dueAt` is its `nextRunAt`. The **next** moment is `nextAt(spec, after)` with `after` the later of `dueAt` and now. It writes `nextRunAt`, `lastFiredAt = now`, `lastFiredKey = dueAt`, `lastError = null`. A one-shot turns itself off (`enabled = 0`, `nextRunAt = null`).
3. In a `tx` of its own, so under a savepoint (§7.1), it calls the timer's action, `fire(ctx)`, which is synchronous and writes only through the ledger.
4. The action returned: the event is `timer.fired` with its note, or `timer.skipped` with its reason.
5. The action threw: the savepoint is rolled back, so nothing it wrote remains; `lastError` is its message, and the event is `timer.failed`.

The schedule moves in the same transaction as the action, so a second process finds no due row, and a crash leaves either both or neither. An action that fails does not get its moment again: the moment is spent, the error is on the timer, and the next moment is the next chance.

The server calls `check()` at once when it starts and then every 20 s. A test calls `check()` itself.

#### 6.4.4 A restart

`nextRunAt` is in the ledger. A moment that passed while Foreman was not running fires once, at the first `check()` after the start. When more than one moment was missed, only the last is acted on, because the next moment counts from now (§6.4.3, step 2).

When the timer is on time, the next moment counts from `dueAt`, so an interval does not drift: checked 20 min late, an hourly timer keeps its hours.

#### 6.4.5 A clock change

| What happens | What a timer does |
|---|---|
| The clock jumps forward, or the machine sleeps and wakes | As a restart: each moment that passed fires once, and the next counts from now |
| The clock is set back | Nothing fires twice: `nextRunAt` and `lastFiredKey` are instants, not days. A `nextRunAt` that is now further away simply waits |
| The machine's zone changes | Not detected in version 0: the stored instant fires once at the wrong local time, and the next moment is computed in the new zone |
| A local time that does not exist on a day (the spring change) | Fires one hour later that day |
| A local time that occurs twice on a day (the autumn change) | Fires at the first |

#### 6.4.6 Changing a timer

`set(id, { enabled?, spec? })` is one transaction and writes the event `timer.changed`:

- A spec is validated (§6.4.1) and replaces the old one; `enabled` stays.
- `enabled: true` sets `nextRunAt = nextAt(spec, now)`: the next moment counts from now, so a daily time that passed today waits for tomorrow. A one-shot whose `at` is not after now is refused: `timer {id}: {at} is not after now: give a moment ahead`.
- `enabled: false` sets `nextRunAt = null`: nothing is due.

`runNow(id)` runs the action now, whatever the schedule: the schedule does not move, and the event is `timer.fired` with `(by the operator)` added to the note. An action that throws gives `timer {id} failed: {message}` (409) and writes `lastError`.

An unknown id: `no timer {id}: the timers are {list or "none"}` (404).

#### 6.4.7 The routine and the schedules of the roles

- **The routine** is the timer `routine`, titled `Routine`, with the default spec `{ "kind": "daily", "time": "09:00" }`. It starts disabled like every timer: it runs by itself only when the operator turns it on. Its action: when a run of its pipeline is `queued` or `running`, `{ skipped: "run {id} is {status}" }`; else `startRun` (origin `timer`) and `{ note: "run {id} queued" }`. Its pipeline is `routine.pipeline` of the company file, else the first of `pipeline.json`.
- **A role's schedule** is the timer `role:{roleId}`, titled `{role name}: schedule`, with the role's `scheduleDefault` as its spec. Its action: the role has no `defaultTask`, `{ skipped: "the {roleId} role has no default task" }`; a task of the role is `queued`, `leased` or `parked`, `{ skipped: "a task of the {roleId} role waits already or is with a worker" }` (a moment is skipped, never two tasks of one default); else a task with the default lines, origin `timer`, and `{ note: "task {job id} queued" }`.

### 6.5 The company folder and its config files

#### 6.5.1 The layout

```text
{root}/
  company/
    config/
      company.json        the company: foundation reads it (§6.5.3)
      roles.json          the roles (§6.5.4)
      pipeline.json       the pipelines (§6.5.5)
      transports.json     the headless transports, when there are any (§6.5.6)
      instructions.md     the standing instructions, when there are any (§6.5.7)
      automation.md       the worker procedure, when the default is not enough (§6.14)
    roles/{roleId}/       a charter, where roles.json says (the guide recommends here)
    reports/{roleId}/     what the roles write
    modules/              company modules, each named in company.json
    state/                the ledger and its -wal and -shm, foreman.log, server.json, prompts/
```

`company/state/` is never committed: the example carries a `.gitignore` that says so, and the guide says so.

`company.json` and `transports.json` are read when a process starts: `company.json` by `openCtx`, `transports.json` by `openApp` (§7.13) when it makes the registry. A change to one takes effect at the next start of the server or of a command. `roles.json` and `pipeline.json` are read at every use, and so are `instructions.md` and `automation.md`: a change to one takes effect at once, except the timer of a role, which is registered at the start (§6.4.7). A config file that is not there is an empty one.

#### 6.5.2 The rules of every config file

- A message about a config file begins with its path relative to the root: `company/config/roles.json: roles[2].id: …`.
- A field nobody knows is refused: `{where}: unknown field: the fields are {list}`.
- A field of the wrong shape is refused with what was given: `… (got {the value as JSON})`.
- A field that is needed and is not there is refused: `{where}: {field} is needed`. Where a file is described, a field that may be left out is said to be, with what it is then.
- A path in a config file is relative to the root, with forward slashes, and has no way up (`..`), no dot part and no drive.

#### 6.5.3 `company.json`

| Field | Shape | Default | Rule |
|---|---|---|---|
| `name` | string | The name of the root folder | 1 to 80 characters. The page and every prompt show it |
| `tokenHeader` | string | `X-Foreman-Token` | Matches `^X-[A-Za-z0-9-]+$`. The header that carries the token on every POST (§6.17) |
| `ids.run`, `ids.job` | string | `r-`, `j-` | 1 to 6 characters, each a letter, a digit or a dash. They differ, and neither begins with the other (§6.1) |
| `cli` | string | `foreman` | Not empty. How the command line is started on this machine |
| `commands.worker` | string | `{cli} worker --as {worker}` | Has `{worker}` |
| `commands.next` | string | `{cli} tick next --as {worker}` | Has `{worker}` |
| `commands.done` | string | `{cli} tick done {job} --ok {file}` | Has `{job}` and `{file}` |
| `commands.fail` | string | `{cli} tick done {job} --fail "{reason}"` | Has `{job}` |
| `commands.delegate` | string | `{cli} task add {role} "{task}" --parent {job} --as {worker}` | Has `{role}`, `{task}`, `{job}` and `{worker}` |
| `server.port` | whole number | `8787` | 0 to 65535; 0 takes any free port |
| `paths.state` | relative path | `company/state` | Where the ledger and the server's files go |
| `paths.instructions` | relative path | `company/config/instructions.md` | The standing instructions |
| `paths.automation` | relative path | `company/config/automation.md` | The worker procedure |
| `limits.promptChars` | whole number | `16000` | 1000 to 200000. The most a prompt may hold (§6.6) |
| `limits.taskChars` | whole number | `6000` | 100 to 100000. The most a task's text may hold |
| `limits.reportBytes` | whole number | `1048576` | 1024 to 67108864. The most one written file may weigh |
| `limits.bodyBytes` | whole number | `65536` | 1024 to 16777216. The most one request body may weigh |
| `modules` | array of relative paths | `[]` | Company modules, in the order they are loaded |
| `routine.pipeline` | string or null | null | The pipeline the routine starts; null is the first of `pipeline.json` |

**The command strings.** No command string is written in kernel code. A prompt gets each one from this file, filled by `fillCommand`: `{cli}` is `cli`, `{worker}` the worker's name or `<your worker name>`, `{reason}` the reason or `the reason, in one line`, and `{job}`, `{file}`, `{role}` and `{task}` what they name. A template with another `{word}` is refused: `company/config/company.json: commands.done: {word} is not a placeholder: the placeholders are {list}`.

Example:

```json
{
  "name": "Research desk",
  "ids": { "run": "r-", "job": "j-" },
  "server": { "port": 8787 }
}
```

`cli` is left out in the sample, as it is in most companies: its default, `foreman`, is what a company has after `npm install -g .` (§7.15). A company whose workers cannot call `foreman` by its name gives `cli` as they start it there; a relative path of that value is from the folder the worker's session is in, so an absolute one is the safer.

#### 6.5.4 `roles.json`

One object with one field, `roles`: an array. A role has exactly these ten fields, and all ten are given:

| Field | Shape | Rule |
|---|---|---|
| `id` | string | `^[a-z][a-z0-9-]{0,39}$`; not twice in the file |
| `name` | string | 1 to 60 characters |
| `purpose` | string | 1 to 300 characters, one line |
| `charter` | relative path, or null | The role's markdown file. Null: the role has none and its prompt says so |
| `defaultTask` | array of strings | 0 to 80 lines, none empty; together at most `limits.taskChars` characters. Empty: every task of the role is given its text |
| `writes` | array of `{ path, shape }` | 1 to 20. The first is the report, and its `path` holds `<job>`, so two jobs never share a report. Each `path` is a relative path that may hold `<day>`, `<job>` and `<role>`; each `shape` says in words what the file holds |
| `commands` | array of strings | 0 to 30, none empty: what a task of the role runs, in order, before the report |
| `rules` | array of strings | 0 to 30: what must hold |
| `manages` | array of strings | 0 or more role ids of this file: the roles the operator grants to this one (§6.10). None is the role itself, none twice |
| `scheduleDefault` | a timer spec | §6.4.1. The spec the role's timer starts with, disabled |

**The placeholders** (the same rule in `roles.json` and in `pipeline.json`). A path of `writes` and of `reads` may hold `<day>`, `<job>`, `<role>` and `<run>`. They are filled when the job is made, by the builders of roles (§7.5), before the prompt is stored: `reportPath` fills `<day>`, `<job>` and `<role>`; the builders use it for every path of a task and of a tick, and `buildTickPrompt` fills `<run>` besides, with the id of the run it is given. `<day>` is the local day the job was queued (`YYYY-MM-DD`), `<job>` the job's id, `<role>` the role's id and `<run>` the run's id. `<run>` is refused in `roles.json`, where no run is: `company/config/roles.json: roles[{i}].writes[{j}].path: <run> stands for a run, and a task has none`. A line of text is never filled, and one of the four in a line is refused when the file is read, so that nobody waits for it: `{where}: <{word}> is filled in a path, never in a line of text: name the file in writes or in reads`. The lines of text are a `task` line, a line of `notReads`, a `rule`, a `command`, a `shape` and a title. A `{word}` of the five command strings (§6.5.3) is another thing: it is filled there and nowhere else.

**The standing instructions are never written by a job.** A path of `writes` that is `paths.instructions` is refused when the file is read: `company/config/roles.json: roles[{i}].writes[{j}].path: the standing instructions are the operator's: no job writes them`, and the same words for `company/config/pipeline.json: pipelines[{i}].stages[{j}].writes[{k}].path`. `enqueue` refuses it again once the placeholders are filled (§6.2.13).

Example:

```json
{
  "roles": [
    {
      "id": "researcher",
      "name": "Researcher",
      "purpose": "Reads the sources and writes the report.",
      "charter": "company/roles/researcher/charter.md",
      "defaultTask": ["Read what your previous report left open and write today's report."],
      "writes": [
        { "path": "company/reports/researcher/<day>-<job>.md", "shape": "A report: findings with their sources, open questions" }
      ],
      "commands": [],
      "rules": ["Never give a number without its source."],
      "manages": [],
      "scheduleDefault": { "kind": "daily", "time": "09:00" }
    }
  ]
}
```

#### 6.5.5 `pipeline.json`

One object with one field, `pipelines`: an array of at least one. A pipeline has `id` (`^[a-z][a-z0-9-]*$`, not twice), `title`, and `stages`: an array of at least one, in the order they run. A stage has `name` (`^[a-z][a-z0-9-]*$`, not twice in its pipeline), `title`, `kind`, and the fields of its kind. A field of another kind is refused.

| Kind | Fields |
|---|---|
| `job` | `role` (a role id), `authority` (`apply` or `propose`), `task` (lines), `reads` (paths), `notReads` (a line each, with its reason), `writes` (`{ path, shape }`), `commands` (strings), `rules` (strings). Three are needed: `role`, `task` with at least one line and `writes` with at least one path; a stage without one is refused with `{where}: {field} is needed` (§6.5.2). The others may be left out: `authority` is `propose` then, and `reads`, `notReads`, `commands` and `rules` are empty lists. The placeholders of a path are those of §6.5.4, `<run>` allowed here. The caps are those of §6.6 |
| `step` | `uses` (a registered step's id), `limitMinutes` (1 to 1440). Both are needed (§6.5.2) |
| `operator` | none |

Example:

```json
{
  "pipelines": [
    {
      "id": "brief",
      "title": "A research brief",
      "stages": [
        { "name": "draft", "title": "Write the draft", "kind": "job", "role": "researcher", "authority": "propose",
          "task": ["Write the draft of the brief."], "reads": ["company/reports/researcher"],
          "notReads": [], "writes": [{ "path": "company/runs/<run>/draft.md", "shape": "The draft" }],
          "commands": [], "rules": [] },
        { "name": "review", "title": "Judge the draft", "kind": "job", "role": "reviewer", "authority": "propose",
          "task": ["Judge the draft."], "reads": ["company/runs/<run>/draft.md"],
          "notReads": [], "writes": [{ "path": "company/runs/<run>/verdict.json", "shape": "The verdict" }],
          "commands": [], "rules": [] },
        { "name": "release", "title": "Approve the brief", "kind": "operator" }
      ]
    }
  ]
}
```

#### 6.5.6 `transports.json`

One object with one field, `transports`: an object from an id (`^[a-z][a-z0-9-]*$`) to a definition. `bridge` is not written here: it is built in.

| Field | Shape | Default | Rule |
|---|---|---|---|
| `title` | string | the id | What the page calls it |
| `command` | array of strings | (needed) | The first is the program, the rest its arguments. Placeholders: `{node}` (the running node executable), `{root}`, `{promptFile}` (§6.12), `{prompt}`, `{job}` |
| `concurrency` | whole number | `1` | 1 to 8: how many jobs it runs at once |
| `cwd` | relative path | the root | Where the program is started |
| `env` | object of strings | `{}` | Added to the environment of the child. Never a secret: the file is committed |

A `.cmd` or `.bat` program needs a shell and is refused: `company/config/transports.json: transports.{id}.command: a .cmd or .bat program needs a shell, which Foreman never uses: start it with "{node}" and the script it runs`.

#### 6.5.7 `instructions.md`

The standing instructions. The file belongs to the operator alone: no task, no charter and no prompt may tell a role to write it, and the code keeps it so: no job names the file among those it writes (§6.5.4, §6.2.13). When it exists, every prompt of a role names it and says that it stands over the task where the two differ (§6.6).

### 6.6 The prompt

#### 6.6.1 What a prompt is

A prompt is text. It is built once, when the job is queued, and stored whole in `jobs.prompt`; it is never changed. It is self-contained: a worker needs nothing else to do the work and to report. It names paths and commands; it never carries the content of a file, a number from the ledger or a status. The builder is roles' (§7.5): `buildTaskPrompt` for a task and `buildTickPrompt` for a tick.

#### 6.6.2 The sections, in their order

| # | Section | Always | What it holds |
|---|---|---|---|
| 1 | `# Task {job}: {title}` or `# Tick {job}: {title}` | Yes | The kind word, the job's id, the title (a tick's title is its stage's) |
| 2 | The opening line | Yes | `One bounded piece of work for {company name}. Do only this, change nothing else, then report.` |
| 3 | The where lines | Yes | One line each, in this order; a line that has nothing is left out (below) |
| 4 | `## The task` | Yes | The task's lines |
| 5 | `## What to read` | Yes | Paths, or one sentence |
| 6 | `## What not to read` | Only when there is one | A line each, with its reason |
| 7 | `## The exact files to write. No others.` | Yes | `- {path}: {shape}` for each |
| 8 | `## Rules` | Yes | `- {rule}` for each |
| 9 | `## The exact commands to run, in order` | Yes | A numbered list; the report command is the last |
| 10 | `## How to report` | Yes | From two to three lines (§6.6.6) |

Sections are separated by one empty line. The last line ends with a line break.

#### 6.6.3 The where lines, in their order

1. `- Repository root. Run every command from there: {root}` (forward slashes).
2. `- Your charter. Read it first; it holds the rules of your role: {charter}`, or `- You have no charter: the task below is all that is asked of you.`
3. `- Your role: {role id}`.
4. A task, when the role has a previous report (§6.6.5): `- Your previous report, what you said last time: {path}. Read it first: this task may continue it.`
5. When the standing instructions exist: `- Your standing instructions, which stand over the task where the two differ: {paths.instructions}`.
6. A task, when the role has a charter: `- Your charter may name a report. This job has a report of its own: the first file below, with the job's id in its name.`
7. A task, when the role manages other roles: `- The operator granted these roles to you: {list}. For them: {commands.delegate}. For any other role this is refused: ask the operator.`
8. A delegated task: `- This task was delegated by {manager's role id} in job {parent id}.`
9. A tick: `- The run this job belongs to: {runId}; its stage: {stage}.`

#### 6.6.4 What a task's prompt and a tick's prompt hold

| Section | A task | A tick |
|---|---|---|
| The task | The lines given with it, or the role's `defaultTask` | The stage's `task` |
| What to read | With a charter: `- Your charter says what to read. Read all of it, in its order, before you write.` Without: `- Whatever the task names.` | The stage's `reads`, one line each |
| What not to read | Nothing | The stage's `notReads` |
| The files to write | The role's `writes`, the placeholders filled | The stage's `writes`, the placeholders filled |
| The rules | The role's `rules`, then the authority rule | The role's `rules`, the stage's `rules`, then the authority rule |
| The commands | The role's `commands`, then the report command | The stage's `commands`, then the report command |

The placeholders of a tick's paths, its `writes` and its `reads`, are filled as §6.5.4 says, `<run>` with the run's id. The lines of a tick are text, and are never filled.

#### 6.6.5 The authority rule, and memory

**The word `apply`.** A task's text either has the word `apply` (as a whole word, in any case) or it has not. The kernel looks, and the last rule of the prompt says which:

- Without: `Authority: this job does not say "apply". Change nothing but the files to write above; nothing leaves this machine. Whatever else you would change, propose in the report.`
- With: `Authority: this job says "apply". Make exactly the changes it names, and no others; nothing leaves this machine that the task does not name.`

A tick's authority is its stage's `authority` field, which says the same.

**Memory.** A role starts with no memory. Its previous report is the report of its newest `done` task whose file is still there; it is named in the next prompt (where line 4). There is none, the line is left out. A failed task is not memory, and a tick's output is not memory.

#### 6.6.6 `## How to report`

1. `{commands.done} checks every file above before the job is accepted. If it exits with an error, fix what the error names and run it again.`
2. A task, and a tick whose report ends in `.md`: `Every line of the report that begins with "Needs the operator:" becomes a to-do for the operator, with the rest of the line as its title. Write one such line for each thing only the operator can do.`
3. `If the work cannot be finished: {commands.fail}.`

#### 6.6.7 The caps

The caps keep a prompt small. A part over its cap is refused before anything is queued, and the message carries its numbers.

| Part | The most | Message |
|---|---|---|
| The text given with a task | `limits.taskChars` characters and 80 lines | `the task text is {n} characters in {m} lines; the most is {a} characters in {b} lines: split it into tasks` |
| A stage's `task` | The same, from `pipeline.json` | `company/config/pipeline.json: pipelines[{i}].stages[{j}].task: the same words` |
| `reads`, `notReads`, `writes`, `rules`, `commands` | 40, 20, 20, 30, 30 | A stage's: `company/config/pipeline.json: pipelines[{i}].stages[{j}].{field}: {n} lines; the most is {m}`, when `pipeline.json` is read. A role's: `company/config/roles.json: roles[{i}].{field}: {n} lines; the most is {m}`, when `roles.json` is read |
| The whole prompt | `limits.promptChars` characters | `the prompt is {n} characters; the most is {m}: give a shorter task ({a} characters) or fewer lines to read` |

The charter is a path in the prompt, never its content: its size is the operator's choice.

### 6.7 The report protocol

The report of a job is the first path of its `writes`. When the accepted job is a task, or a tick whose report ends in `.md`, the report protocol runs inside the transaction that accepts it (§6.2.8, step 6). It is roles' accept step, `reportProtocol(handlers, queue)`, given to the queue by the composition root: first the lines that ask for the operator, then the section handlers (§6.9).

**A line that asks for the operator.** A line asks when, after an optional list marker (`-`, `*`, `+`, `1.` or `1)`), an optional bold mark (`**` or `__`) and spaces, it says `Needs the operator:` in any case. The title is the text after the colon, without bold marks, trimmed. An empty title opens nothing.

**What it makes.** One to-do for each title, through `openTodo`: kind `todo`, status `open`, origin `report`, `parentId` the job, `task` the whole line as its one line, `note` = `asked for by the {role} job {id}: {job title}`. The title is cut to 200 characters. The same title twice in one report opens one to-do. The ids of the to-dos go into `result.todos` and into the event `job.done`.

**Then the section handlers** (§6.9) run, in the same transaction.

A report is read once: a report that was refused and sent again is read as a whole, after it is accepted.

### 6.8 The validator registry

A validator is code that checks what a job wrote. Validators are registered per role: `ValidatorRegistry.set(roleId, validate)`. The registry belongs to jobs (§7.3); a company module registers through a `Module` (§6.15).

```ts
// excerpt: src/jobs/types.ts
export type Validator = (input: ValidateInput) => string[] | Promise<string[]>;
export interface ValidateInput {
  ctx: Ctx;
  job: Job;
  /** Every file the job was to write, the report first. All exist and are not empty. */
  files: WrittenText[];
}
export interface WrittenText {
  path: string;
  text: string;
}
```

- It returns what is wrong, one line each, naming the file and what to fix: `{path}: {what}`. An empty list accepts.
- It may be asynchronous; it runs before the accepting transaction, so it changes nothing.
- It reads files through `ctx.root` and `node:fs`; it may run no child process.
- A role without a registered validator gets the built-in check alone (§6.2.8, step 3). Health says so (§6.20, `role.no-validator`).

### 6.9 Report-section handlers

A module may act on one section of a report. It registers a handler for a heading (`ReportHandlerRegistry`, roles', §7.5).

```ts
// excerpt: src/roles/types.ts
export interface ReportSectionHandler {
  /** The text of an ATX heading, in any case. */
  heading: string;
  /** Synchronous, inside the transaction that accepts the report. Throws Refusal to refuse the report. */
  handle(section: ReportSection, tools: ReportTools): void;
}

export interface ReportSection {
  job: Job;
  heading: string;
  /** After the heading, up to the next heading of any level, without empty lines at both ends. */
  lines: string[];
  text: string;
}

export interface ReportTools {
  ctx: Ctx;
  openTodo(input: TodoInput): Job;
  /** A task of a role, queued now, of origin "report": never a delegation (§6.9). */
  createTask(input: FollowUpInput): Job;
  /** `Queue.park` on a task. Throws its refusals (§6.2.10). */
  park(id: string): Job;
}

/** What a report handler may queue: the origin, the parent and the worker are not its to give. */
export type FollowUpInput = Omit<TaskInput, "origin" | "parent" | "as">;
```

A handler is module code: it has no import of Foreman at runtime (§4, D28), so every means it has is given to it.

- A section starts at an ATX heading (`#` to `######`) whose text equals the registered heading, in any case. Two handlers with one heading are refused.
- The handler is synchronous and runs inside the accepting transaction, after the to-dos of the lines (§6.7). The handlers of the sections a report has run in the order the sections stand in it.
- **What it may change**, and nothing else: a to-do is opened (`tools.openTodo`), a task is queued (`tools.createTask`: a role and the text of its task, or a title, as `task add` makes one, but of origin `report`), a task is parked (`tools.park`). The three are the queue's own functions in the same transaction, and their refusals are the queue's: a handler that lets one through refuses the report with it.
- **What it may read**: any table, through `query` and `queryOne` of its `ModuleApi` (§6.15) with `tools.ctx.ledger`; and the files under `tools.ctx.root`.
- **What it may not**: write a row by hand (§6.15), change a file (a file cannot be undone when the report is refused), start a child, or wait: it returns before the transaction ends.
- It refuses the report by throwing a `Refusal` whose message says what to fix. Nothing is then accepted (§6.2.8, step 7): the job stays `leased`, and what this handler and the handlers before it queued are undone with the transaction. The error gets to the worker as it is, with `section "{heading}": ` put before its message: the line of `tick done` is `{ ok: false, command: "tick done", error: "section \"{heading}\": {message}" }`, and the exit code is 1.
- A refusal of a tool that the handler lets through gets the same treatment: the report is refused with the tool's error as it is, its class and its status, with the same words before its message, and the job stays `leased`.
- A report without the section calls nothing.

### 6.10 Delegation

**The grant.** `manages` in `roles.json` is the operator's grant: a role whose `manages` lists other roles is a manager, and may queue tasks for them. The grant lives in that file and nowhere else. The roles card shows what each role manages and by whom it is managed.

**The parent.** A task queued by a manager has `parentId`: the manager's task the worker was doing. The prompt of the delegated task says so (§6.6.3, line 8). A to-do opened by a report has the reporting job as its parent.

**How a worker delegates.** It runs `{commands.delegate}` while it holds the manager's task. `createTask` checks, in one transaction:

1. `parent` names a job, and it is a task: else `no job {parent}` (404), or `{parent} is a {kind}, not a task: a task is delegated from a task` (409).
2. `as` names the worker that holds it: the parent is `leased`, `leasedBy` is that name, its lease has not run out, and `cancelRequested` is 0. Else `{parent} is {status}: a task is delegated from a task you hold` (409), or `{parent} is leased by {worker}, not by {as}` (409).
3. The parent's role manages the role asked for. Else `{parent} is {manager}'s, and the {manager} role does not manage {role}: it manages {list or "no role"}. Ask the operator` (403).

Without `parent` the caller is the operator, and nothing is checked. With `parent` and without `as`: `{parent} needs --as: the worker that holds it` (400).

**What follows.** A parent that becomes `cancelled` takes its children with it (§6.2.9). Version 0 has no "wait for the children": the manager reads their reports in its next task.

**The limit.** The check is a guardrail, not a wall: every command runs as the same user, and a worker that leaves out `--parent` is indistinguishable from the operator. Authority is scoped by the prompt (§6.6.5) and made visible by the board, which shows a delegated task's parent.

### 6.11 The usage row

Every attempt of a job is one row of `job_attempts`. The queue writes it in the same transaction as the lease and as the end of the attempt (§6.2.5, §6.2.6). The usage area reads it and sums it (§7.9).

| Column | Holds |
|---|---|
| `jobId`, `attempt` | Which attempt: 1, 2, 3. A job that was retried (§6.2.10) counts its attempts again from 0, and its rows go on from the last number it took (4, 5, 6), for the table keeps one row a number |
| `worker` | The name the worker leased under |
| `startedAt`, `endedAt`, `wallMs` | The lease's start, its end, and the difference in ms; the last two are null while the attempt runs |
| `outcome` | `running`, `done`, `failed` (the worker reported `--fail`, or its program failed), `lease-expired`, `cancelled` |
| `error` | The attempt's reason |

A **usage row** is one of these joined with its job, which gives `kind`, `role` and `promptChars`: the prompt's characters, the wall time of the attempt, and the outcome. A to-do has no rows.

### 6.12 The transports and their registry

**The interface.** It is declared in `src/transports/types.ts` (§7.7).

```ts
// excerpt: src/transports/types.ts
export interface TransportDefinition {
  /** ^[a-z][a-z0-9-]*$ */
  id: string;
  title: string;
  start(deps: TransportDeps): TransportHandle;
}

export interface TransportHandle {
  readonly id: string;
  state(): TransportState;
  /** Stops every child by its handle, ends its attempt, and resolves when none is left. */
  stop(): Promise<void>;
}

export interface TransportState {
  id: string;
  running: { jobId: string; attempt: number; pid: number | null; startedAt: string }[];
  lastExit: { jobId: string; code: number | null; at: string; tail: string } | null;
  lastError: string | null;
}
```

**The registry.** `TransportRegistry` (`createTransportRegistry`): `add(definition)`, `get(id)`, `ids()`. An id twice is refused. The composition root adds `bridge` first, then one headless transport for each entry of `transports.json`.

**The transport in force** is one setting, `transport.id` (§6.23): default `bridge`. The server starts that one and no other. It is one for the whole company in version 0.

**The transport watches the queue; nothing calls a transport.** A transport leases through `queue.leaseNext`, so the fairness rule holds for it, and the pipeline only puts ticks in the queue and waits for their status (§6.3.2). No area but the composition root knows a transport.

**`bridge`.** It starts nothing. Workers come to the queue through the command line (`tick next`, `worker`) or the page, and report the same way. Its state has no children.

**A headless transport** runs the worker program that `transports.json` names, one child per job, `concurrency` at a time:

1. At its start it ends what an earlier process left: every job `leased` under its own id with no child is failed with `the server stopped during the job` (J5 or J6). One serve process runs for a company (D30 in §8), so the lease can only be a leftover.
2. At every look, and when the queue changes in this process: it stops the child of a job whose `cancelRequested` is set; and while fewer than `concurrency` children run, it leases the next ready job as a worker named by its id.
3. For a job it writes the whole prompt to `{paths.prompts}/{jobId}-{attempt}.txt` and starts `{command}` with the placeholders filled: `{node}`, `{root}`, `{promptFile}`, `{prompt}`, `{job}`. The child runs in `cwd`, with the `env` of the transport added to the environment the transport was given (`process.env` unless the composition root gives one). The transport calls the spawner with `windowsHide: true` and `shell: false` in the options, whatever the spawner is, so a fake sees them (§7.7, `SpawnOptions`). It keeps the last 20 lines the child wrote.
4. It waits for the child to exit, for the moment 10 s before the lease ends, or for `stop()`.
5. Then one of:
   - The job already left `leased`: the child reported for itself, as its prompt said. Nothing more.
   - The child exited with code 0 and the job is still `leased` under this transport: the transport reports for it with `queue.complete(id, the report)`. A refusal becomes `queue.fail(id, the refusal's message)`.
   - The child exited with another code: `queue.fail(id, "the worker program "{title}" exited with code {code}: {the last lines}")`.
   - The lease was near its end, or `stop()` came: the child is stopped by its handle, and the attempt is failed with `the worker program "{title}" ran past its lease and was stopped`, or with `the server stopped during the job`.
6. `stop()` stops every child by its handle, waits for the exits, ends every attempt, and resolves.

The prompt goes through a file, never through the command line: a prompt is long, and a command line is visible to every process.

### 6.13 The worker loop and its stop conditions

The worker loop is the logic behind `worker` (§7.7, `createWorkerSteps`). It hands a session one job at a time and tells it when to stop.

`worker --as {name} [--role {id}] [--max-jobs {n}] [--max-minutes {n}]` prints one line, and it is one of:

- `{ "ok": true, "stop": false, "job": {a JobHandout: the job whole, with its prompt, without its result} }`: a job to do.
- `{ "ok": true, "stop": true, "reason": "{reason}" }`: stop.

One call is one transaction, in this order:

1. The visit is noted: `workers.lastVisitAt = now` (`visit`, §7.7). `tick next`, `POST /api/jobs/next` and the **Take** of the page (`POST /api/jobs/{id}/lease`) note it too, so that every road by which a job is taken counts as a visit for health (§6.20).
2. The name was told to stop (`stopRequested = 1`): the flag is cleared, the sitting is closed, and the answer is `stopped-by-operator`.
3. The name holds a job (a job `leased` with `leasedBy = name`, its lease not over, `cancelRequested = 0`): the answer is that job again, with no new lease and no new attempt. A session that was restarted can finish and report it.
4. No sitting is open: one opens (`sittingStartedAt = now`, `jobsTaken = 0`) with its budgets: the two flags when they are given, else `worker.maxJobs` and `worker.maxMinutes` (§6.23).
5. The sitting's budget is spent (`jobsTaken` is `maxJobs` or more, or the sitting has lasted `maxMinutes` or more): the sitting is closed, and the answer is `sitting-limit`.
6. `leaseNext({ worker: name, role })`. A job: `jobsTaken` grows by one, and the answer is the job. None: the sitting is closed, and the answer is `queue-empty`.

| `reason` | When | What the session does |
|---|---|---|
| `stopped-by-operator` | `worker stop` named this worker, or every worker | Stop and say so. The flag is spent |
| `sitting-limit` | The sitting took its `maxJobs` jobs, or lasted its `maxMinutes` | Stop. The next call opens a new sitting |
| `queue-empty` | Nothing is ready for this worker | Stop |

The budgets bound a sitting: one session never works through a long queue in one context. A sitting ends with every stop, so a session that stops and comes back starts a fresh one.

`--as` is needed: `worker needs --as <your worker name>: every job is leased to a name` (400).

`worker stop [--as {name}]` sets `stopRequested = 1` for the named worker or for every worker the ledger knows, and prints `{ "ok": true, "stopped": ["{name}", …] }`. It does not stop a job a worker holds: the operator cancels that job (§6.2.9).

`tick next --as {name}` is the same lease without the sitting: one call, one job or `{ "ok": true, "none": true }`. It notes the visit first, as a step of the loop does.

### 6.14 The automation prompt

The automation prompt is the procedure a worker session is started with. It lives in the repository, in the company folder: `{paths.automation}`. An automation that starts a session gets it from there with one command, so the procedure is versioned and never typed into a scheduler.

`automation print [--as {name}]` prints `{ "ok": true, "prompt": "{the text}" }`.

The file is markdown with five placeholders: `{{worker}}` (the `--as` name, else `<your worker name>`), `{{company}}`, `{{root}}`, `{{workerCommand}}` (`commands.worker`, filled) and `{{cli}}`. Another `{{word}}` is refused: `company/config/automation.md: {{word}} is not a placeholder: the placeholders are {{worker}}, {{company}}, {{root}}, {{workerCommand}}, {{cli}}`.

When the file is not there, the text is this, as it is:

```text
# Worker procedure for {{company}}

You are one worker of {{company}}. Follow these steps exactly, and no others.

1. Run: {{workerCommand}}
2. It prints one JSON line.
   - If it says "stop": true, stop here and say the reason. Do not look for more work.
   - Otherwise it holds a job: its id and its whole prompt.
3. Do only what the job's prompt says. Change nothing else.
4. Report exactly as the prompt's "How to report" section says.
5. If the report command prints an error, fix what it names and report again. Never leave a job without a report.
6. Go back to step 1.

Rules:
- One job at a time: finish and report a job before you ask for the next.
- Never take a job other than from step 1.
- If the work cannot be finished, report with the fail command and say why. Never invent a report.
```

### 6.15 The module registry

A module is a bundle of registrations. The kernel's own cards come in as modules too, so the page has one way to grow. The registry belongs to modules (§7.12); every registration goes into a registry the area that runs it owns.

```ts
// excerpt: src/modules/types.ts
export interface Module {
  /** ^[a-z][a-z0-9-]*$: unique, and not "kernel". */
  id: string;
  title: string;
  cards?: Card[];
  routes?: Route[];
  slices?: StateSlice[];
  healthChecks?: HealthCheck[];
  settings?: SettingsSection[];
  timers?: TimerDefinition[];
  steps?: StageDefinition[];
  validators?: { role: string; validate: Validator }[];
  reportHandlers?: ReportSectionHandler[];
  transports?: TransportDefinition[];
  hooks?: PipelineHooks;
}
```

**What the registry does with a module.** `register(module)` checks its shape and id, refuses an id twice, and gives each list to its registry: cards, routes, slices and health checks stay in the registry; settings sections, timers, steps, validators, report handlers, transports and hooks go to the registries of foundation, timers, pipeline, jobs, roles, transports and pipeline; the hooks are given with the module's id as their owner (§7.6). A module that is refused changes nothing.

**A company module** is a file of the company folder named in `company.json` (§6.5.3). Its default export is a function that returns one module or an array of them: `(foreman: ModuleApi) => Module | Module[]`. It receives what it may use, because it has no runtime import of Foreman (§4):

```ts
// excerpt: src/modules/types.ts
export interface ModuleApi {
  html: HtmlTag;
  raw(value: string): Html;
  pathUrl(path: string): Html;
  Refusal: typeof Refusal;
  ConfigError: typeof ConfigError;
  addEvent(ledger: Ledger, event: EventInput): number;
  /** Reads any table (§6.1). A module writes no row by hand: what it changes, it changes through what it is given. */
  query(ledger: Ledger, sql: string, params?: Param[]): Row[];
  queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined;
  now(ctx: Ctx): string;
  iso(ms: number): string;
  toRelative(root: string, file: string): string;
}
```

Its types come from `import type { … } from "@danikeyev/foreman"`. Of the ledger it reads any table, with `foreman.query` and `foreman.queryOne`; it writes no row by hand: its events go through `addEvent`, its to-dos, its tasks and its parks through the tools of a report handler (§6.9), and in version 0 no table is a module's. The composition root loads the files in the order of `company.modules` when the server starts (§7.13). One that cannot be loaded, or whose default export is not a function, stops the server with `company/modules/{file}: {the message}`.

**Cards.** A card is HTML rendered on the server. The page knows no product action: it shows what the cards render and carries out what their attributes ask (§7.2).

```ts
// excerpt: src/http/types.ts
export interface MainCard {
  slot: "main";
  /** ^[a-z][a-z0-9-]*$; unique. */
  id: string;
  title: string;
  /** Cards render in ascending order, then by id. */
  order: number;
  render(ctx: CardContext): Html;
}

export interface DrawerCard {
  slot: "drawer";
  /** What it draws: "job", "run", "event", "role" or "timer" for the kernel. Unique. */
  kind: string;
  /** The item, or undefined when there is none with that id. */
  load(ctx: Ctx, id: string): unknown | undefined;
  title(item: unknown): string;
  render(ctx: DrawerContext): Html;
}

export type Card = MainCard | DrawerCard;

export interface CardContext {
  ctx: Ctx;
  state: Readonly<StateDocument>;
  slices: Readonly<Record<string, unknown>>;
  /** Every settings section in force, the kernel's and the modules' (§6.23): what a card builds a form of the settings from. */
  settingsSections: readonly SettingsSection[];
}

export interface DrawerContext extends CardContext {
  item: unknown;
}
```

The rules of a card:

- Its HTML is built with `html` (every interpolation is escaped) and `raw` (trusted markup of the card itself). A URL in `href` or `src` comes only from `pathUrl`. Text a model wrote (a title, a report line, an error) is always an interpolation.
- It has no inline script, no inline style and no event attribute: the page's content security policy refuses them (§6.17).
- It takes action only through the page's attributes:

| Attribute | On | What the page does |
|---|---|---|
| `data-post="/api/…"` | a button, a link, a form | POSTs with the token; the body is `data-body`, or the form's fields; then loads the state again |
| `data-body='{"…"}'` | an element with `data-post` | The JSON object sent |
| `data-copy-path="job.prompt"` | an element with `data-post` | After an ok answer, copies the value at that path |
| `data-copy-text="{text}"` | any element | A click copies the text of the attribute. No POST is sent and no lease is taken: it is for a text the card already holds, a prompt that a chat is to be given |
| `data-drawer="/api/drawer/job/j-5"` | any element | GETs it; the answer's `title` and `html` fill the drawer |
| `data-close` | an element in the drawer | Closes the drawer |
| `data-confirm="text"` | an element with `data-post` | Asks first; no, nothing is sent |
| `data-toast="Done"` | an element with `data-post` | Shows the text after an ok answer |

A form's fields are sent by name: text as a string, `type="number"` as a number, a checkbox as a boolean, a `select` with `multiple` as an array of strings; an empty text is left out. A field of a list (`integer[]`, `string[]`) is one text whose items are separated by commas: the page sends the text as it is, and `changeSettings` splits it (§6.23).

- A card fetches nothing: it reads the state document, the slices, the settings sections of its context, and through `ctx` the ledger.
- The drawer is asked with `GET /api/drawer/{kind}/{id}`.

**Routes.** A module may add a route (§6.16): an exact path under `/api/` that no kernel route uses, with a `GET` or a `POST`. The server checks the token for a module's `POST` as for any other. A route reads as any module code reads (above); a `POST` may write an event and the files of its own module under `company/`, and nothing else in version 0.

**Slices.** A slice adds one key to the state document: `{ id, read(ctx) }`. Its id matches `^[a-z][a-z0-9-]*$`, is unique, and is not one of the kernel's keys (§6.19).

**Health checks.** `{ code, severity, run(ctx) }`: `run` returns findings, each with a message and a fix. The code is unique among the checks and is never one of the kernel's (§6.20).

**Settings sections.** A module may add a section (§6.23). Its `id` is unique and is never one of the kernel's.

**The kernel's modules.** The modules area writes the kernel's own cards as modules, in `KERNEL_MODULES`: `health`, `board`, `runs`, `queue`, `roles`, `timers`, `usage`, `events`, `settings` (§7.12), in the order of the page.

### 6.16 The HTTP route table

Every answer is JSON, `{ "ok": true, … }`, with status 200 for every success, except the page, the static files and the media. Every error is `{ "ok": false, "error": "{message}" }` with the status of the refusal (§6.17). `{…}` in the response column is spread beside `ok`.

**The page and the files.**

| Method | Path | Response | Token |
|---|---|---|---|
| GET | `/` | The page, with the token in `<meta name="foreman-token">` and the name of its header in `<meta name="foreman-token-header">` | No |
| GET | `/{name}.js`, `/{name}.css` | One static file of the page, or 404 | No |
| GET | `/media/{relative path}` | A file under `company/reports`, with one range (`bytes=a-b`) answered 206 | No |

**Reading.** No GET changes anything.

| Method | Path | Response | Token |
|---|---|---|---|
| GET | `/api/state` | `{…state document}` (§6.19) | No |
| GET | `/api/health` | `{…health}` (§6.20), with `app: { pid, startedAt, uptimeSeconds, root, version }` | No |
| GET | `/api/stream` | The live stream (§6.17) | No |
| GET | `/api/events?before={id}&limit={n}` | `{ events }`: the `n` (1 to 500, 200) events older than `before`, newest first; without `before`, the newest | No |
| GET | `/api/events/{id}` | `{ event }` | No |
| GET | `/api/jobs?status={s}&kind={k}&role={r}&run={runId}&parent={jobId}&limit={n}` | `{ jobs }`: `JobView`s (§6.19), the open ones first in the order of the board (§6.19), then the ended, newest first; at most 200 | No |
| GET | `/api/jobs/{id}` | `{ job }`: the job whole, with its prompt and its result | No |
| GET | `/api/runs?limit={n}` | `{ runs }`: `RunView`s, newest first; at most 200 | No |
| GET | `/api/runs/{id}` | `{ run }`: a `RunView` with its stages | No |
| GET | `/api/runs/{id}/stages/{stage}/log` | `{ log }`: every line of the stage's tail | No |
| GET | `/api/roles` | `{ roles }`: `RoleView`s (§6.19) | No |
| GET | `/api/roles/{id}` | `{ role }`: the `RoleView` | No |
| GET | `/api/timers` | `{ timers }`: the `TimerRow`s | No |
| GET | `/api/timers/{id}` | `{ timer }` | No |
| GET | `/api/settings` | `{ settings, sections }`: the settings in force, and the sections with their fields | No |
| GET | `/api/usage?days={n}&role={r}&worker={w}&job={jobId}` | `{ usage }`: a `UsageSummary` (§7.9) of the last `n` days (default 7), of one job alone when `job` is given | No |
| GET | `/api/drawer/{kind}/{id}` | `{ kind, id, title, html }`; or 404, `no {kind} {id}`, when the card's `load` gives undefined; or 404, `no drawer of the kind "{kind}"`, when no card has a drawer card of that kind | No |
| GET, POST | `/api/{module route}` | What the module's route returns | POST: yes |

**Changing.** Every POST needs the token. A body is a JSON object; an empty body is `{}`.

| Method | Path | Body | Response |
|---|---|---|---|
| POST | `/api/jobs/next` | `{ as: string, role?: string, kind?: "tick" or "task" }` | `{ job }`: a `JobHandout`; or `{ none: true }` |
| POST | `/api/jobs/{id}/lease` | `{ as: string }` | `{ job }`: a `JobHandout` |
| POST | `/api/jobs/{id}/done` | `{ ok: true, file: string }`, `{ ok: false, error: string }`, or, for a to-do, `{ note?: string }` | `{ job }` |
| POST | `/api/jobs/{id}/cancel` | `{}` | `{ job }` |
| POST | `/api/jobs/{id}/park` | `{}` | `{ job }` |
| POST | `/api/jobs/{id}/retry` | `{}` | `{ job }` |
| POST | `/api/tasks` | `{ role: string, task?: string, title?: string, parent?: string, as?: string }` | `{ job }` |
| POST | `/api/todos` | `{ title: string, note?: string }` | `{ job }` |
| POST | `/api/roles/{id}/run` | `{ task?: string, title?: string }` | `{ job }`: a task of the role, queued now |
| POST | `/api/timers/{id}` | `{ enabled?: boolean }`, or a spec: `{ kind, everyMinutes?, time?, weekday?, at? }`, or both | `{ timer }` |
| POST | `/api/timers/{id}/fire` | `{}` | `{ firing }`: a `TimerFiring` |
| POST | `/api/settings/{section}` | The fields of the section, as an object | `{ settings }` |
| POST | `/api/runs` | `{ pipeline?: string }` | `{ run }` |
| POST | `/api/runs/{id}/cancel` | `{}` | `{ run }` |
| POST | `/api/runs/{id}/continue` | `{}` | `{ run }` |
| POST | `/api/runs/{id}/reject` | `{ note?: string }` | `{ run }` |
| POST | `/api/runs/{id}/retry` | `{}` | `{ run }` |
| POST | `/api/stop` | `{}` | `{}`, then the server stops |

A to-do is ended with `POST /api/jobs/{id}/done` only when the job is a to-do (`{ note?: string }`, no `ok` and no `file`); a tick or a task needs `{ ok: true, file }` or `{ ok: false, error }`. A body without `ok` on a tick or a task is refused before anything is done: `{id} is {kind}, not a to-do: give ok and a file, or ok false and the error` (400). The two uses of one path keep the page simple: "Done" on a to-do and a worker's report look alike on the board.

`POST /api/jobs/next` is never a GET: a browser's plain fetch of an address must not take a job. Like `tick next`, it notes the visit of `as` before it leases, and so does `POST /api/jobs/{id}/lease` (§6.13).

`POST /api/settings/{section}` sends the fields it changes; the others stay. `POST /api/timers/{id}` with a `kind` replaces the spec, then `enabled` is applied (§6.4.6).

The command line and the page call the same functions: `POST /api/jobs/next` does what `tick next` does, `POST /api/jobs/{id}/done` what `tick done`, `POST /api/tasks` what `task add`, and so on, one function per row.

### 6.17 The security model

The server is for one person at one machine. It holds no secret. What it must keep from a stranger (another program, or a web page open in a browser) is one power: making a worker run a prompt, which runs commands. So:

1. **Loopback only.** The server binds `127.0.0.1` and nothing else.
2. **The host check.** `Host` must be exactly `127.0.0.1:{port}` or `localhost:{port}`. Anything else is 403, `the server answers only on its own address`. It stops a page of another site from being read under its own name.
3. **The token.** Every POST carries the token in the header `tokenHeader` (default `X-Foreman-Token`), compared in constant time. Missing or wrong: 403, `a POST needs the token in the {tokenHeader} header`. The token is 24 random bytes in hex, new at every start of the server. The page has it in its own HTML, which only a script of the same origin can read. No JSON answer carries it. The launcher reads it from `server.json` (§6.21).
4. **A GET never changes anything.** Taking a job is a POST.
5. **Two methods.** GET and POST. Any other is 405, `only GET and POST are answered`.
6. **The body.** At most `limits.bodyBytes` bytes: 413, `the body is too large`. A JSON object, or empty: 400, `the body is not valid JSON`, or `the body must be a JSON object`.
7. **The headers of every answer.** `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`. The page, its static files and the media also carry `Content-Security-Policy: default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`: no inline script, no inline style, no script and no connection from another origin.
8. **No CORS header.** A page of another origin cannot read an answer.
9. **The media.** `/media/` serves `company/reports` and nothing else. A path that leaves it is 403, `"{path}" is outside the reports folder`. Only these extensions are served: `.md`, `.txt`, `.json`, `.png`, `.jpg`, `.jpeg`, `.gif`, `.webp`, `.mp4`, `.webm`, `.wav`, `.mp3`. Any other is 404, `not a media file`. A `.md` is `text/plain; charset=utf-8`: it is shown, never run.
10. **The live stream** is a GET. It says that something changed and nothing more.

**What the token does not do.** Every command of the command line writes the ledger directly, as the same user, without the token. The token guards the HTTP door only. On the machine, authority is the user's.

**The live stream** (`GET /api/stream`): `text/event-stream`. At once `event: hello` with `data: {"now":"{iso}"}`. Then `event: change` with the same `data` whenever something changed in this process (the composition root connects a listener of the queue, of the engine and of the timers to `changed()` of the handle: §7.13) or in another process (the ledger is looked at every `lookMs`, 500 ms, with `PRAGMA data_version`, which moves when another connection commits). At most one `change` per look. Every 15 s a comment line `: ping`. `close()` ends every stream.

### 6.18 The command line

Every command prints **exactly one line** on stdout: a JSON object, ending with a line break, always with `ok`. Diagnostics go to stderr. Exit code 0.

**The error line.** Anything that goes wrong prints `{"ok":false,"command":"{command}","error":"{message}"}` and exits 1. A command nobody knows: `unknown command "{word}": the commands are {list}`. An argument that is missing: `{argument} is needed: {usage}`. A folder that is not a company: `there is no company here: {root} has no company/config/company.json. Run "{cli} init" first`, with `{cli}` the default `foreman`, since there is no file to say else.

**The global option.** `--root {dir}` says where the company is; `FOREMAN_ROOT` says it for a session; without either, the working folder. Only `init` works in a folder without `company/config/company.json`: `openCtx` makes a company of the defaults there (§7.1), but the command line does not, and says the message of the error line.

**The worker's commands** (what a prompt and the automation prompt show):

| Command | Arguments | The line |
|---|---|---|
| `tick next` | `--as {name}`, `--role {id}`, `--kind {tick or task}` | `{ ok: true, job }`: a `JobHandout`; or `{ ok: true, none: true }` |
| `tick done {id}` | `--ok {file}` | `{ ok: true, job }` |
| `tick done {id}` | `--fail "{reason}"` | `{ ok: true, job }` |
| `worker` | `--as {name}`, `--role {id}`, `--max-jobs {n}`, `--max-minutes {n}` | §6.13 |
| `worker stop` | `--as {name}` | `{ ok: true, stopped: [names] }` |
| `automation print` | `--as {name}` | `{ ok: true, prompt }` |

**The operator's commands.**

| Command | Arguments | The line |
|---|---|---|
| `help` | none | `{ ok: true, commands: [{ name, usage, about }] }` |
| `version` | none | `{ ok: true, name: "foreman", version }` |
| `init` | none | `{ ok: true, created: [paths], kept: [paths] }`: what it wrote and what was there |
| `status` | none | `{ ok: true, running, address, app, counts: { queued, parked, leased, open, runs: { queued, running, waiting } }, health: { status, problems, warnings } }`: `app` is `{ pid, startedAt, uptimeSeconds, root, version }` or null |
| `doctor` | none | `{ ok: true, status, findings: [{ code, severity, message, fix }] }`. With a problem: `{ ok: false, status, findings }` and the exit code 1. It is the one line that says `ok: false` without being the error line: it has no `command` and no `error`, because nothing went wrong with the command |
| `serve` | `--port {n}` | `{ ok: true, address, port, pid }` when it listens. Then the command stays, and its log goes to stderr, until the server stopped; then it exits 0 (§7.11) |
| `start` | `--quiet` | §6.21 |
| `stop` | none | §6.21 |
| `job list` | `--status {s}`, `--kind {k}`, `--role {r}`, `--limit {n}` | `{ ok: true, jobs }`: `JobView`s |
| `job show {id}` | none | `{ ok: true, job }`: the job whole |
| `job cancel {id}` | none | `{ ok: true, job }` |
| `job park {id}` | none | `{ ok: true, job }` |
| `job retry {id}` | none | `{ ok: true, job }` |
| `job done {id}` | `--note "{text}"` | `{ ok: true, job }`: a to-do made done |
| `task add {role} "{text}"` | `--title "{t}"`, `--parent {id}`, `--as {name}` | `{ ok: true, job }` |
| `todo add "{title}"` | `--note "{text}"` | `{ ok: true, job }` |
| `role list` | none | `{ ok: true, roles }`: `RoleView`s |
| `role show {id}` | none | `{ ok: true, role }` |
| `timer list` | none | `{ ok: true, timers }` |
| `timer show {id}` | none | `{ ok: true, timer }` |
| `timer set {id} '{spec}'` | the spec as JSON | `{ ok: true, timer }` |
| `timer on {id}` | none | `{ ok: true, timer }` |
| `timer off {id}` | none | `{ ok: true, timer }` |
| `timer fire {id}` | none | `{ ok: true, firing }` |
| `run start` | `--pipeline {id}` | `{ ok: true, run }`: `queued` when another run is running or the server is not running |
| `run list` | `--limit {n}` | `{ ok: true, runs }`: `RunView`s |
| `run show {id}` | none | `{ ok: true, run }`: a `RunView` with its stages |
| `run cancel {id}` | none | `{ ok: true, run }` |
| `run continue {id}` | none | `{ ok: true, run }` |
| `run reject {id}` | `--note "{text}"` | `{ ok: true, run }` |
| `run retry {id}` | none | `{ ok: true, run }` |
| `settings` | none | `{ ok: true, settings, sections }` |
| `settings set {section} '{json}'` | the fields as JSON | `{ ok: true, settings }` |
| `usage` | `--days {n}`, `--role {r}`, `--worker {w}`, `--job {id}` | `{ ok: true, usage }`: of one job alone when `--job` is given |
| `events` | `--before {id}`, `--limit {n}` | `{ ok: true, events }` |

In the line of `status`, `address` is the URL of the page (§6.21) or null, and `problems` and `warnings` of `health` are numbers: how many findings of that severity `doctor` would print.

**`init`** writes a company that works, into the working folder or `--root`: `company/config/company.json` (its `name` is the folder's), `company/config/roles.json` with one role, that role's charter, `company/config/pipeline.json` with one pipeline of one `job` stage, and `company/config/instructions.md` with a heading. It writes no file that is there: the file is kept and named in `kept`. The paths in both lists are relative to the root.

**Reading without the server.** Every command but `start`, `stop` and the `running` of `status` works on the ledger alone.

### 6.19 The state document

`GET /api/state` is what the page shows. It is built on every ask; nothing is cached.

```ts
// excerpt: src/http/types.ts, src/roles/types.ts, src/pipeline/types.ts, src/transports/types.ts
export interface StateDocument {
  now: string;
  app: { pid: number; startedAt: string; uptimeSeconds: number; root: string; version: string };
  company: { name: string };
  settings: Settings;
  health: Health;
  /** At most 200: the open ones first in the order of the board (§6.19); then the ended, newest first. */
  jobs: JobView[];
  /** At most 50, newest first, each with its stages. */
  runs: RunView[];
  roles: RoleView[];
  timers: TimerRow[];
  transport: TransportState;
  workers: WorkerView[];
  /** At most 200, newest first. */
  events: EventRow[];
  /** The main cards, in the order they render, with their HTML. */
  cards: { id: string; title: string; order: number; html: string }[];
  /** Then one key for every registered slice. */
  [slice: string]: unknown;
}

export interface RoleView {
  id: string;
  name: string;
  purpose: string;
  charter: string | null;
  defaultTask: string[];
  manages: string[];
  managedBy: string[];
  /** Null when the role has no timer (it is not registered yet). */
  schedule: TimerRow | null;
  /** The tasks of the role that are queued, leased or parked. */
  queued: number;
  /** The newest task of the role, whatever its status. */
  lastTask: JobView | null;
}

export interface RunView extends Run {
  stages: StageView[];
}

/** `ms` is the time of the last attempt: `endedAt` less `startedAt`, or now less `startedAt` while the stage runs. Null when the stage never started. */
export interface StageView extends Omit<Stage, "log"> {
  logLines: string[];
  ms: number | null;
}

export interface WorkerView {
  name: string;
  lastVisitAt: string | null;
  sitting: { startedAt: string; jobsTaken: number } | null;
  /** The ids of the jobs the name holds. */
  holding: string[];
}
```

The kernel's keys are `now`, `app`, `company`, `settings`, `health`, `jobs`, `runs`, `roles`, `timers`, `transport`, `workers`, `events` and `cards`: a slice may not take any of these names. `app` is what the server says of itself: its pid, when it started, for how many seconds it has run, the root and the version.

The board's order, for `jobs` and for `GET /api/jobs`: first the ready `queued` jobs, ticks and tasks together, by `createdAt` then `id`, a job a timer queued after the others of its kind, and, between a tick and a task of one moment, the tick; then `queued` jobs in a backoff, by `availableAt`; then `parked`; then `leased`, oldest first; then `open`, oldest first; then the ended, newest first by `doneAt`. The first group is the order of §6.2.4 before anything was ever leased (`lastKind` is null): what the board shows first is what the first leases take. The board never changes with a lease; a lease after the first follows the kind leased last (§6.2.4), so it can take the other kind first.

### 6.20 Health and doctor

Health is computed from the ledger and from what runs. It is one function, `assessHealth`, used by the page (`GET /api/health`, and `health` in the state document) and by `doctor`, which adds what only a probe of the port can tell. Health belongs to health (§7.8).

```ts
// excerpt: src/health/types.ts
export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  fix: string;
}

export interface Health {
  /** "problem" with a problem, else "warning" with a warning, else "ok". */
  status: "ok" | "warning" | "problem";
  /** The problems first, then the warnings, then the informations; in the order of the codes. */
  findings: Finding[];
  /** Null when no server runs here. */
  transport: TransportReport | null;
  queue: {
    ready: number;
    leased: number;
    parked: number;
    oldestReady: { id: string; title: string; waitedMinutes: number } | null;
  };
  workers: { known: number; lastVisitAt: string | null };
  runs: { queued: number; running: number; waiting: number };
  timers: { due: number; errored: number };
}

export interface HealthInput {
  /** `worker.idleMinutes` of the settings. */
  idleMinutes: number;
  /** The id of the transport in force (`transport.id` of the settings); null when there is none. */
  transportId: string | null;
  /** The ids of every transport that is registered, `bridge` first. */
  registeredTransports: string[];
  /** The state of the transport in force; null when no server runs here. */
  transport: TransportReport | null;
  /** The ids of the runs the server here follows: their owner is alive. */
  following: string[];
  /** The roles that have a validator of their own. */
  validated: string[];
  /** The config files to read (§6.20). */
  configs: ConfigReader[];
  /** How old a heartbeat makes the owner of a run gone (§6.3.5): the `staleMs` of the engine. */
  staleMs: number;
  /** Whether a pid is alive: `process.kill(pid, 0)` unless a test gives a fake. */
  alive?: (pid: number) => boolean;
}
```

**Every code.** At most one finding a code; when a code covers several things, it names the oldest. `{cli}` is the company's `cli`; `{workerCommand}` is `commands.worker` as a prompt shows it.

| Code | Severity | When | Message | Fix |
|---|---|---|---|---|
| `config.invalid` | problem | A config file cannot be read or fails its rules | The `ConfigError`'s message | `Fix the file the message names.` |
| `ledger.locked` | problem | Doctor only: the ledger cannot be opened | `the ledger cannot be opened: {message}` | `Close what holds it, or wait.` |
| `transport.unknown` | problem | `transportId` is not one of `registeredTransports` | `The transport "{id}" is not registered; the registered ones are {list or "none"}.` | `{cli} settings set transport '{"id":"bridge"}'` |
| `worker.absent` | problem | The oldest ready job has waited `idleMinutes` or more, and no worker visited since it became ready | `No worker has come for {m} min: {job} ({title}) has waited since {at}.` | `Start a worker: {workerCommand}` |
| `job.stuck` | problem | A job is `leased` and its lease ran out more than 60 s ago: nothing sweeps the queue | `{job} is with {worker} but its lease ran out at {at}: nothing sweeps the queue.` | `Start the server: {cli} start` |
| `run.ownerless` | problem | A run is `running`, its owner is gone (§6.3.5), and no server here follows it | `Run {run} is marked running but its owner is gone (pid {pid or "none"}, last heartbeat {at or "never"}).` | `Start the server and it resumes: {cli} start` |
| `server.foreign` | problem | Doctor only: another program, or Foreman of another company, answers on the port | `port {n} is taken by {what}: change server.port in company/config/company.json` | `Change server.port in company/config/company.json.` |
| `worker.overdue` | warning | The oldest ready job has waited half of `idleMinutes` or more | `The oldest ready job {job} has waited {m} min; the last worker visit was {ago or "never"}.` | `Start a worker: {workerCommand}` |
| `job.lease-lost` | warning | An attempt of a job ended `lease-expired` in the last 60 min | `{job} ({title}) lost its lease: {worker} took it and did not report in {n} min.` | `Read the job in the drawer: {worker} may have died.` |
| `job.failed` | warning | A task is `failed` | `{job} ({title}) failed after {n} attempts: {error}.` | `Read it in the drawer, then: {cli} job retry {job}` |
| `run.failed` | warning | The newest run is `failed` | `Run {run} failed at stage {stage}: {error}.` | `{cli} run retry {run}` |
| `timer.error` | warning | A timer has a `lastError` | `Timer {id} failed at {at}: {error}.` | `Fix the cause, then: {cli} timer fire {id}` |
| `transport.failed` | warning | The transport's last child exited with a code other than 0 | `The worker program "{id}" exited with code {code} at {at}: {tail}.` | `Run its command by hand from the root.` |
| `server.absent` | warning | Doctor only: nothing answers on the port | `The server is not running on {address}.` | `{cli} start` |
| `run.waiting` | info | A run is `waiting` | `Run {run} waits for you at stage {stage} since {at}.` | `{cli} run continue {run}, or {cli} run reject {run}` |
| `todo.open` | info | To-dos are open | `{n} to-do(s) wait for you; the oldest since {at}.` | `Open the page, or: {cli} job list --kind todo` |
| `role.no-validator` | info | A role has no validator of its own | `Role {role} has no validator of its own: only "the file exists and is not empty" is checked.` | `Register one in a company module.` |

Then the findings of the modules' health checks, in the order of their registration. `assessHealth` writes nothing: it ends no lease and opens no to-do.

`ledger.locked` is the one code `assessHealth` never makes: it has a ledger to work on. `doctor` makes it when `openCtx` throws a `ForemanError` whose code is `ledger.locked`: that finding alone, `{message}` being the error's message, and the exit code is 1. `ledger.unreadable` is no finding: it is the error line of the command.

**The sweep.** The server sweeps every 30 s (`createHealthSweep`, §7.8). A sweep first ends the leases that ran out (`queue.expire()`, §6.2.7), so a lease never runs out unnoticed while the server runs. Then comes the to-do for the worker that did not: when the oldest ready job has waited `worker.idleMinutes` or more and no worker visited since it became ready, it opens one to-do, once for that job: title `No worker has come for {job} ({title}) for {m} min`, note `Start a worker: {workerCommand}`, origin `health`, `parentId` the job, `onceKey` `nobody-came:{job}` (§6.2.11).

**Doctor** is `assessHealth` on the ledger (no server needed: `following` is empty) plus one probe of `http://127.0.0.1:{port}/api/health`, turned into a finding by `serverFinding`: nothing answers, `server.absent`; this company's server answers, nothing; anything else, `server.foreign`, with `{what}` one of `Foreman of another company ({other root})` or `another program`. The port is the one a launcher command asks (§6.21); when there is none, `doctor` probes nothing and makes neither `server.absent` nor `server.foreign`.

### 6.21 The launcher

The launcher is `start`, `stop`, and what `status` and `doctor` know about the server. It belongs to app (§7.13). These commands talk to the server over HTTP; every other command works on the ledger alone.

**The files** (all in `paths.state`):

| File | What it holds |
|---|---|
| `foreman.db`, `foreman.db-wal`, `foreman.db-shm` | The ledger |
| `foreman.log` | What `serve` wrote to stdout and stderr when the launcher started it. Each start adds `--- started {iso} by the launcher ---` |
| `server.json` | Written by `serve` once it is up (§7.13): `{ pid, port, token, startedAt, root, version }`. Removed at a graceful stop. The launcher alone reads it |
| `prompts/` | The prompt files of the headless transport |

**The port.** `server.port` of the company file, 8787 by default; `0` takes any free port, and then `server.json` and the line of `serve` say which. The port a launcher command asks (`start`, `stop`, `status`, and `doctor`, §6.20) is that of the file; when that is `0`, it is the `port` of `server.json`, which is there while a server runs; when there is no file either, there is nothing to ask: `start` goes on to step 2, `stop` says `running: false`, `status` says `running: false` with `address` null, and `doctor` probes nothing. It is `launcherProbe` that asks for `status` and for `doctor` (§7.13), and says which port it asked; `start` and `stop` ask themselves. So a company with `server.port` 0 never gets a second server from `start`, and a test gives its company that port, so that no test asks a port of the machine (§2.4).

**`address`** is the URL of the page, wherever a line has it (`serve`, `start`, `status`): `http://127.0.0.1:{port}`. `port` is its number. `log` is the path of `foreman.log` relative to the root.

**`start [--quiet]`.**

1. It asks `GET http://127.0.0.1:{port}/api/health`, with 1.5 s.
   - This company's server answers (`app.root` is this root): `{ ok: true, alreadyRunning: true, address, pid, opened }`.
   - Another company's server answers: `port {n} is held by Foreman of another company ({other root}): change server.port in company/config/company.json`.
   - Another program answers: `port {n} is taken by another program: change server.port in company/config/company.json`.
2. Nothing answers. It starts the server: `{node} {the command line's own entry} serve --root {root}`, detached, with `windowsHide: true`, stdin closed, stdout and stderr on `foreman.log`. It writes the start line to the log and lets the child go: the server outlives the command and the window that ran it.
3. Every 500 ms, for 20 s, it asks `/api/health` on the port of the rule above. With `server.port` 0 that is the `port` of `server.json`, as soon as the child has written it; until then there is nothing to ask. This company's server answers: `{ ok: true, address, pid, opened, log }`. None does in 20 s: `{ ok: false, command: "start", error: "the server did not answer on {address} in 20 s", log, tail }`, with the last 4 lines of the log in `tail`; when there was never a port to ask, the error says `the server did not answer in 20 s`. The child is not waited for in any other way: when it ends at once, because its port is taken by a program that answers nothing or because the ledger cannot be opened, nothing is left running (§7.13), and the line comes after the 20 s, with the server's error line in `tail`.

`opened` says whether the page was handed to the opener: it is false with `--quiet` and true without it. Without `--quiet` the page is opened in the default browser whenever this company's server answers, in step 1 because it ran already or in step 3 because it has just come up, and never when another answers or none does: on `win32` `rundll32 url.dll,FileProtocolHandler {address}`, on `darwin` `open {address}`, otherwise `xdg-open {address}`, started detached and hidden, waited for by nobody. An opener that cannot be started, or that ends with a code other than 0, is not an error of `start`: nothing is said of it, the line is the same, with `opened` true, and `address` is in the line for the operator to open by hand.

**`stop`.**

1. It asks `/api/health`. Nothing answers and there is no `server.json`: `{ ok: true, running: false }`. Nothing answers and there is a `server.json`: it is stale; the file is removed, and the line is `{ ok: true, running: false, removed: "a stale server.json" }`.
2. Another company's server answers: `port {n} is held by Foreman of another company ({other root}): nothing was stopped`.
3. This company's server answers. The runs that are active (`queued`, `running`, `waiting`) are read first, with the stage a `running` run is at. Then the graceful way: when `server.json` names the pid the server named, `POST /api/stop` with its token, and the server has 10 s to stop answering. It still answers, or there is no token: `process.kill(pid)`, and 5 s. Only a pid the server named over HTTP is stopped, never one read from a file alone.
4. `{ ok: true, stopped: pid, graceful, runs: [{ id, status, stage }] }`. A run that was going on is taken up where it stood at the next start.

**`POST /api/stop`** answers `{ ok: true }`, then stops the server as `stop()` does (§7.13): the server closes and the streams end, then the sweep, the timers, the transport and the engine stop, each waited for; `server.json` is removed, the event `app.stopped` is written, and then the ledger is closed. Then the process ends with the code 0 by itself: nothing is left on its event loop, and nothing calls `process.exit` (§7.11). `serve` stops the same way on `SIGINT` and on `SIGTERM` where the system has them.

**One server a company.** Two servers on one ledger would both run the timers and the transports. The port keeps it from happening: `start` never starts a second, and a second `serve` on the same port fails with `port {n} is taken`. It finds that before it starts anything, so it ends with the code 1 and nothing of it keeps running (§7.13).

**`status`** asks `/api/health` too. When the server answers, `running` is true and `app` is what it said. When nothing answers, `running` is false, `app` is null, and the counts come from the ledger.

### 6.22 The example company

The example is a company that works, under `examples/`, and the end-to-end tests run on it (§7.14). Its layout:

```text
examples/research-desk/
  README.md
  .gitignore                      company/state/, company/reports/, company/runs/
  company/
    config/
      company.json                the company; its one module
      roles.json                 two roles: researcher and reviewer
      pipeline.json              one pipeline, brief, of three stages
      transports.json            one headless transport, fake-cli, whose command is the fake worker
      instructions.md            a heading and one line
    roles/researcher/charter.md
    roles/reviewer/charter.md
    modules/desk.ts               the company module
  workers/
    fake-worker.ts                the fake worker
```

| Piece | What it is |
|---|---|
| `researcher` | A role whose report is `company/reports/researcher/<day>-<job>.md` |
| `reviewer` | A role that judges a draft and writes `company/runs/<run>/verdict.json` |
| `brief` | The pipeline: `draft` (a `job` stage, `researcher`), `review` (a `job` stage, `reviewer`), `release` (an `operator` stage) |
| `desk.ts` | The module: a validator for each role; a report handler that parks a task for every line under `## Follow-ups`; a slice and a card that list the reports |
| `fake-worker.ts` | The fake worker: a plain Node script, started with `{node}`. With `--entry {file} --root {dir} --as {name}` it takes a job from the queue itself, one turn of the worker procedure of §6.14: it asks the command line for a job (`worker --as {name}`), writes every file the prompt names, and reports (`tick done {job} --ok {report}`). With `--prompt-file {path}` it is the program of the headless transport: it writes every file the prompt names and exits 0. Each file gets a fixed content that has what the role's validator asks (`## Findings` in a report, a JSON verdict). It calls no model and needs no network |

The example's module imports only types from the package (§6.15). `README.md` of the example documents every file, and in every config file every field: what it holds and why it has the value it has. The documentation stands beside the files and not in them: JSON has no comments, and the loaders refuse a field nobody knows (§6.5.2). A test copies the example to a temporary folder and runs it there.

`company.json` of the example gives its name and its one module, and nothing else: `cli`, `commands` and `server.port` have their defaults. So a copy of the example works as it is after the quick start, which puts `foreman` on the path (§7.15), and the prompts of the example show `foreman` as their command line.

### 6.23 Where each setting lives

Every setting has **one home**. Nothing is read from two places, so nothing can disagree with itself.

| Setting | Its home | Changed by | Default |
|---|---|---|---|
| The company: `name`, `cli`, `commands`, `tokenHeader`, `ids`, `server.port`, `paths`, `limits`, `modules`, `routine.pipeline` | `company/config/company.json` | The operator, by hand | §6.5.3 |
| The roles, their charters, the grants (`manages`), their `scheduleDefault`, where they write | `company/config/roles.json` and the charter files | The operator, by hand | none |
| The pipelines and the limits of their steps | `company/config/pipeline.json` | The operator, by hand | none |
| The headless transports | `company/config/transports.json` | The operator, by hand | none |
| The standing instructions | `paths.instructions` | The operator, by hand | absent |
| The automation prompt | `paths.automation` | The operator, by hand | §6.14 |
| `transport.id` | The ledger, section `transport` | `settings set`, the page | `bridge` |
| `queue.attempts`, `queue.leaseMinutes`, `queue.backoffMinutes` | The ledger, section `queue` | The same | `3`, `30`, `[1, 5, 15, 60]` |
| `worker.maxJobs`, `worker.maxMinutes`, `worker.idleMinutes` | The ledger, section `worker` | The same | `5`, `120`, `30` |
| Whether a timer is on, and its spec | The ledger, table `timers` | `timer set`, `timer on`, `timer off`, the page | The definition's spec, off |
| A module's settings | The ledger, the module's section | `settings set`, the page | The module's |

- A section of the ledger has no key in `company.json`: the file refuses it as a field it does not know, and `settings` says where the section lives.
- A setting of the file cannot be changed from the page or by `settings set`: `settings set {section}` answers `no settings section "{section}": the sections are {list}`, and the page shows the setting with the file it lives in.
- A field is checked when it is written and when it is read: a value that was changed in the ledger by hand and is wrong is refused by its message, as a config file is. The `validate` of a section runs at the write alone (`changeSettings`), never at a read (`readSettings`).

The sections:

| Section | Field | Type | Range | Default |
|---|---|---|---|---|
| `transport` | `id` | string | the id of a registered transport | `bridge` |
| `queue` | `attempts` | integer | 1 to 20 | `3` |
| `queue` | `leaseMinutes` | integer | 1 to 1440 | `30` |
| `queue` | `backoffMinutes` | integer[] | 1 to 10 numbers, each 0 to 1440 | `[1, 5, 15, 60]` |
| `worker` | `maxJobs` | integer | 1 to 100 | `5` |
| `worker` | `maxMinutes` | integer | 1 to 1440 | `120` |
| `worker` | `idleMinutes` | integer | 1 to 1440 | `30` |

The field of a section that is missing from the ledger has its default. The section `queue` belongs to jobs (§7.3); `transport` and `worker` to transports (§7.7). A module adds its own (§6.15). In every list of sections the kernel's come first, in the order of the table (`transport`, `queue`, `worker`), then those of the modules in the order of their registration.

**A field of a list** (`integer[]`, `string[]`) is one text, its items separated by commas: `1, 5, 15, 60`. A form has one text input for it, and the settings card shows its items joined with `, `. The page sends the text as a string, and `settings set` takes either shape: `settings set queue '{"backoffMinutes":"2, 10"}'` or `settings set queue '{"backoffMinutes":[2,10]}'`. `changeSettings` takes an array, or a text that it splits on commas and blanks; then each item is checked as the field says. An empty text is left out, so it changes nothing.

**The section `transport`** is checked against the transports that are registered: `transportSettings(isRegistered)` is made with the ids of the registry, `bridge` first. Its `validate` refuses an id that `isRegistered` does not know, and it runs at a write alone (D82): a `settings set transport`, or a change from the page, with such an id is refused and nothing is written. A value that is not registered any more (a transport removed from the file after it was written) is given by `readSettings` as it is: it is not an error of `settings`, and health says so (`transport.unknown`, §6.20), so that the page opens to let the operator change it.

### 6.24 The events

An event is one line of the log: `events` (§6.1), read by the command line, the page and the state document. Every change writes one, in the same transaction. `data` is JSON or null.

| Kind | Message | `data` |
|---|---|---|
| `job.created` | `{job} queued: {role} — {title} ({origin})` | `{ job, role }` |
| `job.opened` | `{job} opened for the operator: {title} ({origin})` | `{ job }` |
| `job.leased` | `{job} leased by {worker} (attempt {n})` | `{ job, role }` |
| `job.requeued` | `{job} back in the queue, next attempt in {m} min ({error})` | `{ job, role }` |
| `job.failed` | `{job} failed {error}` | `{ job, role }` |
| `job.done` | `{job} done: {role} — {title}`; a to-do, which has no role: `{job} done: {title}`; then, when the report opened to-dos, `; {n} for the operator: {to-do ids}` | `{ job, role }` |
| `job.cancelled` | `{job} cancelled by the operator`, or `{job}: cancel asked while {worker} holds it` | `{ job, role }` |
| `job.parked` | `{job} parked by the operator` | `{ job }` |
| `job.retried` | `{job} retried by the operator` | `{ job }` |
| `run.queued` | `run {run} queued ({origin}): {pipeline}` | `{ run }` |
| `run.started` | `run {run} started` | `{ run }` |
| `run.continued` | `run {run} continues after the operator` | `{ run }` |
| `run.resumed` | `run {run} resumes after a restart: {stages or "between stages"} was interrupted` | `{ run }` |
| `run.stage.started` | `stage {stage} started (attempt {n})` | `{ run, stage }` |
| `run.stage.done` | `stage {stage} done in {s} s`; at S7: `stage {stage} continued by the operator` | `{ run, stage }` |
| `run.stage.waiting` | `stage {stage} waits for the operator (to-do {job})` | `{ run, stage }` |
| `run.stage.failed` | `stage {stage} failed: {error}` | `{ run, stage }` |
| `run.stage.rejected` | `stage {stage} rejected by the operator: {note}` | `{ run, stage }` |
| `run.stage.cancelled` | `stage {stage} cancelled by the operator` | `{ run, stage }` |
| `run.waiting` | `run {run} waits for the operator at stage {stage}` | `{ run, stage }` |
| `run.done` | `run {run} is done` | `{ run }` |
| `run.failed` | `run {run} failed at stage {stage}: {error}` | `{ run, stage }` |
| `run.rejected` | `run {run} rejected by the operator at stage {stage}` | `{ run, stage }` |
| `run.cancelled` | `run {run} cancelled by the operator` | `{ run }` |
| `run.retried` | `run {run} retried by the operator` | `{ run }` |
| `hook.failed` | `hook {owner}.{name}: {message}` | `{ run, stage }` |
| `timer.fired` | `{timer} fired: {note}` | `{ timer }` |
| `timer.skipped` | `{timer} fired: nothing done: {reason}` | `{ timer }` |
| `timer.failed` | `{timer} failed: {message}` | `{ timer }` |
| `timer.changed` | `{timer}: {the spec in words}{; next run at {at}}` | `{ timer }` |
| `settings.changed` | `settings changed: {section}` | `{ section }` |
| `app.started` | `serve started: pid {pid}, port {port}` | none |
| `app.stopped` | `serve stopped` | none |

A module writes its own under its id: `{moduleId}.{what}`.

The spec in words: `every {n} min`, `daily at {time}`, `weekly on {weekday name} at {time}`, `at {at}`, `off`.

## 7. The areas

Every part has the same pieces: the files, the declarations (the `types.ts` of the area, already written; four areas have none), the exports (what `index.ts` offers; those four have none), what the area calls in other areas, the tests it must have, and where the scope text of the area's brief differs from this document (§2.6). A test is one edge, and every test in the list is written.

### 7.1 foundation: the ledger and what every area stands on

**Builder: foundation. Step 1. Paths: `src/core`, `test/core`.**

#### Files

| File | What it holds |
|---|---|
| `src/core/types.ts` | The declarations below |
| `src/core/errors.ts` | `ForemanError`, `ConfigError`, `Refusal` |
| `src/core/ledger.ts` | `openLedger`, `tx`, `query`, `queryOne`, `execute` |
| `src/core/migrations.ts` | The list of migrations. Version 1 is the SQL of §6.1 |
| `src/core/events.ts` | `addEvent`, `getEvent`, `recentEvents`, `eventsBefore`, `eventsAfter` |
| `src/core/settings.ts` | `readSettings`, `changeSettings` |
| `src/core/ids.ts` | `nextId` |
| `src/core/clock.ts` | `iso`, `now`, `systemClock` |
| `src/core/paths.ts` | `companyPaths`, `isPlainRelative`, `inside`, `toRelative`, `samePath` |
| `src/core/config.ts` | `readJsonFile`, `isRecord`, `fillCommand`, `NAME`, `VERSION` |
| `src/core/company.ts` | `loadCompany`: company.json over the defaults of §6.5.3, and its refusals |
| `src/core/fields.ts` | The rule of one field of a settings section, applied at a write and at a read |
| `src/core/ctx.ts` | `openCtx`, `closeCtx` |
| `src/core/index.ts` | The exports |
| `test/core/helpers/clock.ts`, `test/core/helpers/world.ts`, `test/core/helpers/request.ts`, `test/core/helpers/fake-worker.ts`, `test/core/helpers/check.ts` | The helpers every area's tests use: three declarations below, the fake worker program, and the checkers of a thrown error |
| `test/core/helpers/check.ts` | The checkers of a thrown error for the tests: `failure`, `refusal`, `configError`, `rejection` |
| `test/core/*.test.ts` | The tests (the folder `helpers` holds none) |

#### Declarations

```ts
// path: src/core/types.ts
import type { DatabaseSync } from "node:sqlite";

/** Milliseconds since the epoch. Every decision about time reads a clock that was injected. */
export type Clock = () => number;

/** One row as SQLite gives it: column names as keys. */
export type Row = Record<string, unknown>;

/** What SQLite binds. node:sqlite binds no boolean: a flag is 1 or 0. */
export type Param = string | number | null;

/** One schema change. Additive only (§6.1). */
export interface Migration {
  version: number;
  name: string;
  /** The SQL of the change, applied as it is; its first line is `PRAGMA user_version = {version};`. */
  sql: string;
}

export interface Ledger {
  /** Absolute path of the SQLite file. */
  readonly file: string;
  readonly db: DatabaseSync;
  /** The number of the last migration applied, as the file says. */
  readonly schemaVersion: number;
  readonly isOpen: boolean;
  /** Closes the file. A second call does nothing. */
  close(): void;
}

export interface CompanyConfig {
  /** The company's name: the page and every prompt show it. */
  name: string;
  /** The HTTP header that carries the token on every POST. */
  tokenHeader: string;
  /** The start of every id: a run's and a job's. */
  ids: { run: string; job: string };
  /** How the command line is started on this machine. */
  cli: string;
  /** The command strings a prompt shows. */
  commands: { worker: string; next: string; done: string; fail: string; delegate: string };
  server: { port: number };
  paths: { state: string; instructions: string; automation: string };
  limits: { promptChars: number; taskChars: number; reportBytes: number; bodyBytes: number };
  /** Company modules: paths relative to the root. */
  modules: string[];
  /** The pipeline the routine starts; null for the first of pipeline.json. */
  routine: { pipeline: string | null };
}

/** Absolute paths, built from the root and the company file. */
export interface CompanyPaths {
  readonly company: string;
  readonly roles: string;
  readonly pipelines: string;
  readonly transports: string;
  readonly state: string;
  readonly ledger: string;
  readonly log: string;
  readonly server: string;
  readonly prompts: string;
  readonly instructions: string;
  readonly automation: string;
}

/** What every area works with. */
export interface Ctx {
  /** The company's root folder: absolute and real. */
  readonly root: string;
  readonly company: CompanyConfig;
  readonly paths: CompanyPaths;
  readonly ledger: Ledger;
  readonly clock: Clock;
}

/** One field of a settings section. */
export interface FieldDef {
  /** ^[a-z][A-Za-z0-9]*$; unique in its section. */
  key: string;
  label: string;
  /** A field of a list (`string[]`, `integer[]`) is given in a form and on the command line as one text of items separated by commas (§6.23). */
  type: "boolean" | "integer" | "number" | "string" | "string[]" | "integer[]";
  /** Of integer, number and the numbers of integer[]: the least and the most. */
  min?: number;
  max?: number;
  /** Of string[] and integer[]: how many items, at the least and at the most. */
  minItems?: number;
  maxItems?: number;
  /** Of string: the only values allowed. */
  options?: string[];
  about?: string;
  default: boolean | number | string | string[] | number[];
}

/** A group of settings kept in the ledger. An area defines its own; a module may add one. */
export interface SettingsSection {
  /** ^[a-z][a-z0-9-]*$; unique. */
  id: string;
  title: string;
  fields: FieldDef[];
  /** Checks the section as a whole, once its fields are checked. Throws ConfigError. Runs at a write alone (`changeSettings`, §6.23): `readSettings` never runs it. */
  validate?(values: Record<string, unknown>): void;
}

/** Section id, then field key, then value. A section with no row in the ledger has its defaults. */
export type Settings = Record<string, Record<string, unknown>>;

export interface EventInput {
  at: string;
  kind: string;
  message: string;
  jobId?: string | null;
  runId?: string | null;
  /** Kept as JSON. */
  data?: unknown;
}

export interface EventRow {
  id: number;
  at: string;
  kind: string;
  message: string;
  jobId: string | null;
  runId: string | null;
  /** The parsed `data`; null when there is none or it is not JSON. */
  data: unknown;
}

/** What fills the placeholders of a command template (§6.5.3). `{worker}` and `{reason}` have defaults. */
export interface CommandValues {
  cli: string;
  worker?: string;
  job?: string;
  file?: string;
  reason?: string;
  role?: string;
  task?: string;
}
```

#### Exports

```ts
// The exports of foundation (src/core/index.ts)
export type * from "./types.ts";

/** The base of every error a caller can act on. `code` is for a program. */
export class ForemanError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}
/** A config file or a stored setting is wrong. The message names the file, the field and what to give. Code "config.invalid". */
export class ConfigError extends ForemanError {
  constructor(message: string);
}
/** A request names something missing or not in a state for it. `status` is the HTTP status. Code "refused". */
export class Refusal extends ForemanError {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: 400 | 403 | 404 | 409, message: string);
}

/** A moment as text: UTC, YYYY-MM-DDTHH:MM:SS.sssZ. */
export function iso(ms: number): string;
/** `iso(ctx.clock())`. */
export function now(ctx: Ctx): string;
/** The clock of the machine: what `openCtx` takes when none is given. */
export function systemClock(): Clock;

/** Opens or creates a ledger, sets its pragmas and applies, in one `BEGIN IMMEDIATE` transaction, the migrations that are missing. Throws ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openLedger(file: string, options?: { busyTimeoutMs?: number }): Ledger;
/** Runs a change, all of it or none of it. Alone, it is one transaction: when the change throws, all of it is undone. Inside an open transaction it runs the change under a savepoint: released when the change returns, rolled back to when the change throws, so an inner failure undoes the inner change alone. A change that returns a promise throws. */
export function tx<T>(ledger: Ledger, change: () => T): T;
export function query(ledger: Ledger, sql: string, params?: Param[]): Row[];
export function queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined;
/** Runs one statement and returns how many rows changed. A boolean parameter throws ForemanError ("ledger.boolean"). */
export function execute(ledger: Ledger, sql: string, params?: Param[]): number;

/** The next id of a kind: the company's prefix and one more than the last number. One transaction. */
export function nextId(ctx: Ctx, kind: "run" | "job"): string;

/** Writes one event, in the caller's transaction or alone. Returns its id. */
export function addEvent(ledger: Ledger, event: EventInput): number;
export function getEvent(ledger: Ledger, id: number): EventRow | undefined;
/** The newest first. `limit` is 200 unless given, and 500 at the most. */
export function recentEvents(ledger: Ledger, limit?: number): EventRow[];
/** The events older than `beforeId`, newest first. */
export function eventsBefore(ledger: Ledger, beforeId: number, limit?: number): EventRow[];
/** The events newer than `afterId`, oldest first; a page is 500 unless a limit is given, and 500 at the most. */
export function eventsAfter(ledger: Ledger, afterId: number, limit?: number): EventRow[];

/** The settings in force: every section over its defaults. The stored fields are checked as at a write; no `validate` of a section is run (§6.23). Throws ConfigError for a stored value that is wrong. */
export function readSettings(ledger: Ledger, sections: SettingsSection[]): Settings;
/** Changes fields of one section; the others stay. The fields are checked, then the section's `validate` is run, before anything is written. One transaction and one event (`settings.changed`). Throws ConfigError, and Refusal (404) for a section nobody defined. */
export function changeSettings(ctx: Ctx, sections: SettingsSection[], sectionId: string, patch: Record<string, unknown>): Settings;

export function companyPaths(root: string, company: CompanyConfig): CompanyPaths;
/** A path as config and prompts write it: relative, forward slashes, no way up, no dot part, no drive. */
export function isPlainRelative(value: string): boolean;
/** The absolute path of a file under the root, given relative to it or absolute. Throws Refusal (403) when it leaves the root. */
export function inside(root: string, file: string): string;
/** A file under the root as text: relative, with forward slashes. Throws Refusal (403) when it is outside. */
export function toRelative(root: string, file: string): string;
/** Whether two paths name one file: the same text, or the same without case on win32 and darwin. */
export function samePath(a: string, b: string): boolean;

/** The JSON of a file, of whatever shape it is; the loader of each file says what shape it needs. `{}` when the file is not there. Throws ConfigError when it is not JSON. `where` is the path as a message shows it. */
export function readJsonFile(file: string, where: string): unknown;
export function isRecord(value: unknown): value is Record<string, unknown>;
/** Reads company.json over the defaults of §6.5.3. Throws ConfigError. */
export function loadCompany(root: string): CompanyConfig;
/** Fills the placeholders of a command template. Throws ConfigError for a placeholder with no value. */
export function fillCommand(template: string, values: CommandValues, where: string): string;
/** The name of the package. */
export const NAME: "foreman";
/** The version of the package: the `version` of its own package.json, the file two folders above this module (`src/core` in a checkout, `dist/core` once built), read once when the module is loaded. "unknown" when the file is not there or has no version. */
export const VERSION: string;

/** The migrations, version 1 first (§6.1). */
export const MIGRATIONS: readonly Migration[];
/** The event kinds of §6.24. */
export const EVENT_KINDS: readonly string[];

/** The context of a company: its config, its paths, its ledger (made and migrated when it is new) and a clock. Throws ConfigError, and ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openCtx(root: string, options?: { clock?: Clock }): Ctx;
export function closeCtx(ctx: Ctx): void;
```

**The shared helpers.** They are in `test/core/helpers`, the test root of foundation. Every other area's tests import them from there, as `import { makeWorld } from "../core/helpers/world.ts"`, and never edit them.

```ts
// path: test/core/helpers/clock.ts
export interface FakeClock {
  now(): number;
  set(ms: number): void;
  advance(ms: number): void;
}
/** A clock that does not move by itself. `start` is 2026-01-15T09:00:00.000Z unless given. */
export function fakeClock(start?: number): FakeClock;
```

```ts
// path: test/core/helpers/world.ts
import type { CompanyPaths, Ctx } from "../../../src/core/index.ts";
import type { FakeClock } from "./clock.ts";

/** The fake worker program of the tests (fake-worker.ts), as a path: started with `process.execPath`. */
export const FAKE_WORKER: string;
export function makeTempDir(prefix: string): string;
/** Removes a folder and what is in it, trying again for Windows: about three seconds at the most, and then it throws and says what to close. */
export function removeDir(dir: string): Promise<void>;
export function sleep(ms: number): Promise<void>;
/** Polls `what` every 25 ms and throws `timed out waiting for {label}` after `timeoutMs` (5000 unless given). */
export function until(what: () => boolean | Promise<boolean>, label: string, timeoutMs?: number): Promise<void>;
/** A port nobody listens on: it listens on 0, reads the port and closes. */
export function freePort(): Promise<number>;
/** A pid no process runs under. */
export function deadPid(): number;

export interface RunResult {
  /** The exit code of the child. Null when the helper stopped it because it did not end in time. */
  code: number | null;
  out: string;
  err: string;
}
/** Starts Node itself on `args`: with no window and no shell. A child that does not end in `timeoutMs` (20000 unless given) is stopped by its handle, never by a name. */
export function runNode(args: string[], options?: { cwd?: string; env?: Record<string, string>; timeoutMs?: number }): Promise<RunResult>;

export interface WorldOptions {
  /** What each config file holds; a file is written for each that is given. */
  company?: Record<string, unknown>;
  roles?: unknown;
  pipelines?: unknown;
  transports?: unknown;
  /** Other files, by path relative to the root. */
  files?: Record<string, string>;
  clock?: FakeClock;
}

export interface World {
  /** The root: a fresh temporary folder with a company in it. */
  root: string;
  clock: FakeClock;
  ctx: Ctx;
  paths: CompanyPaths;
  write(path: string, content: string): void;
  read(path: string): string;
  /** A second context on the same root and clock: what another process is. `close` closes it too. */
  reopen(): Ctx;
  /** Closes every context, then removes the folder. */
  close(): Promise<void>;
}

export function makeWorld(options?: WorldOptions): World;
```

```ts
// path: test/core/helpers/request.ts
export interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  bytes: Buffer;
}
/** One request to the loopback, with the path exactly as given. */
export function request(port: number, method: string, path: string, options?: { token?: string; body?: unknown; headers?: Record<string, string> }): Promise<Answer>;
/** The body of an answer as JSON. */
export function json(answer: Answer): unknown;
```

**The fake worker program** (`test/core/helpers/fake-worker.ts`) stands in for a real agent in the tests of every area that starts one. It is plain Node, started with `process.execPath`, and it takes `--prompt-file {path}` and `--log {path}`: it reads the prompt, finds the first path under `## The exact files to write. No others.` (the first line there that begins with `- `, up to its first colon), writes that file with a fixed text, writes one JSON line to the log (what it was asked and what it wrote), and exits with the code that the environment variable `FAKE_WORKER_EXIT` gives, 0 unless given. With `--sleep {ms}` it waits first. It calls no model, needs no network and opens no window. The paths of a prompt are relative to the root, and it writes them under its working folder: a test starts it with the root as its `cwd`.

#### What foundation calls

Node built-ins only.

#### The tests foundation must have (`test/core`)

The ledger:

1. A new ledger: the folder and the file are made, `schemaVersion` is 1, the journal mode is `wal`, and the tables are exactly those of §6.1.
2. Opening it again changes nothing: the same tables, the same columns, the same rows.
3. A file whose `user_version` is higher than the newest migration is refused with the message of §6.1, and nothing is written.
4. A file that is not a SQLite database: `ledger.unreadable`, and the SQLite message.
5. Two processes open one new file at once: the migration is applied once, and both succeed (a child process is started with `process.execPath` and stopped by its handle).
6. A ledger whose write lock is held (a second connection with an open `BEGIN IMMEDIATE`): `openLedger` waits `busyTimeoutMs` and throws `ledger.locked` with the SQLite message; a plain read is not blocked; with the lock released the opening succeeds at once.
7. `tx` undoes everything when the change throws.
8. `tx` inside `tx`: the undo of the outer undoes both; and an inner change that throws, inside an outer that catches its error, undoes the inner change alone and leaves the outer's, which commits.
9. A `tx` whose change returns a promise throws, and nothing is committed.
10. `tx`, `query` and `execute` on a closed ledger throw.
11. A boolean parameter is refused with a message that names its place; `1` and `0` are bound.
12. `nextId` gives `j-1`, `j-2`, … with the prefix of the company; two contexts on one ledger never give one number twice.
13. `closeCtx` and then `removeDir` succeed on Windows.

Events:

14. `addEvent` returns a growing id; `recentEvents(3)` gives the newest three, newest first.
15. `eventsBefore(id)` skips the newest; `limit` is honored; `eventsAfter(id)` gives the newer ones, oldest first.
16. `data` comes back as it was written; text that is not JSON comes back null.
17. An event with no job and no run has null there.

Settings:

18. A section with no row: its defaults.
19. A stored section over the defaults: only the stored fields change.
20. A stored field of the wrong type, out of range, or unknown: `ConfigError` names the section, the field and what is wrong.
21. `changeSettings` changes the given fields, keeps the others, writes `updatedAt` and the event `settings.changed`, and is one transaction.
22. `changeSettings` with a section nobody defined: `Refusal` (404).
23. `validate` of a section runs after the fields at a `changeSettings` alone, and its `ConfigError` gets through: nothing is written. `readSettings` runs no `validate`: a stored section that `validate` would refuse is given as it is.

Paths and the company file:

24. `isPlainRelative` says yes to `company/reports/a.md` and no to `/a`, `C:/a`, `a/../b`, `a/./b`, `a//b` and `a\b`.
25. `inside` refuses `..`, an absolute path outside, and a path that leaves the root after resolving; it accepts a relative path and an absolute path inside.
26. `toRelative` gives forward slashes; it refuses a path outside.
27. `samePath` is true for the same text, and for a different case only on `win32` and `darwin`.
28. `companyPaths` gives the paths of §6.5.1 and §6.21 from the defaults and from a `paths.state` that is given.
29. No `company.json`: the defaults, and the name of the root folder.
30. An unknown field: `ConfigError` with the file, the field and the list.
31. A field of the wrong shape: the message quotes what was given.
32. `ids.run` that begins with `ids.job`: refused.
33. `commands.done` without `{file}`: refused.
34. `fillCommand` fills every placeholder; `{worker}` and `{reason}` have their defaults; an unknown `{word}` is refused.
35. `readJsonFile` of a missing file gives `{}`; of text that is not JSON, `ConfigError` with the file.
36. `openCtx` on a folder without `company/` makes the state folder and the ledger.
37. `NAME` is `"foreman"`; `VERSION` is the `version` of the `package.json` of the package.
38. A field of a list: `changeSettings` takes an array and a text of items separated by commas and blanks; an item out of range is refused with its place; an empty text changes nothing.
39. The fake worker program: with a prompt file it writes the file the prompt names, writes its line to the log and exits 0; `FAKE_WORKER_EXIT` gives another code; `--sleep` makes it wait.

**One shared request this area makes.** The builder of foundation asks in its first result that `erasableSyntaxOnly: true` be added to the `compilerOptions` of `tsconfig.json` (§3, D37): the rule of §2.1 is checked by the typecheck only through that option. The integrator applied the request before the check of step 1: `erasableSyntaxOnly: true` is in the `compilerOptions` of `tsconfig.json`.

#### Against the scope text

The scope text of the brief and this document say different things in six places; this document holds.

- *Settings kept over the file: a company file is the default and the ledger holds only overrides; exactly one of the two wins per key.* No setting is in both places. Each setting has one home (§6.23, D14): the structure of the company in the files, and what changes while it runs in the ledger. So one of the two always wins, and it is known in advance: `company.json` refuses the key of a section that lives in the ledger, and the ledger never lays a value over a value of a file.
- *The context object every area receives (config, paths, ledger, control).* `Ctx` has no control. The control of a stage is `StageControl`, pipeline's (§7.6).
- *The process controls: cancel, timeout, an orderly shutdown that lets in-flight work land.* They are not foundation's: `StageControl`, `Engine.stop()` and the recovery of a run are pipeline's (§6.3.5), and the stop of the launcher is app's (§6.21). Foundation has the errors, the clock, the ledger and the helpers of the tests.
- *A test helper that makes a temporary company folder and removes it without failing on an open handle.* It is `makeWorld`, in `test/core/helpers`, inside the test root of this area.
- *Safe JSON read and write.* The read is `readJsonFile`. There is no write: a config file is written by `init`, once (§6.18), and by the operator after; a file that is wrong is refused by its message (§6.5.2).
- *Nothing here knows what a job, a role or a run is.* It knows their ids alone: the prefixes of the ids of runs and of jobs (`ids` of the company file, `nextId`), and the `jobId` and `runId` an event carries. It knows no role, and no state of a job or of a run.

### 7.2 web-shell: the page's static files

**Builder: web-shell. Step 1. Paths: `src/web`, `test/web`.**

This area has no declarations and no exports: no `types.ts`, no `index.ts`. Nothing of it is imported by another area.

#### Files

| File | What it holds |
|---|---|
| `src/web/index.html` | The document: the skeleton and nothing of a product |
| `src/web/shell.js` | The shell: one generic controller |
| `src/web/style.css` | The style sheet |
| `test/web/*.test.ts` | The tests |

#### The contract of the page

The page knows no product action. It shows what the cards render, and it carries out what the attributes of §6.15 ask.

**`index.html`.**

- `<meta name="foreman-token" content="__FOREMAN_TOKEN__">` and `<meta name="foreman-token-header" content="__FOREMAN_TOKEN_HEADER__">`: the server fills the token and the name of its header. Each is there once.
- `<script type="module" src="shell.js">` and `<link rel="stylesheet" href="style.css">`: the only script and the only style sheet. No inline script, no inline style, no `on…` attribute, no `style` attribute, nothing from another origin.
- A header with `<span id="company">`, `<span id="health">` and `<span id="connection">`.
- `<main id="cards">`, empty: the cards go here.
- `<aside id="drawer" hidden>` with `<button id="drawer-close" data-close>` and `<div id="drawer-title">` and `<div id="drawer-body">`.
- `<div id="toasts">`.

**`shell.js`** is an ES module with one export:

```js
// The export of src/web/shell.js (plain JavaScript, an ES module)
/**
 * @param {object} env
 * @param {Document} env.document
 * @param {typeof fetch} env.fetch
 * @param {typeof EventSource} env.EventSource
 * @param {string} env.token          the token, read from the page's meta tag
 * @param {string} env.tokenHeader    the name of its header, read from the page's meta tag
 * @param {(text: string) => boolean} [env.confirm]     the page's own `confirm` when left out
 * @param {{ writeText(text: string): Promise<void> }} [env.clipboard]  none when left out, and none on a page that is not a secure context
 * @param {typeof setTimeout} [env.setTimeout]          the page's own `setTimeout` when left out
 */
export function createShell(env) {
  // start(): void                      loads the state and opens the stream
  // load(): Promise<void>              GET /api/state, then render
  // render(state): void                the cards, the header, the drawer
  // act(element): Promise<void>        what one click, or one submit, asks
  // openDrawer(path): Promise<void>    GET the path, fill the drawer
  // closeDrawer(): void                empty and hide it
  // connected(): boolean               whether the stream is open
}
```

At its end the module starts the shell when there is a document. It gives the page's own functions, each wrapped so that the bare call of the shell reaches it, and it never spreads `window`. The page is served on the loopback, which is a secure context: there `navigator.clipboard` is there, its `writeText` resolves in a click and is refused outside one (`NotAllowedError`); on a page that is not secure there is none, and a copy selects the text (below). A test imports the module in Node, where there is no document, so nothing starts, and gives fakes.

```js
// excerpt: src/web/shell.js
if (typeof document !== "undefined") {
  const meta = (name) => document.querySelector(`meta[name="${name}"]`).content;
  createShell({
    document,
    fetch: (url, init) => fetch(url, init),
    EventSource,
    token: meta("foreman-token"),
    tokenHeader: meta("foreman-token-header"),
    clipboard: navigator.clipboard,
  }).start();
}
```

What the shell does:

1. **Load.** `GET /api/state` with `fetch(url, { headers: { Accept: "application/json" } })`. Then `render(state)`.
2. **Render.** For each card of `state.cards`: a `<section class="card" data-card="{id}">` with an `<h2>` and a `<div class="card-body">` whose `innerHTML` is the card's `html`. The sections are in ascending `order`. A card that is gone is removed. `#company` shows `state.company.name`; `#health` shows `state.health.status` with its class. After a render, the scroll position, the focused element and the open drawer are kept.
3. **Live.** `new EventSource("/api/stream")`. On a `change` message, one `load()` for all that came in 100 ms. `#connection` says `reconnecting` while the stream is not open. The stream reconnects by itself.
4. **Act.** One listener on the document, for a click and for a submit. It finds the element with `data-post` (the form itself for a submit) and:
   - asks `confirm(text)` when there is `data-confirm`; a no ends it;
   - builds the body: the form's fields (§6.15) or `JSON.parse(data-body)`, else `{}`;
   - sends `POST {data-post}` with the token in the header the page was given (the name is in `<meta name="foreman-token-header">`, filled by the server as the token is) and `Content-Type: application/json`;
   - an answer with `ok: false` shows its `error` in a toast and stops;
   - an ok answer copies the value at `data-copy-path` when there is one (**Copy**, below), shows `data-toast` when there is one, and loads the state again;
   - an element with `data-copy-text` sends nothing: a click on it copies the text of the attribute (**Copy**, below).
5. **The drawer.** A click on `[data-drawer]` sends the GET, and fills `#drawer-title` and `#drawer-body` with `title` and `html`. `[data-close]` empties and hides it. A change reloads the drawer's path with the state.
6. **Toast.** A line in `#toasts` that goes away after 5 s.
7. **Copy.** Every copy of the shell is one function, with the clipboard it was given: `writeText(text)`. A refusal of `writeText` is caught. When there is no clipboard, or when `writeText` refuses, the text is selected on the page, in a `<textarea readonly>` made with `createElement`, whose `value` is the text and which is removed at the next click anywhere; and a toast says `Not copied: the text is selected, copy it by hand`. A copy that succeeded shows no toast of itself.
8. **What it calls.** The shell calls what it was given as a bare call (`fetch(url)`, `setTimeout(fn, ms)`), and never through `window`. So a test gives plain functions, and the page gives its own, wrapped (above).

The only `innerHTML` of the shell receives an `html` that the server rendered. The shell builds no HTML from data.

**`style.css`** lays the cards out in a grid that gives way on a narrow window, colors the three health statuses and the job statuses, slides the drawer in from the right, and shows the toasts. It uses no font and no image from another origin.

#### What web-shell calls

Nothing in `src`. Node built-ins in the tests.

#### The tests web-shell must have (`test/web`)

1. `index.html`: each of the two placeholders is there once; one script, with `src`; one style sheet; no inline script, no `<style>`, no `on…` attribute and no `style` attribute; no `http://` or `https://`.
2. `shell.js` passes `node --check` (a child process, stopped by its handle), and has no `eval(` and no `new Function(`.
3. `style.css` has no `url(` that is not relative.
4. `render` with no cards leaves `#cards` empty.
5. `render` with three cards makes three sections in the order of `order`, whatever the order of the list, each with its `html`.
6. A second `render` reuses the sections and replaces the `html`; a card that is gone is removed; the scroll position is kept.
7. `#health` has the class of `state.health.status`; `#company` has the name.
8. A click on `[data-post]` sends one POST to that path, with the token in the header the meta tag names and the body from `data-body`.
9. A form with `data-post` sends its fields: a text, a number, a checkbox that is off, and a `select` with `multiple`.
10. `data-confirm` with a no: nothing is sent.
11. An answer with `ok: false`: a toast with its `error`, and no reload.
12. An ok answer: the state is loaded again; `data-copy-path` copies `job.prompt` of the answer; `data-toast` shows its text.
13. `[data-drawer]` sends the GET and fills the drawer; `[data-close]` empties and hides it.
14. A `change` message loads once when three come in 100 ms.
15. A stream that is not open shows `reconnecting`.
16. A state of `health.status` `problem` colors the pill as a problem (the class is one of `ok`, `warning`, `problem`).
17. A click on `[data-copy-text]` copies its text through the clipboard it was given and sends nothing.
18. With no clipboard, and with a `writeText` that refuses: a click on `[data-copy-text]` selects the text in a `<textarea readonly>`, shows `Not copied: the text is selected, copy it by hand`, and sends nothing.

#### Against the scope text

The scope text of the brief asks for cards (health, the board, roles, the tick queue, the event log, settings, a drawer), for DOM builders and for reducers that fold a state document into a view. None of them is this area's in this contract (D26): a card is HTML that a module renders on the server (§6.15), the modules area writes the kernel's (§7.12), and the shell puts that HTML on the page and builds none from data. What the scope text says and this document keeps: the page talks to the routes and to the state document; the drawer is opened by `[data-drawer]`; text is never made HTML by the shell; the pure parts are tested in Node. The three files of the table are the area before it is built (§2.2). Where the scope text says *so use relative URLs only*: the page is served at `/` (§6.17), and every URL it uses is on its own origin. `shell.js` and `style.css` are relative to the page, and `/api/state` and `/api/stream` begin with one slash, which names a path of that origin and never another host.

### 7.3 jobs: the one queue

**Builder: jobs. Step 2. Paths: `src/jobs`, `test/jobs`.**

#### Files

| File | What it holds |
|---|---|
| `src/jobs/types.ts` | The declarations below |
| `src/jobs/rows.ts` | The SQL of `jobs` and `job_attempts`, the mapping of a row to a `Job`, the listeners of `onChange` |
| `src/jobs/queue.ts` | `createQueue`: `enqueue`, `get`, `list`, `leaseNext`, `lease`, `expire`, `oldestReady` |
| `src/jobs/complete.ts` | `complete`, `fail`: the checks, the validators, the accepting transaction |
| `src/jobs/operator.ts` | `cancel` and its cascade, `park`, `retry`, `openTodo`, `finishTodo`, `cancelRunJobs` |
| `src/jobs/transitions.ts` | The transitions of §6.2.3 that more than one part of the queue makes, each one way: a lease, the end of an attempt that went wrong, a cancellation asked for or at once, the cascade of a cancelled parent, and the end of the leases that ran out |
| `src/jobs/registry.ts` | `createValidatorRegistry`, `QUEUE_SETTINGS`, `DEFAULT_QUEUE_LIMITS` |
| `src/jobs/index.ts` | The exports |
| `test/jobs/*.test.ts` | The tests |
| `test/jobs/helpers/queue.ts` | The rig of the queue's tests: a company in a temporary folder, the queue on it, and the jobs a test puts in it |

#### Declarations

```ts
// path: src/jobs/types.ts
import type { Ctx } from "../core/index.ts";

export type JobKind = "tick" | "task" | "todo";
export type JobStatus = "queued" | "leased" | "done" | "failed" | "cancelled" | "open" | "parked";
/** What queued the job, or opened the to-do. */
export type JobOrigin = "pipeline" | "timer" | "operator" | "role" | "report" | "health";
/** How an attempt ended. */
export type AttemptOutcome = "running" | "done" | "failed" | "lease-expired" | "cancelled";

export interface WrittenFile {
  /** Relative to the root, forward slashes. */
  path: string;
  shape: string;
}

export interface JobResult {
  /** The file that was accepted. */
  file: string;
  bytes: number;
  /** The to-dos the report opened. */
  todos: string[];
}

export interface Job {
  id: string;
  kind: JobKind;
  status: JobStatus;
  /** Null for a to-do. */
  role: string | null;
  title: string;
  /** The whole prompt. Null for a to-do. */
  prompt: string | null;
  /** `prompt.length`. Null for a to-do. */
  promptChars: number | null;
  /** The lines the job asks. */
  task: string[];
  /** Relative paths, forward slashes: the report first. */
  writes: string[];
  origin: JobOrigin;
  /** Of a delegated task: the manager's task. Of a to-do: the job it came from. */
  parentId: string | null;
  /** Of a tick. */
  runId: string | null;
  stage: string | null;
  onceKey: string | null;
  createdAt: string;
  /** Not before this moment. Null for a to-do and for a parked job. */
  availableAt: string | null;
  leaseUntil: string | null;
  leasedBy: string | null;
  attempts: number;
  maxAttempts: number;
  doneAt: string | null;
  result: JobResult | null;
  error: string | null;
  note: string | null;
  cancelRequested: boolean;
}

/** A job as a list shows it. */
export type JobView = Omit<Job, "prompt" | "task">;
/** A job as a worker is handed it: whole, without its result. */
export type JobHandout = Omit<Job, "result">;
export interface WrittenText {
  path: string;
  text: string;
}

export interface EnqueueInput {
  /** From `nextId(ctx, "job")`. */
  id: string;
  kind: "tick" | "task";
  role: string;
  /** One line; cut to 200 characters. */
  title: string;
  prompt: string;
  task: string[];
  /** At least one; each path a plain relative path. */
  writes: WrittenFile[];
  origin: JobOrigin;
  parentId?: string | null;
  runId?: string | null;
  stage?: string | null;
  onceKey?: string | null;
}

export interface TodoInput {
  /** Cut to 200 characters. */
  title: string;
  /** The lines the operator is asked (§6.1). Left out: the title is its one line. */
  task?: string[];
  origin: JobOrigin;
  note?: string | null;
  parentId?: string | null;
  /** Makes the to-do once for ever (§6.2.11). */
  onceKey?: string | null;
}

export interface LeaseOptions {
  /** The worker's name. */
  worker: string;
  role?: string;
  kind?: "tick" | "task";
}

export interface JobFilter {
  status?: JobStatus | JobStatus[];
  kind?: JobKind | JobKind[];
  role?: string;
  runId?: string;
  parentId?: string;
  /** 200 unless given. */
  limit?: number;
}

export interface QueueLimits {
  attempts: number;
  leaseMinutes: number;
  backoffMinutes: number[];
}

/** Checks what a job wrote. Returns what is wrong, one line each, naming the file; an empty list accepts. */
export type Validator = (input: ValidateInput) => string[] | Promise<string[]>;
export interface ValidateInput {
  ctx: Ctx;
  job: Job;
  /** Every file the job was to write, the report first. All exist and are not empty. */
  files: WrittenText[];
}
export interface ValidatorRegistry {
  set(role: string, validate: Validator): void;
  get(role: string): Validator | undefined;
  roles(): string[];
}

/** Runs inside the transaction that accepts a job, after the validators. It may write rows and open to-dos; it refuses by throwing Refusal. */
export type AcceptStep = (input: AcceptInput) => void;
export interface AcceptInput {
  ctx: Ctx;
  job: Job;
  files: WrittenText[];
  /** `result.todos` grows with what the step opens. */
  result: JobResult;
  openTodo(input: TodoInput): Job;
}

export interface QueueOptions {
  validators?: ValidatorRegistry;
  acceptSteps?: AcceptStep[];
  /** The limits in force; `DEFAULT_QUEUE_LIMITS` unless given. */
  limits?: () => QueueLimits;
}

export interface Queue {
  /** J1. One transaction. Throws Refusal (400). */
  enqueue(input: EnqueueInput): Job;
  get(id: string): Job | undefined;
  /** §6.19: the open ones first in the order of the board, then the ended, newest first. */
  list(filter?: JobFilter): JobView[];
  /** §6.2.4. One transaction. Null when nothing is ready. */
  leaseNext(options: LeaseOptions): Job | null;
  /** Leases one job that is ready now. Throws Refusal (404, 409). */
  lease(id: string, worker: string): Job;
  /** §6.2.8. Throws Refusal (404, 409). */
  complete(id: string, file: string): Promise<Job>;
  /** J5, J6 or J7. Throws Refusal (400, 404, 409). */
  fail(id: string, reason: string): Job;
  /** §6.2.7. Returns how many leases it ended. */
  expire(): number;
  /** §6.2.9, with the cascade. Throws Refusal (404, 409). */
  cancel(id: string): Job;
  /** J8: a task of the statuses of §6.2.10. Throws Refusal (404, 409). */
  park(id: string): Job;
  /** J9. Throws Refusal (404, 409). */
  retry(id: string): Job;
  /** J2. With a `onceKey`, when a job with that key exists it returns that job and writes nothing. */
  openTodo(input: TodoInput): Job;
  /** J12. Throws Refusal (404, 409). */
  finishTodo(id: string, note?: string): Job;
  /** §6.2.9. Returns how many jobs it touched. */
  cancelRunJobs(runId: string): number;
  /** The ready job that has waited longest. */
  oldestReady(): Job | undefined;
  /** Called after a change that succeeded in this process. Returns what removes it. */
  onChange(listener: () => void): () => void;
  limits(): QueueLimits;
}
```

#### Exports

```ts
// The exports of jobs (src/jobs/index.ts)
export type * from "./types.ts";

export const DEFAULT_QUEUE_LIMITS: QueueLimits;
/** The section "queue" of §6.23. */
export const QUEUE_SETTINGS: SettingsSection;
/** The backoff of §6.2.6: the n-th failed attempt waits for the n-th number. */
export function backoffMinutes(limits: QueueLimits, attempts: number): number;
export function createValidatorRegistry(): ValidatorRegistry;
export function createQueue(ctx: Ctx, options?: QueueOptions): Queue;
```

#### What jobs calls

Foundation only: `Ctx`, the ledger functions, `nextId`, `addEvent`, `readSettings`, `Refusal`. The report protocol is not jobs': it comes in as an `AcceptStep`. The validators come in through `QueueOptions.validators`. There is no usage hook: the queue writes `job_attempts` itself (§6.11).

#### The tests jobs must have (`test/jobs`)

1. `enqueue`: the job is `queued`, `availableAt` is `createdAt`, `attempts` is 0, `maxAttempts` is 3, `promptChars` is the prompt's length, and the event is `job.created`.
2. `enqueue` refuses an empty prompt, no file to write, an empty title and a path that is not plain relative, each with its message.
3. `leaseNext` on an empty queue gives null.
4. `leaseNext` leases the oldest: `leasedBy`, `leaseUntil` is 30 min ahead, `attempts` is 1, a `job_attempts` row with `outcome = running`, and the event `job.leased`.
5. A job in a backoff is not leased; it is when the clock passes its `availableAt`.
6. Fairness: a tick and a task ready, and the last lease was a tick: the task goes first; and the other way round.
7. Fairness over five leases: the kinds alternate, whatever the ages of the jobs.
8. Fairness survives a new process: a second `Queue` on the same ledger continues the alternation.
9. `kind: "task"` never gives a tick; `role` keeps only that role's jobs.
10. Within a kind, a job the operator queued later goes before one a timer queued.
11. A to-do is never leased.
12. `expire`: a lease that ran out puts the job back with a backoff of 1 min, `error = after 1 attempt: the lease ran out`, and the attempt `lease-expired` with its `wallMs`. A second `expire` returns 0.
13. Three failed attempts: the third makes the job `failed`, with `doneAt` and `after 3 attempts: …`; `leaseNext` never gives it again; the event is `job.failed`.
14. With `attempts = 5` the backoffs are 1, 5, 15 and 60 min.
15. `fail` on a job that is not leased, and on an id nobody knows: the refusals of §6.2.13.
16. `complete` with a file the job does not name: the refusal lists the files.
17. `complete` with a named file missing, empty, and too large: the three lines of §6.2.8.
18. A validator with problems: one refusal with all of them; the job stays `leased`; the worker fixes the file, reports again, and it is accepted.
19. An accepted job: `done`, its `result`, its attempt `done` with the time it took, and the event `job.done`.
20. An accept step that throws `Refusal`: the job is still `leased`, its attempt still `running`, and nothing the step wrote is there.
21. The lease runs out while the validators run (the validator advances the clock and calls `expire`): the refusal of §6.2.8, step 6.
22. A report that arrives after its lease ran out is refused.
23. `complete` and `fail` on a to-do: the refusal that names `job done`.
24. Cancel: a queued job at once; a leased job gets `cancelRequested` and stays `leased`; then `fail`, `complete` and `expire` each make it `cancelled`; a done job is refused.
25. The cascade: a cancelled parent takes its queued children, marks its leased ones, and leaves a done one.
26. Park: a queued job is parked and never leased; a leased job and a parked job are refused with their messages.
27. Retry: a failed job and a parked job are `queued` with `attempts = 0` and `availableAt = now`; a job in a backoff is ready at once; a tick is refused with the message about its run.
28. `openTodo`: `open`, never leased; the same `onceKey` twice gives the first job back; `finishTodo` makes it `done`, and a second call is refused.
29. `cancelRunJobs`: queued ticks are cancelled, leased ticks are marked, done ticks are untouched, and the number is right.
30. `onChange` is called once for a change that succeeded and not for a refusal; the returned function removes the listener.
31. `leaseMinutes` changed between two leases changes the second lease only.
32. Two queues on one ledger never hand one job to both.
33. A prompt with an emoji counts it as two characters.
34. The prompt of a handout is the whole prompt; a view has none.
35. Nothing was ever leased (`lastKind` is null) and a tick and a task are ready: the tick goes first.
36. `park` on a queued tick and on a failed tick: refused with the message of §6.2.10.
37. `openTodo` with `task` keeps its lines; without `task` the title is its one line.
38. `enqueue` with a path that is the standing instructions of the company: refused (§6.2.13).
39. A hundred ready ticks and one task: nothing was ever leased, so the first lease takes a tick and the second the task, whatever the ages; the task never waits behind more than one lease.

#### Against the scope text

The scope text of the brief and this document say different things in three places; this document holds.

- *A usage hook (an interface the usage area fills).* There is none. The queue writes `job_attempts` itself, in the transaction of the lease and of the end of the attempt (§6.11, D40); the usage area reads it.
- *Expose what the pipeline needs for the stage's limit, which starts when the tick is claimed.* A `job` stage has no limit at all in this contract (D8): waiting is not work, so nothing starts at the claim. What the pipeline reads of a tick is its status, its `attempts`, and the `startedAt` of its current attempt in `job_attempts`.
- *A validator registered by role id (an interface the roles area fills).* The registry is this area's (`createValidatorRegistry`). The composition root fills it from the modules; roles has no part in it.

### 7.4 timers

**Builder: timers. Step 2. Paths: `src/timers`, `test/timers`.**

#### Files

| File | What it holds |
|---|---|
| `src/timers/types.ts` | The declarations below |
| `src/timers/spec.ts` | `readSpec`, `nextAt`, `describeSpec`: the rules of §6.4.1 and §6.4.2 |
| `src/timers/timers.ts` | `createTimers`: the table, `set`, `check`, `runNow`, `start` |
| `src/timers/rows.ts` | The statements of the table `timers`, and `toRow`: a row as the areas see it, read as a spec is read |
| `src/timers/fire.ts` | Firing one timer: `following`, the moment after one that was due (§6.4.4), and `act`: the action under its savepoint, with its event |
| `src/timers/index.ts` | The exports |
| `test/timers/*.test.ts` | The tests |
| `test/timers/helpers/*.ts` | What the tests of the timers share, and the programs they start as other processes |

#### Declarations

```ts
// path: src/timers/types.ts
import type { Ctx } from "../core/index.ts";

export interface IntervalSpec {
  kind: "interval";
  everyMinutes: number;
}
export interface DailySpec {
  kind: "daily";
  /** "HH:MM", the machine's local time. */
  time: string;
}
export interface WeeklySpec {
  kind: "weekly";
  time: string;
  /** 0 to 6, Sunday = 0. */
  weekday: number;
}
export interface OneShotSpec {
  kind: "one-shot";
  /** ISO 8601; without a zone, the machine's local time. */
  at: string;
}
export type TimerSpec = IntervalSpec | DailySpec | WeeklySpec | OneShotSpec;

export interface TimerRow {
  id: string;
  title: string;
  spec: TimerSpec;
  enabled: boolean;
  nextRunAt: string | null;
  lastFiredAt: string | null;
  /** The instant of the moment that fired last: what makes it never twice. */
  lastFiredKey: string | null;
  lastError: string | null;
  updatedAt: string;
}

export type FireOutcome = { note: string } | { skipped: string };
export type FireResult = FireOutcome | { error: string };

export interface TimerFiring {
  id: string;
  /** The moment that was due; null for `runNow`. */
  dueAt: string | null;
  result: FireResult;
}

/** Synchronous: it writes only through the ledger, and it is called inside the transaction that spends the moment. */
export type TimerAction = (ctx: Ctx) => FireOutcome;

export interface TimerDefinition {
  /** ^[a-z][a-z0-9-]*(:[a-z0-9][a-z0-9-]*)*$ */
  id: string;
  title: string;
  /** The spec the timer starts with. */
  spec: TimerSpec;
  fire: TimerAction;
}

export interface TimerPatch {
  enabled?: boolean;
  spec?: TimerSpec;
}

export interface Timers {
  /** Makes the row when there is none: disabled, with the definition's spec. A row that is there keeps its spec. Throws ConfigError for an id twice. */
  register(definition: TimerDefinition): void;
  /** The registered timers, by id. */
  list(): TimerRow[];
  get(id: string): TimerRow | undefined;
  /** §6.4.6. One transaction. Throws ConfigError and Refusal (404). */
  set(id: string, patch: TimerPatch): TimerRow;
  /** §6.4.3. One transaction for all that is due. Returns what it did, oldest due first. */
  check(): TimerFiring[];
  /** Calls `check()` at once and then every `lookMs` (20000 unless given). Returns what stops it. */
  start(lookMs?: number): () => void;
  /** Runs the action now; the schedule does not move. Throws Refusal (404, 409). */
  runNow(id: string): TimerFiring;
  /** §6.4.2. */
  nextAt(spec: TimerSpec, after: number): number | null;
  /** Reads a spec from JSON. Throws ConfigError. */
  readSpec(value: unknown, where: string): TimerSpec;
  /** Called after a change that succeeded in this process: a `check` that fired, a `register` that made a row, a `set`, a `runNow` that fired. Returns what removes the listener. */
  onChange(listener: () => void): () => void;
}
```

#### Exports

```ts
// The exports of timers (src/timers/index.ts)
export type * from "./types.ts";

export const DEFAULT_TIMER_LOOK_MS: number;
export function describeSpec(spec: TimerSpec): string;
export function readSpec(value: unknown, where: string): TimerSpec;
export function nextAt(spec: TimerSpec, after: number): number | null;
export function createTimers(ctx: Ctx): Timers;
```

#### What timers calls

Foundation only. The routine and the schedules of the roles are definitions that other areas register (§7.5, §7.6).

#### The tests timers must have (`test/timers`)

1. `nextAt`: an interval adds its minutes; a daily is today while its time is ahead, else tomorrow; a weekly finds the next seven days; a one-shot in the past gives null.
2. `readSpec` refuses the field of another kind, `everyMinutes` out of range, a `time` that is not `HH:MM`, a `weekday` out of 0 to 6, a kind nobody knows and an `at` that cannot be read; each message names the field and the shape to give.
3. `register` makes a disabled row with the definition's spec and no next run; a second registration of the id throws; a row that is there keeps its spec.
4. `set` with `enabled: true` sets the next moment from now; `enabled: false` clears it; both write `timer.changed`.
5. `set` with a one-shot whose `at` has passed is refused.
6. `check` with nothing due fires nothing.
7. A due timer fires once: a second `check` at the same moment fires nothing.
8. Never twice across a restart: a second `Timers` on the same ledger does not fire the moment again.
9. Three days down: a daily timer fires once, and its next moment is after now.
10. No drift: an interval of 60 min checked 20 min late keeps the next moment at due plus 60 min.
11. The clock set back after a moment fired: nothing fires until a moment has passed again.
12. The clock set forward over a moment: it fires once.
13. An action that throws after it wrote a row: the row is not there, `lastError` holds the message, the event is `timer.failed`, and the moment is spent.
14. An action that returns `skipped`: the event is `timer.skipped`, and the moment is spent.
15. Two `Timers` on one ledger call `check` at the same moment: the action runs once.
16. `runNow` runs the action and leaves `nextRunAt`; an action that throws is refused with its message.
17. `start` fires what is due at once, then on the interval; what it returns stops it.
18. An unknown id in `set` and in `runNow`: `no timer {id}: the timers are …`.
19. A one-shot turns itself off after it fired.
20. `onChange`: the listener is called once after a `check` that fired something, and not when nothing did; what it returns removes it.

#### Against the scope text

The scope text of the brief asks for a due check on an interval, after a restart, and when a timer is added or changed. This document has the first two (§6.4.3: at the start, then every `lookMs`) and not the third: `register` and `set` write the next moment themselves, always ahead of now, so nothing can be due at a change. What the operator runs by hand is `runNow` (§6.4.6).

### 7.5 roles: the roles, the report protocol, delegation

**Builder: roles. Step 3. Paths: `src/roles`, `test/roles`.**

#### Files

| File | What it holds |
|---|---|
| `src/roles/types.ts` | The declarations below |
| `src/roles/config.ts` | `createRoles`: `roles.json` read and checked on every call (§6.5.4) |
| `src/roles/prompt.ts` | `buildTaskPrompt`, `buildTickPrompt`, `previousReport`, `hasAuthority`, `reportPath`, the caps |
| `src/roles/tasks.ts` | `createTask`, `roleTimers` |
| `src/roles/report.ts` | The report protocol: `createReportHandlers`, `reportProtocol` |
| `src/roles/index.ts` | The exports |
| `test/roles/*.test.ts` | The tests |

#### Declarations

```ts
// path: src/roles/types.ts
import type { Ctx } from "../core/index.ts";
import type { Job, JobView, TodoInput } from "../jobs/index.ts";
import type { TimerRow, TimerSpec } from "../timers/index.ts";

export interface RoleWrite {
  /** Relative to the root, forward slashes; may hold `<day>`, `<job>` and `<role>` (§6.5.4). */
  path: string;
  shape: string;
}

export interface Role {
  id: string;
  name: string;
  purpose: string;
  /** Relative to the root. Null when the role has none. */
  charter: string | null;
  /** Empty: every task of the role is given its text. */
  defaultTask: string[];
  /** The report first. */
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
  /** The roles the operator granted to this one (§6.10). */
  manages: string[];
  scheduleDefault: TimerSpec;
}

export interface Roles {
  /** Throws ConfigError when the file is wrong; an empty list when there is none. */
  list(): Role[];
  /** Throws Refusal (404): `no role "{id}": the roles are {list or "none"}`. */
  get(id: string): Role;
  /** Empty for a role nobody knows. */
  manages(managerId: string): string[];
  /** The roles that were granted this one. */
  managedBy(roleId: string): string[];
}

export type Authority = "apply" | "propose";

export interface TaskInput {
  role: string;
  /** The text of the task: its lines separated by line breaks, which §6.6.7 counts. The role's `defaultTask` when left out. */
  task?: string;
  title?: string;
  origin: "timer" | "operator" | "role" | "report";
  /** For a delegation (§6.10). */
  parent?: string;
  as?: string;
}

/** What a `job` stage of `pipeline.json` says (§6.5.5). */
export interface TickSpec {
  stage: string;
  title: string;
  authority: Authority;
  task: string[];
  reads: string[];
  notReads: string[];
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
}

export interface BuiltPrompt {
  prompt: string;
  /** The paths of `writes`, their placeholders filled. */
  writes: string[];
}

export interface ReportSection {
  job: Job;
  heading: string;
  /** After the heading, up to the next heading of any level, without empty lines at both ends. */
  lines: string[];
  text: string;
}

export interface ReportTools {
  ctx: Ctx;
  openTodo(input: TodoInput): Job;
  /** A task of a role, queued now, of origin "report": never a delegation (§6.9). */
  createTask(input: FollowUpInput): Job;
  /** `Queue.park` on a task. Throws its refusals (§6.2.10). */
  park(id: string): Job;
}

/** What a report handler may queue: the origin, the parent and the worker are not its to give. */
export type FollowUpInput = Omit<TaskInput, "origin" | "parent" | "as">;

export interface ReportSectionHandler {
  /** The text of an ATX heading, in any case. */
  heading: string;
  /** Synchronous, inside the transaction that accepts the report. Throws Refusal to refuse the report. */
  handle(section: ReportSection, tools: ReportTools): void;
}

export interface ReportHandlerRegistry {
  /** Throws ConfigError for a heading twice. */
  register(handler: ReportSectionHandler): void;
  headings(): string[];
}

/** A role as the page and the commands list it. */
export interface RoleView {
  id: string;
  name: string;
  purpose: string;
  charter: string | null;
  defaultTask: string[];
  manages: string[];
  managedBy: string[];
  /** Null when the role has no timer (it is not registered yet). */
  schedule: TimerRow | null;
  /** The tasks of the role that are queued, leased or parked. */
  queued: number;
  /** The newest task of the role, whatever its status. */
  lastTask: JobView | null;
}
```

#### Exports

```ts
// The exports of roles (src/roles/index.ts)
export type * from "./types.ts";

export function createRoles(ctx: Ctx): Roles;
/** The roles as the page and the commands list them (§6.19). */
export function roleViews(ctx: Ctx, queue: Queue, timers: Timers): RoleView[];
/** Fills `<day>`, `<job>` and `<role>` in a path; `at` is when the job was queued. */
export function reportPath(roleId: string, path: string, at: number, jobId: string): string;
/** §6.6.5: the newest done task of the role whose report is still there. */
export function previousReport(ctx: Ctx, roleId: string): string | null;
/** Whether a task's text has the word "apply", as a whole word, in any case. */
export function hasAuthority(taskLines: string[]): boolean;
/** §6.6. Throws Refusal (400) for a part over its cap, and ConfigError for a charter that is not there. */
export function buildTaskPrompt(ctx: Ctx, role: Role, job: { id: string; title: string; lines: string[]; parent: Job | null }): BuiltPrompt;
export function buildTickPrompt(ctx: Ctx, role: Role, tick: TickSpec, ids: { runId: string; jobId: string }): BuiltPrompt;
/** §6.10. One transaction. Throws ConfigError, and Refusal (400, 403, 404, 409). A task of a role that is not in the file is refused before anything is written, with the refusal of `Roles.get` (404); it is the same for `task add`, `POST /api/tasks`, `POST /api/roles/{id}/run` and the tool `createTask` of a handler. */
export function createTask(ctx: Ctx, queue: Queue, input: TaskInput): Job;
export function createReportHandlers(): ReportHandlerRegistry;
/** The accept step of the report protocol (§6.7): the to-dos of the lines, then the section handlers, whose tools go through the queue (§6.9). */
export function reportProtocol(handlers: ReportHandlerRegistry, queue: Queue): AcceptStep;
/** One timer a role (§6.4.7). */
export function roleTimers(ctx: Ctx, roles: Roles, queue: Queue): TimerDefinition[];
```

**The title of a task** when none is given: the default task, `<role name> — <day>`; a text, its first line, cut at 80 characters with `…`.

#### What roles calls

Foundation; jobs (`Queue`: `enqueue`, `get`, `openTodo`, `park`; `AcceptStep`, `TodoInput`); timers (`TimerDefinition`, `TimerSpec`).

#### The tests roles must have (`test/roles`)

1. No `roles.json`: no roles.
2. A role that lacks a field, has a field nobody knows, an id twice, an id of the wrong shape, a `charter` that is not a plain path, a report path without `<job>`, a `manages` that names a missing role or itself, and a `scheduleDefault` of the wrong shape: each with `roles[i]`, the field and what to give.
3. `get` of a role nobody knows: 404, `no role "{id}": the roles are {list or "none"}`; the same refusal for `createTask` of a role that is not in the file.
4. The prompt of a task has the ten sections of §6.6.2 in their order, with the exact texts.
5. A role without a charter: the line that says so, and `Whatever the task names.`
6. A role with a previous report: the line names it; one without: no line.
7. No standing instructions: no line; with the file: the line names it.
8. A task whose text has `apply`, and one without: the two authority rules.
9. A manager: the line of the grant; a role that manages nothing: no line.
10. A delegated task: the line that names the manager and the parent.
11. Memory: a role's first task has no previous report; after a done task whose report is there, the next names it; the report deleted, it is not named; a failed task is not memory.
12. The caps: a task text too long, a whole prompt too long: two refusals with their numbers.
13. A charter whose file is not there: `ConfigError` names it.
14. `reportPath`: `<day>` is the local day of the queueing, `<job>` the id, `<role>` the role.
15. The title of a task with none given: `<name> — <day>` for the default task; the first line cut at 80 characters for a text.
16. `createTask` for a role without a default task and without a text: the refusal that says to give the task.
17. The report protocol: a line `Needs the operator: X` opens one to-do with its title, its parent, its origin and its note; with a list marker and in bold; in any case.
18. A line with nothing after the colon opens nothing; no such line, no to-do.
19. The same title twice in one report opens one to-do.
20. A section handler: a report with the heading calls it with the lines to the next heading; without the heading it is not called.
21. A handler that throws `Refusal`: the report is refused with `section "{heading}": …` before its message, its status kept, and nothing was written; a refusal of a tool that the handler lets through refuses the report the same way, and the job stays `leased`.
22. Two handlers for one heading: refused.
23. Delegation: a manager may queue a task for a role it manages; the prompt of the task names the parent.
24. Delegation refused: a role it does not manage (403, with what it manages); a parent the worker does not hold (409); a parent that is not leased; a parent with `cancelRequested`; `parent` without `as` (400).
25. Without `parent` nothing is checked.
26. The role timer: a role with a default task gets a task of origin `timer`; a role with a task queued, leased or parked is skipped; a role without a default task is skipped.
27. A role's list over its cap (`rules` with 31 lines): refused when `roles.json` is read, with `roles[{i}].rules` and the numbers.
28. The tools of a handler (§6.9): `createTask` queues a task of origin `report` with the prompt of a task; `park` parks it; a handler that refuses the report leaves nothing of what it queued.
29. `roles.json` with `<run>` in a write path, and with a placeholder in a line of text: refused with the messages of §6.5.4; `<day>`, `<job>` and `<role>` in a line of text are refused too.
30. A `writes` path that is `paths.instructions`: refused when `roles.json` is read (§6.5.4).

#### Against the scope text

The scope text of the brief and this document say different things in five places; this document holds.

- *The builder refuses, or trims, a prompt over a size cap.* It refuses (§6.6.7). Nothing of a prompt is ever cut but a title.
- *The operator grants roles to a manager role (a persisted, operator-only action).* The grant is the `manages` field of `roles.json`, changed by hand (§6.10, D23). There is no command, and nothing of it is persisted in the ledger.
- *Every charter present.* A `charter` that is given must be there; `charter: null` is a role without one (§6.5.4).
- *A bounded prompt with these sections and no others: charter path, task lines, what to read, what not to read, exact files to write, rules, exact commands, the report command.* All are there: the charter path is a where line, and the report command is the last of the exact commands. The prompt has three more, which no worker can do without: a title, an opening line, and `## How to report`, which says what the report command checks and which line becomes a to-do (§6.6.2).
- *A manager's task lines are built from the roles it manages.* A manager's task lines are its own, like any role's. What the roles it manages add is one where line, which names the grant and the command to delegate with (§6.6.3, line 7).

### 7.6 pipeline: the run pipeline

**Builder: pipeline. Step 4. Paths: `src/pipeline`, `test/pipeline`.**

#### Files

| File | What it holds |
|---|---|
| `src/pipeline/types.ts` | The declarations below |
| `src/pipeline/config.ts` | `loadPipelines`: `pipeline.json` read and checked (§6.5.5), with the rule of the external steps when the steps are given (§6.3.11) |
| `src/pipeline/runs.ts` | `startRun`, `cancelRun`, `continueRun`, `rejectRun`, `retryRun`, `getRun`, `listRuns`, `stagesOf`, `stageLog` |
| `src/pipeline/rows.ts` | The tables `runs` and `stages`: the columns, a row as the areas see it, the statements the transitions are made of, what is watched in a tick; `commit`, the door of every change, with the listeners of `onChange`; what an error says, and when a change is looked at again |
| `src/pipeline/control.ts` | `StageControl`, `runCommand`, `StageHalt` |
| `src/pipeline/tick.ts` | A stage of kind `job` from start to end: its tick made, watched and ended (§6.3.2) |
| `src/pipeline/stage.ts` | One run driven stage by stage: what the kinds of stage share, a `step` and an `operator` stage (§6.3.8, §6.3.11) |
| `src/pipeline/transitions.ts` | The transitions of a run (R1–R10) and of a stage (S2–S12), each made one way in the transaction of its caller, the row first and its event after (§6.3.3, §6.3.4) |
| `src/pipeline/engine.ts` | `createEngine`, `createStepRegistry`, `createHookRegistry`: the claim, the loop, the heartbeat, the recovery; it calls the hooks of hooks.ts at the end of a look |
| `src/pipeline/hooks.ts` | The hooks, called from the event log at the end of a look (§6.3.12) |
| `src/pipeline/routine.ts` | `routineTimer` |
| `src/pipeline/index.ts` | The exports |
| `test/pipeline/*.test.ts` | The tests |

#### Declarations

```ts
// path: src/pipeline/types.ts
import type { ChildProcess } from "node:child_process";
import type { Ctx } from "../core/index.ts";
import type { Queue } from "../jobs/index.ts";
import type { RoleWrite } from "../roles/index.ts";

export type RunStatus = "queued" | "running" | "waiting" | "done" | "failed" | "rejected" | "cancelled";
export type RunOrigin = "operator" | "timer";
export type StageKind = "job" | "step" | "operator";
export type StageStatus = "pending" | "running" | "waiting" | "done" | "failed" | "rejected" | "skipped" | "cancelled";

export interface Run {
  id: string;
  pipeline: string;
  status: RunStatus;
  origin: RunOrigin;
  createdAt: string;
  /** Set when the run is first claimed. */
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  /** The pid of the process that follows the run; null when it does not run. */
  owner: number | null;
  heartbeatAt: string | null;
  /** The to-do a waiting run waits for. */
  waitingFor: string | null;
}

export interface Stage {
  runId: string;
  name: string;
  title: string;
  position: number;
  kind: StageKind;
  status: StageStatus;
  attempts: number;
  /** Of a step. */
  limitMinutes: number | null;
  /** The time a step ran, over its attempts. */
  activeMs: number;
  /** The time the stage waited for a tick. */
  waitedMs: number;
  startedAt: string | null;
  endedAt: string | null;
  error: string | null;
  /** The last 400 lines, joined with a line break. */
  log: string;
  /** The tick of a job stage; the to-do of an operator stage. */
  jobId: string | null;
}

export interface RunView extends Run {
  stages: StageView[];
}

/** `ms` is the time of the last attempt: `endedAt` less `startedAt`, or now less `startedAt` while the stage runs. Null when the stage never started. */
export interface StageView extends Omit<Stage, "log"> {
  logLines: string[];
  ms: number | null;
}

export interface JobStageDef {
  name: string;
  title: string;
  kind: "job";
  role: string;
  authority: "apply" | "propose";
  task: string[];
  reads: string[];
  notReads: string[];
  /** The placeholders of §6.5.4, `<run>` allowed. */
  writes: RoleWrite[];
  commands: string[];
  rules: string[];
}
export interface StepStageDef {
  name: string;
  title: string;
  kind: "step";
  uses: string;
  limitMinutes: number;
}
export interface OperatorStageDef {
  name: string;
  title: string;
  kind: "operator";
}
export type StageDef = JobStageDef | StepStageDef | OperatorStageDef;

export interface PipelineDef {
  id: string;
  title: string;
  stages: StageDef[];
}

export type StageHaltReason = "cancel" | "stop" | "timeout";

export interface RunCommandResult {
  /** Null when the child was stopped. */
  code: number | null;
  ms: number;
  stdoutTail: string;
  stderrTail: string;
}

export interface RunCommandOptions {
  cwd: string;
  /** `process.env` unless given. */
  env?: NodeJS.ProcessEnv;
  /** How many last lines of each stream are kept; 20 unless given. */
  tail?: number;
  /** node:child_process `spawn` unless a test gives a fake. The child is started with `windowsHide: true` and no shell. */
  spawn?: CommandSpawner;
}

/** What `runCommand` starts a child with: the signature of node:child_process `spawn` as it uses it. `runCommand` passes `windowsHide: true` and `shell: false` itself, so a fake sees them. */
export type CommandSpawner = (file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; windowsHide: true; shell: false }) => ChildProcess;

export interface StageControl {
  /** Throws `StageHalt` when a halt was asked, or when the limit of the step is exceeded. */
  check(): void;
  readonly stopping: boolean;
  halt(reason: StageHaltReason, message: string): void;
  /** Registers a child, so that a halt stops it by its handle. */
  child(child: ChildProcess): void;
  /** A sleep that ends early when a halt is asked. Throws `StageHalt`. */
  sleep(ms: number): Promise<void>;
}

export interface StepContext {
  ctx: Ctx;
  run: Run;
  stage: Stage;
  /** A line for the stage's log. */
  log(line: string): void;
  control: StageControl;
}

/** What a module registers: §6.3.11. */
export interface StageDefinition {
  /** "{module id}:{name}". */
  id: string;
  title: string;
  /** "internal" when it changes nothing outside the company folder; "external" when it does. */
  effect: "internal" | "external";
  run(ctx: StepContext): Promise<void> | void;
}

export interface HookContext {
  ctx: Ctx;
  run: Run;
}
export interface StageHookContext extends HookContext {
  stage: Stage;
}
/** §6.3.12: called by the engine from the event log, after the ledger write; one that throws changes nothing. */
export interface PipelineHooks {
  runStarted?(hook: HookContext): Promise<void> | void;
  stageStarted?(hook: StageHookContext): Promise<void> | void;
  stageEnded?(hook: StageHookContext): Promise<void> | void;
  runEnded?(hook: HookContext): Promise<void> | void;
}

export interface StepRegistry {
  /** Throws ConfigError for an id twice. */
  add(definition: StageDefinition): void;
  get(id: string): StageDefinition | undefined;
  ids(): string[];
}

/** Hooks with the id of the module that registered them; "app" for the composition root (§6.3.12). */
export interface OwnedHooks {
  owner: string;
  hooks: PipelineHooks;
}

export interface HookRegistry {
  /** In the order of registration. */
  add(owner: string, hooks: PipelineHooks): void;
  list(): OwnedHooks[];
}

export interface EngineOptions {
  queue: Queue;
  steps: StepRegistry;
  hooks: HookRegistry;
  /** 1000 unless given. */
  lookMs?: number;
  /** 10000 unless given. */
  heartbeatMs?: number;
  /** 600000 unless given. */
  staleMs?: number;
  pid?: number;
  /** Whether a pid is alive: `process.kill(pid, 0)` unless given. A test gives a fake. */
  alive?: (pid: number) => boolean;
  /** The engine's log; stderr unless given. */
  log?: (line: string) => void;
}

export interface Engine {
  /** Takes up what an earlier process left (R10), begins to follow runs, and resolves when the first look is done. Every later look at which it follows no run makes R10 again (§6.3.5). */
  start(): Promise<void>;
  /** A graceful stop (§6.3.5): resolves when no step runs here, or when 5 s have passed. A step that was told to stop and goes on keeps nobody waiting: its child is stopped by its handle all the same. */
  stop(): Promise<void>;
  /** Makes the next look come at once. */
  wake(): void;
  /** The runs this process follows: at most one. */
  following(): string[];
  /** Called after a change of a run or of a stage that succeeded in this process. A heartbeat and a line of the log are not a change: it is not called for them. Returns what removes the listener. */
  onChange(listener: () => void): () => void;
}
```

#### Exports

```ts
// The exports of pipeline (src/pipeline/index.ts)
export type * from "./types.ts";

export const DEFAULT_ENGINE_LOOK_MS: number;
export const DEFAULT_HEARTBEAT_MS: number;
export const DEFAULT_STALE_MS: number;
/** Thrown by `StageControl.check` and `StageControl.sleep` when the stage must stop. The class is in control.ts. */
export class StageHalt extends Error {
  readonly reason: StageHaltReason;
  constructor(reason: StageHaltReason, message: string);
}
/** Throws ConfigError. The rule of the external steps (§6.3.11) is checked only when `steps` is given. */
export function loadPipelines(ctx: Ctx, steps?: StepRegistry): PipelineDef[];
export function createStepRegistry(): StepRegistry;
export function createHookRegistry(): HookRegistry;
/** R1. One transaction. Throws ConfigError, and Refusal (400, 404). */
export function startRun(ctx: Ctx, input: { pipeline?: string; origin: RunOrigin }): Run;
/** R8, with `cancelRunJobs`. One transaction. Throws Refusal (404, 409). */
export function cancelRun(ctx: Ctx, queue: Queue, id: string): Run;
/** R6. One transaction. Throws Refusal (404, 409). */
export function continueRun(ctx: Ctx, queue: Queue, id: string): Run;
/** R7. One transaction. Throws Refusal (404, 409). */
export function rejectRun(ctx: Ctx, queue: Queue, id: string, note?: string): Run;
/** R9. One transaction. Throws Refusal (404, 409). */
export function retryRun(ctx: Ctx, id: string): Run;
export function getRun(ctx: Ctx, id: string): Run | undefined;
/** Newest first; 50 unless given. */
export function listRuns(ctx: Ctx, limit?: number): Run[];
export function stagesOf(ctx: Ctx, runId: string): Stage[];
export function runView(ctx: Ctx, run: Run): RunView;
/** Newest first; 50 unless given. */
export function runViews(ctx: Ctx, limit?: number): RunView[];
/** Every line of a stage's tail. Throws Refusal (404). */
export function stageLog(ctx: Ctx, runId: string, stage: string): string[];
/** Starts a child without a shell and without a window, keeps its last lines, stops it by its handle when the control halts, and throws `StageHalt`. */
export function runCommand(control: StageControl, file: string, args: string[], options: RunCommandOptions): Promise<RunCommandResult>;
export function createEngine(ctx: Ctx, options: EngineOptions): Engine;
/** §6.4.7. */
export function routineTimer(ctx: Ctx): TimerDefinition;
```

#### What pipeline calls

Foundation; jobs (`Queue`); timers (`TimerDefinition`); roles (`createRoles`, `buildTickPrompt`).

#### The tests pipeline must have (`test/pipeline`)

1. `pipeline.json` wrong: no pipelines, an id twice, a stage name twice, a field of another kind, a `limitMinutes` out of range: the messages name the pipeline and the stage. A `job` stage without `role`, with no line in `task`, with no path in `writes`, and a `step` without `limitMinutes`: `{where}: {field} is needed`. A `job` stage without `authority` is `propose`, and one without `reads`, `notReads`, `commands` or `rules` has them empty.
2. An `external` step before any `operator` stage: refused with the message of §6.3.11 when the steps are given, and accepted without them; after one: accepted.
3. `startRun`: the run is `queued`, with a `pending` row for each stage; the event is `run.queued`.
4. A second run while one is `running`: it is `queued` and not refused.
5. An unknown pipeline, and a `job` stage with a role that is not: the two refusals.
6. The engine claims one run at a time, the oldest first.
7. A run of two `job` stages: two ticks with the run, the stage, origin `pipeline`, and prompts that name the run; the ticks are done by a fake worker; the run is `done`.
8. A tick that fails for good: the stage fails with `job {id} failed: …`, the run fails, and the stages after it are `skipped`.
9. A stage whose tick is already `done` (a retried run) puts no new tick in the queue.
10. A stage whose tick is `leased` by a worker from before waits for it.
11. A restart: a run `running` with an owner that is dead is taken up, its `running` stage is `pending` with `interrupted`, the event is `run.resumed`, and the run goes on to `done`.
12. An owner alive and beating: the run is left alone.
13. A heartbeat older than `staleMs` with a live pid: the run is taken up, at the start of the engine and at the next look of an engine that is up and follows nothing.
14. A step that exceeds its limit: the stage fails with the message of §6.3.6, and `activeMs` is written.
15. A `job` stage that waits for its tick for hours, longer than any limit of a step (the clock is advanced), is not failed, and `waitedMs` is written.
16. A step that throws: the stage fails with the step's message.
17. A step that is not registered: the stage fails with the list.
18. An `operator` stage: a to-do is opened once, the stage is `waiting`, the run is `waiting`, and the engine starts the next queued run.
19. `continueRun`: the to-do is `done`, the stage is `done`, the run is `queued` and then goes on.
20. A to-do marked done by hand: the run continues within a look.
21. `rejectRun`: the stage is `rejected`, the rest `skipped`, the run `rejected`; a to-do cancelled by hand leads there too.
22. A retried run passes a gate it passed: the same to-do, none opened twice.
23. `cancelRun` on a running step: the row is written by the canceller at once, the step is halted within a look, and its child is stopped by its handle.
24. `cancelRun` on a waiting run and on a queued run; on a done run: refused.
25. `retryRun`: the failed stage and the skipped ones are `pending`, the run is `queued`, and a `job` stage gets a new tick; on a run that is not `failed`: refused.
26. A cancel from another process during a step: the engine halts it within a look and writes nothing more to the stage.
27. `Engine.stop()`: the step is halted, its child is stopped, and the run stays `running` with its owner; a new engine takes it up.
28. The heartbeat is written whenever the last is `heartbeatMs` old.
29. The log keeps the last 400 lines and has every line when the stage ends.
30. Hooks are called in the order of registration, on the four moments; one that throws writes `hook.failed` and changes nothing. A run cancelled by `cancelRun` from another context is hooked at the next look; the events written before `engine.start()` are not hooked.
31. `runCommand`: a child is started with `windowsHide: true` and no shell (seen through the options a fake spawn was given), its lines go to the log, and a halt stops it by its handle.
32. The routine timer: a run is queued; with a run queued or running, it is skipped.
33. A stage's `reads` with 41 lines: refused when `pipeline.json` is read, with `pipelines[{i}].stages[{j}].reads` and the numbers.
34. A run queued, then its pipeline refused with the steps (a step registered as `external` after the queueing): the engine fails it at its claim with the message of §6.3.11, every stage `skipped`, the event `run.failed`, and goes on to the next queued run. The same run cancelled before the look: the engine writes nothing and no event.
35. A tick cancelled by hand while its stage waits: the stage fails with `job {id} was cancelled: cancel the run to stop it`, the run fails, the stages after it are `skipped`; `retryRun` makes a new tick.
36. S2 of a stage that failed before: `attempts` is 2, `error` and `endedAt` are null, `startedAt` is the new start. `runView` gives `ms` from `startedAt` while the stage runs, and from `endedAt` after.
37. S7's event is `run.stage.done` with `continued by the operator`; S10, S11 and S12 write no event of their own.
38. A pipeline with `<run>` in a `task` line: refused with the message of §6.5.4; in `reads`: filled with the run's id in the prompt. A `writes` path that is `paths.instructions`: refused.
39. `Engine.onChange` is called once after a stage changed, and not for a refused call; a heartbeat and a line of the log do not call it; what it returns removes it.
40. Hooks of two owners are called in the order of registration; one that throws writes `hook {owner}.{name}: {message}`.
41. More than 500 events written while the engine did not look: every one is hooked, in the order of the log.

#### Against the scope text

The scope text of the brief and this document say different things in eight places; this document holds.

- *Each stage has its own time limit.* Only a stage of kind `step` has one, `limitMinutes` (§6.3.6). A `job` stage has none (D8), and an `operator` stage none.
- *Hooks (before, after, on failure).* There are four, and all are called after the transition, from the event log (§6.3.12): `runStarted`, `stageStarted`, `stageEnded`, `runEnded`. No hook runs before a stage, because a hook never changes what happens to a run; a stage's failure is an end like another (`stageEnded`).
- *Stage code is injected: stages are functions a company registers.* A stage is `job`, `step` or `operator` (§6.3.2). Only a `step` runs code that was registered (§6.3.11).
- *Liveness is visible: the run's state says what it waits for and since when.* `runs.waitingFor`, and the `jobId` and `startedAt` of its stage, say it (§6.3.5).
- *Each stage has its own time limit, a log tail, a heartbeat.* The log tail is the stage's (`stages.log`, §6.3.7). The heartbeat is the run's: the process that follows the run writes it on the run's row, while a step runs and while a stage waits for a tick (§6.3.5).
- *An owner (which worker or chat holds it).* The owner of a run is the pid of the process that follows it. No worker and no chat holds a run: a worker holds a job, the tick of one of its stages (§6.3.5).
- *An event for every transition.* Every transition of a run writes one. Of a stage, S1, S10, S11 and S12 write none of their own: the event of the run says it (§6.3.4).
- *A run resumes after a restart from the first stage that is not done.* From the first that is not settled, `done` or `skipped`: a gate the run passed stays passed (§6.3.5).

### 7.7 transports: the transports, the worker loop, the automation prompt

**Builder: transports. Step 4. Paths: `src/transports`, `test/transports`.**

#### Files

| File | What it holds |
|---|---|
| `src/transports/types.ts` | The declarations below |
| `src/transports/registry.ts` | `createTransportRegistry`, `createBridgeTransport`, the two settings sections |
| `src/transports/config.ts` | `loadTransports`: `transports.json` read and checked (§6.5.6) |
| `src/transports/headless.ts` | `createHeadlessTransport`: the loop of §6.12, which watches the queue and fills the free places; `DEFAULT_TRANSPORT_LOOK_MS`, `DEFAULT_LEASE_MARGIN_MS` |
| `src/transports/attempt.ts` | The attempt of one job of a headless transport: its prompt file, its child, and the ways the attempt ends (§6.12, steps 3 to 6) |
| `src/transports/child.ts` | `spawnChild`: a child started over node:child_process with no shell and no window, stopped by its handle; `Tail`: the last lines a child wrote |
| `src/transports/worker.ts` | `createWorkerSteps`: the worker loop of §6.13, the `workers` table |
| `src/transports/automation.ts` | `automationPrompt`: the file of §6.14 over the default text |
| `src/transports/index.ts` | The exports |
| `test/transports/*.test.ts` | The tests |
| `test/transports/helpers/*.ts` | What the tests of the transports share: the rig, the fake spawner and its child, the checkers of a step's answer, and the talker: a program the tests start as a real child |

#### Declarations

```ts
// path: src/transports/types.ts
import type { Ctx } from "../core/index.ts";
import type { JobHandout, Queue } from "../jobs/index.ts";

export interface TransportState {
  id: string;
  running: { jobId: string; attempt: number; pid: number | null; startedAt: string }[];
  lastExit: { jobId: string; code: number | null; at: string; tail: string } | null;
  lastError: string | null;
}

/** What a child looks like to a transport: node:child_process `ChildProcess` is one, and so is a test's fake. */
export interface SpawnedChild {
  readonly pid: number | null;
  /** Resolves when the child is gone. `code` is null when it was stopped. */
  readonly exited: Promise<{ code: number | null }>;
  /** Stops it by its handle. */
  kill(): void;
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Always true: the transport passes it, so that a child has no window, and a fake sees it. */
  windowsHide: true;
  /** Always false: the transport passes it, so that no shell reads the arguments. */
  shell: false;
}

/** node:child_process `spawn` unless a test gives a fake. It is called with `windowsHide: true` and `shell: false`, whatever it is. */
export type Spawner = (file: string, args: string[], options: SpawnOptions) => SpawnedChild;

export interface TransportDeps {
  ctx: Ctx;
  queue: Queue;
  /** node:child_process `spawn` unless a test gives a fake. */
  spawn?: Spawner;
  /** What a child is given beside the `env` of its transport: `process.env` unless the composition root gives one. */
  env?: NodeJS.ProcessEnv;
  /** A sleep a test makes at once; `setTimeout` unless given. */
  sleep?(ms: number): Promise<void>;
  /** 1000 unless given. */
  lookMs?: number;
  /** 10000 unless given: a child is stopped this long before the lease ends. */
  marginMs?: number;
  /** The transport's log; stderr unless given. */
  log?(line: string): void;
}

export interface TransportHandle {
  readonly id: string;
  state(): TransportState;
  /** Stops every child by its handle, ends its attempt, and resolves when none is left. */
  stop(): Promise<void>;
}

export interface TransportDefinition {
  /** ^[a-z][a-z0-9-]*$ */
  id: string;
  title: string;
  start(deps: TransportDeps): TransportHandle;
}

export interface TransportRegistry {
  /** Throws ConfigError for an id twice and for an id of the wrong shape. */
  add(definition: TransportDefinition): void;
  get(id: string): TransportDefinition | undefined;
  ids(): string[];
}

/** One entry of transports.json (§6.5.6). */
export interface HeadlessConfig {
  id: string;
  title: string;
  command: string[];
  concurrency: number;
  cwd: string;
  env: Record<string, string>;
}

export interface WorkerOptions {
  /** The worker's name. */
  as: string;
  role?: string;
  maxJobs?: number;
  maxMinutes?: number;
}

export type WorkerStopReason = "stopped-by-operator" | "sitting-limit" | "queue-empty";
export type WorkerStep =
  | { ok: true; stop: false; job: JobHandout }
  | { ok: true; stop: true; reason: WorkerStopReason };

export interface WorkerView {
  name: string;
  lastVisitAt: string | null;
  sitting: { startedAt: string; jobsTaken: number } | null;
  /** The ids of the jobs the name holds. */
  holding: string[];
}

export interface WorkerSteps {
  /** §6.13. One transaction. Throws Refusal (400) when `as` is empty. */
  step(options: WorkerOptions): WorkerStep;
  /** Sets the stop flag of one worker, or of every worker the ledger knows. Returns their names. */
  stop(name?: string): string[];
  /** Notes a visit of a worker (§6.13): what `tick next`, `POST /api/jobs/next` and `POST /api/jobs/{id}/lease` call before they lease. Opens no sitting. Throws Refusal (400) when `as` is empty. */
  visit(as: string): void;
  list(): WorkerView[];
}
```

#### Exports

```ts
// The exports of transports (src/transports/index.ts)
export type * from "./types.ts";

export const DEFAULT_TRANSPORT_LOOK_MS: number;
export const DEFAULT_LEASE_MARGIN_MS: number;
/** The text of §6.14, for a company without the file. */
export const DEFAULT_AUTOMATION_PROMPT: string;
/** The section "transport" of §6.23; its `validate` refuses an id that `isRegistered` does not know, at a write alone. */
export function transportSettings(isRegistered: (id: string) => boolean): SettingsSection;
/** The section "worker" of §6.23. */
export const WORKER_SETTINGS: SettingsSection;
export function createTransportRegistry(): TransportRegistry;
export function createBridgeTransport(): TransportDefinition;
/** Throws ConfigError. */
export function loadTransports(ctx: Ctx): HeadlessConfig[];
export function createHeadlessTransport(config: HeadlessConfig): TransportDefinition;
export function createWorkerSteps(ctx: Ctx, queue: Queue): WorkerSteps;
/** Throws ConfigError. */
export function automationPrompt(ctx: Ctx, worker?: string): string;
```

**The fake worker program** of the tests is the shared one (§7.1, `test/core/helpers/fake-worker.ts`). The `command` of a headless transport in a test is `{node}`, that file, `--prompt-file`, `{promptFile}`, `--log`, and a file of the temporary folder.

#### What transports calls

Foundation; jobs (`Queue`). No transport is called by the pipeline: it watches the queue.

#### The tests transports must have (`test/transports`)

1. `bridge`: `start` resolves, `state` has no child and no exit, `stop` resolves.
2. The registry: three definitions, `get`, `ids`; an id twice and an id of the wrong shape are refused.
3. `transports.json` wrong: no `transports`, a `command` that is empty, an unknown field, a `concurrency` out of range, a `.cmd` program, an unknown `{word}`: the messages name the transport and the field.
4. No `transports.json`: no headless transport.
5. A ready job is leased within a look as a worker named by the transport; the prompt file holds the whole prompt; the child was started in `cwd` with `env`, and with `windowsHide: true` and no shell (seen through the fake spawner's arguments).
6. The child writes the report and exits 0 without reporting: the transport reports for it, and the job is `done`.
7. The child reports for itself (the fake calls `queue.complete`): the transport leaves the job alone.
8. The child exits with another code: the attempt is failed with the code and the last lines in the message; the attempt's outcome is `failed`.
9. The child runs until 10 s before the lease ends: it is stopped by its handle, and the attempt is failed with the message about the lease.
10. `concurrency: 2`: two children at once, the third when one is gone.
11. A tick and a task ready: through the transport they alternate.
12. `stop()`: every child is stopped by its handle, every attempt is failed with `the server stopped during the job`, and the promise resolves when none is left.
13. A leftover: a job leased under the transport's id with no child is failed at the start with `the server stopped during the job`.
14. A job cancelled while its child runs: the child is stopped within a look, and the job ends `cancelled`.
15. The placeholders: `{node}`, `{root}`, `{promptFile}`, `{prompt}` and `{job}` are filled in the arguments.
16. `state()`: `running` while a child runs; `lastExit` after; `lastError` after a failure.
17. The worker loop, stop by the operator: `worker stop --as ann`, then `step({ as: "ann" })` says `stopped-by-operator` once, and the next call works again.
18. `worker stop` with no name stops every known worker and names them.
19. The sitting limit by jobs: with `maxJobs: 2`, the third call says `sitting-limit`; the call after it takes a new job.
20. The sitting limit by minutes: with `maxMinutes: 30`, a call 30 min later says `sitting-limit`.
21. `queue-empty` when nothing is ready; a to-do is never handed out.
22. A worker that holds a job gets the same job again, with no new lease and no new attempt.
23. A worker that holds a job whose lease ran out is not handed it back.
24. `as` empty: refused.
25. `--role` keeps to that role.
26. `automationPrompt`: no file gives the text of §6.14; a file gives its text; `{{worker}}`, `{{company}}`, `{{root}}`, `{{workerCommand}}` and `{{cli}}` are filled; `--as` names the worker; an unknown `{{word}}` is refused.
27. The sections: `transportSettings` refuses an unknown transport at a `changeSettings`, and `readSettings` gives a stored id that is not registered any more as it is; `WORKER_SETTINGS` has its three fields with their ranges.
28. `visit` writes `workers.lastVisitAt` and opens no sitting; `as` empty is refused.
29. A transport whose deps have no `spawn` starts its children with node:child_process `spawn`: seen with the fake worker program, which writes the report and makes the job `done`.
30. The `env` of the deps reaches the child under the `env` of the transport.

#### Against the scope text

The scope text of the brief and this document say different things in four places; this document holds. A fifth sentence of it says where the fake command of its tests is.

- *The worker loop tells a session when to stop: nothing left, lease lost, shutdown requested.* The reasons are three, and named (§6.13): `queue-empty`, `sitting-limit` and `stopped-by-operator`. A lease that ran out is not one: the loop simply does not hand that job out again (§6.13, step 3), and the session's next call hands another job or says `queue-empty`. A shutdown of the server is not one either: every command works on the ledger with or without the server (D1), so a session goes on working.
- *A headless command line with output caps, its last JSON line read as the report.* The report is a file, checked by `complete` before anything is accepted (§6.2.8). What the child writes is kept, its last 20 lines, for the message of a failure (§6.12); nothing is read from it as a report.
- *'tick next --as <name>': the strings come from company config through the roles area.* They come from company config, and foundation fills them (`fillCommand`, §6.5.3). The prompt builder of roles alone puts them in a prompt (§6.6); transports asks for none.
- *'automation print': the text of the automation prompt, assembled from company config.* It is not assembled. It is the text of `automation.md` of the company, with five placeholders filled, or the text of the kernel when the file is not there (§6.14).
- *Test the headless transport with a fake command.* It is the shared fake worker program (§7.1).

### 7.8 health: health and doctor

**Builder: health. Step 4. Paths: `src/health`, `test/health`.**

#### Files

| File | What it holds |
|---|---|
| `src/health/types.ts` | The declarations below |
| `src/health/codes.ts` | `HEALTH_CODES`: the table of §6.20 as data |
| `src/health/reads.ts` | What health reads of the ledger: one statement a question (`jobs`, `job_attempts`, `runs`, `stages`, `timers`, `workers` and the roles file); nothing written |
| `src/health/findings.ts` | The finding of every code `assessHealth` makes: the message and the fix of §6.20, and the rule of a job nobody comes for, which the sweep shares |
| `src/health/assess.ts` | `assessHealth`: the reading put together: the config files, the findings in the order of the codes, the checks of the modules, the document |
| `src/health/server.ts` | `serverFinding`: the probe of the port |
| `src/health/sweep.ts` | `createHealthSweep`: the sweep of the server (§6.20) |
| `src/health/index.ts` | The exports |
| `test/health/*.test.ts` | The tests |

#### Declarations

```ts
// path: src/health/types.ts
import type { Ctx } from "../core/index.ts";
import type { Job } from "../jobs/index.ts";

export type Severity = "problem" | "warning" | "info";

export interface Finding {
  code: string;
  severity: Severity;
  message: string;
  fix: string;
}

/** What health needs to know of the transport in force. A transport's `TransportState` is one. */
export interface TransportReport {
  id: string;
  lastExit: { jobId: string; code: number | null; at: string; tail: string } | null;
  lastError: string | null;
}

export interface Health {
  /** "problem" with a problem, else "warning" with a warning, else "ok". */
  status: "ok" | "warning" | "problem";
  /** The problems first, then the warnings, then the informations; in the order of the codes. */
  findings: Finding[];
  /** Null when no server runs here. */
  transport: TransportReport | null;
  queue: {
    ready: number;
    leased: number;
    parked: number;
    oldestReady: { id: string; title: string; waitedMinutes: number } | null;
  };
  workers: { known: number; lastVisitAt: string | null };
  runs: { queued: number; running: number; waiting: number };
  timers: { due: number; errored: number };
}

/** A config file health reads: `read` throws ConfigError when the file is wrong. */
export interface ConfigReader {
  /** The path as a message shows it. */
  file: string;
  read(ctx: Ctx): void;
}

export interface HealthInput {
  /** `worker.idleMinutes` of the settings. */
  idleMinutes: number;
  /** The id of the transport in force (`transport.id` of the settings); null when there is none. */
  transportId: string | null;
  /** The ids of every transport that is registered, `bridge` first. */
  registeredTransports: string[];
  /** The state of the transport in force; null when no server runs here. */
  transport: TransportReport | null;
  /** The ids of the runs the server here follows: their owner is alive. */
  following: string[];
  /** The roles that have a validator of their own. */
  validated: string[];
  /** The config files to read (§6.20). */
  configs: ConfigReader[];
  /** How old a heartbeat makes the owner of a run gone (§6.3.5): the `staleMs` of the engine. */
  staleMs: number;
  /** Whether a pid is alive: `process.kill(pid, 0)` unless a test gives a fake. */
  alive?: (pid: number) => boolean;
}

/** What a module adds to health (§6.15). */
export interface HealthCheck {
  /** Unique among the checks, and never one of the kernel's. */
  code: string;
  severity: Severity;
  /** The message and the fix of a finding, for each thing that is wrong. */
  run(ctx: Ctx): { message: string; fix: string }[];
}

export interface HealthSweep {
  /** §6.20: ends the leases that ran out (`queue.expire()`), then opens the to-do when nobody came. Returns the to-do, or undefined. */
  sweep(): Job | undefined;
  /** Calls `sweep` at once and then every `intervalMs` (30000 unless given). Returns what stops it. */
  start(intervalMs?: number): () => void;
}
```

#### Exports

```ts
// The exports of health (src/health/index.ts)
export type * from "./types.ts";

/** Every code of §6.20, in its order. */
export const HEALTH_CODES: { code: string; severity: Severity; doctorOnly: boolean }[];
/** Never throws for a wrong config file: that is the finding "config.invalid". */
export function assessHealth(ctx: Ctx, input: HealthInput, checks?: readonly HealthCheck[]): Health;
/** What the probe of the port turned into: `answer` is the JSON that answered, or null when nothing did. */
export function serverFinding(ctx: Ctx, port: number, answer: unknown): Finding | null;
export function createHealthSweep(ctx: Ctx, queue: Queue, options: { idleMinutes: () => number }): HealthSweep;
```

`assessHealth` reads `pipeline.json` and `transports.json` through `input.configs`, because pipeline and transports are of its own step. The composition root gives it `loadPipelines` and `loadTransports`. For the same reason health knows the transport in force, the transports registered and whether the owner of a run is alive only through `HealthInput`: `transportId`, `registeredTransports`, `staleMs` and `alive` (§7.13).

#### What health calls

Foundation; the tables of §6.1 through `query`; jobs for the type `Job` and the `Queue` of the sweep. Nothing of pipeline, of transports or of usage, which are of its own step: what it needs of them comes in `HealthInput`.

#### The tests health must have (`test/health`)

1. An empty company and an empty queue: `status` is `ok` and there are no findings.
2. A ready job that waited half of `idleMinutes`: `worker.overdue`, a warning, with the minutes in its message.
3. A ready job that waited `idleMinutes` with no visit since: `worker.absent`, a problem, with the command to run in its fix.
4. The same with a visit after the job became ready: no `worker.absent`.
5. The sweep opens the to-do, with its title, its note, its parent and its `onceKey`; a second sweep opens nothing.
6. A leased job whose lease ran out a minute ago: `job.stuck`.
7. A run `running` with a dead owner and nothing followed here: `run.ownerless`; a live owner: nothing; a heartbeat older than `staleMs` with a live pid: `run.ownerless`; a run in `following`: nothing.
8. A run `waiting`: `run.waiting`, an information, with the stage.
9. A task `failed`: `job.failed`; the newest run `failed`: `run.failed`.
10. A timer with a `lastError`: `timer.error`.
11. A transport id that is registered nowhere: `transport.unknown`, with the registered ones in its message; `transportId` null: nothing.
12. A transport whose last child exited with another code: `transport.failed`.
13. A `company.json` that is wrong, a `pipeline.json` that is wrong (through a `ConfigReader`): `config.invalid`, with the file's message.
14. A role without a validator: `role.no-validator`.
15. Three open to-dos: `todo.open` with the count and the oldest.
16. The order: the problems, the warnings, the informations; a code at most once, naming the oldest.
17. A finding of a module's check comes last, with the severity of the check.
18. `serverFinding`: nothing answered, `server.absent`; this company answered, nothing; another company, and another program, `server.foreign`.
19. `status` is `problem` with a problem and a warning, `warning` with a warning alone, `ok` with an information alone.
20. `HEALTH_CODES` has the seventeen codes of §6.20, in its order.
21. An attempt that ended `lease-expired` in the last hour: `job.lease-lost`; one older: nothing.
22. The sweep ends a lease that ran out first: after `sweep()` the job is back in the queue with its backoff and its attempt is `lease-expired`, before any to-do is looked for.

#### Against the scope text

The scope text of the brief and this document agree on what health is. One sentence of it needs its exact meaning here: *sources register themselves through an interface, so this area imports nothing from the other areas of its step*. The interface is `HealthInput` with its `ConfigReader` (§6.20). The composition root gives the readers of `pipeline.json` and of `transports.json`, the id of the transport in force with the ids registered, and `staleMs` with `alive` of the engine. Health imports foundation and jobs only.

### 7.9 usage: the usage per job

**Builder: usage. Step 4. Paths: `src/usage`, `test/usage`.**

#### Files

| File | What it holds |
|---|---|
| `src/usage/types.ts` | The declarations below |
| `src/usage/usage.ts` | `usageRows`, `usageSummary` |
| `src/usage/index.ts` | The exports |
| `test/usage/*.test.ts` | The tests |
| `test/usage/helpers/rig.ts` | The rig of the usage's tests: a company in a temporary folder with the real queue on it, the jobs a test puts in it, rows written by hand where a test needs more than a queue makes in the time of a test, and sums added up by hand |

#### Declarations

```ts
// path: src/usage/types.ts
import type { AttemptOutcome, JobKind } from "../jobs/index.ts";

export interface UsageFilter {
  /** Only the attempts that ended at or after this moment. */
  since?: string;
  /** Only the attempts of this job. */
  jobId?: string;
  role?: string;
  worker?: string;
  kind?: JobKind;
  /** 500 unless given. */
  limit?: number;
}

/** One attempt of a job, with what the job was. */
export interface UsageRow {
  jobId: string;
  kind: JobKind;
  role: string | null;
  worker: string;
  attempt: number;
  promptChars: number | null;
  startedAt: string;
  endedAt: string | null;
  /** Null while the attempt runs. */
  wallMs: number | null;
  outcome: AttemptOutcome;
  error: string | null;
}

export interface UsageSum {
  attempts: number;
  /** The prompt's characters, once for each attempt: what each attempt cost to read. */
  promptChars: number;
  /** Of the attempts that ended. */
  wallMs: number;
  byOutcome: Record<AttemptOutcome, number>;
}

export interface UsageGroup extends UsageSum {
  /** A role id, a worker name, or a local day (`YYYY-MM-DD`). */
  key: string;
}

export interface UsageSummary extends UsageSum {
  /** At most 50 each, the most used first. */
  byRole: UsageGroup[];
  byWorker: UsageGroup[];
  byDay: UsageGroup[];
}
```

#### Exports

```ts
// The exports of usage (src/usage/index.ts)
export type * from "./types.ts";

/** The rows of the attempts, newest first. Throws Refusal (400) for a `since` that is not a moment as the ledger keeps it. */
export function usageRows(ctx: Ctx, filter?: UsageFilter): UsageRow[];
/** Their sums; `days` is 7 unless given. Throws Refusal (400) for a `since` that is not a moment as the ledger keeps it, and for a `days` that is not a whole number from 0 to 100000000. */
export function usageSummary(ctx: Ctx, filter?: UsageFilter & { days?: number }): UsageSummary;
```

#### What usage calls

Foundation only. It reads `job_attempts` and `jobs`; it writes nothing. The queue writes the rows (§6.11).

#### The tests usage must have (`test/usage`)

1. An empty ledger: no rows; a summary of zeros.
2. One attempt that ended well: one row with the job's kind, role, worker and `promptChars`, and its `wallMs`.
3. Three attempts of one job: three rows, in the order of the attempts, with their outcomes.
4. An attempt that runs: `endedAt` and `wallMs` null, `outcome` `running`.
5. A to-do has no rows.
6. `since` keeps the attempts that ended after the moment.
7. `role`, `worker`, `kind` and `jobId` keep their own.
8. The sums: `attempts`, `promptChars` counted once an attempt, `wallMs` of the attempts that ended, and `byOutcome`.
9. `byRole`, `byWorker` and `byDay` group the same; a day is the local day of `startedAt`.
10. `days: 1` sums one day.

#### Against the scope text

The scope text of the brief and this document say different things in two places; this document holds.

- *Written through the hook the queue calls.* There is no hook. The queue writes `job_attempts` itself (§6.11, D40); this area reads it and writes nothing. So a usage write can never be in the way of a job: there is none.
- *Queries by job, by role and by day.* They are there: `jobId` in `UsageFilter`, `--job {id}` on the command line and `job={id}` on `/api/usage` (§6.18, §6.16).

### 7.10 http: the loopback server

**Builder: http. Step 5. Paths: `src/http`, `test/http`.**

#### Files

| File | What it holds |
|---|---|
| `src/http/types.ts` | The declarations below |
| `src/http/security.ts` | The host check, the token, the body, the headers (§6.17) |
| `src/http/static.ts` | The page, its files, the media with one range |
| `src/http/stream.ts` | The live stream |
| `src/http/state.ts` | `buildState`: the kernel's keys, then the slices, then the cards |
| `src/http/handlers.ts` | What the handler of a row is given, and how the fields of a body and of a query are read |
| `src/http/reading.ts` | The rows of §6.16 that read: state, health, events, jobs, runs, roles, timers, settings, usage and the drawer |
| `src/http/jobs.ts` | The rows of §6.16 that change the queue: take a job, report one, cancel, park, retry, a task, a to-do, Run now |
| `src/http/controls.ts` | The rows of §6.16 that change a run, a timer or the settings, and the row that stops the server |
| `src/http/routes.ts` | `ROUTES`, the finding of a row for a request, and the reading of the routes a module adds |
| `src/http/server.ts` | `createHttp`: the server, the dispatch, the errors |
| `src/http/index.ts` | The exports |
| `test/http/*.test.ts` | The tests |
| `test/http/helpers/*.ts` | The rig of the tests: a company with a clock the test moves and a server on any free port, the rows a test puts in the ledger, and one open stream |

#### Declarations

```ts
// path: src/http/types.ts
import type { Ctx, EventRow, Settings, SettingsSection } from "../core/index.ts";
import type { Health } from "../health/index.ts";
import type { JobView, Queue } from "../jobs/index.ts";
import type { RunView } from "../pipeline/index.ts";
import type { RoleView } from "../roles/index.ts";
import type { TimerRow, Timers } from "../timers/index.ts";
import type { TransportState, WorkerView } from "../transports/index.ts";
import type { UsageSummary } from "../usage/index.ts";

/** HTML built with the kernel's `html` tag or `raw` (§7.12): the only text a card may put on the page. */
export type Html = string & { readonly kind: "html" };

export interface StateDocument {
  now: string;
  app: { pid: number; startedAt: string; uptimeSeconds: number; root: string; version: string };
  company: { name: string };
  settings: Settings;
  health: Health;
  /** At most 200: the open ones first in the order of the board (§6.19); then the ended, newest first. */
  jobs: JobView[];
  /** At most 50, newest first, each with its stages. */
  runs: RunView[];
  roles: RoleView[];
  timers: TimerRow[];
  transport: TransportState;
  workers: WorkerView[];
  /** At most 200, newest first. */
  events: EventRow[];
  /** The main cards, in the order they render, with their HTML. */
  cards: { id: string; title: string; order: number; html: string }[];
  /** Then one key for every registered slice. */
  [slice: string]: unknown;
}

export interface Route {
  method: "GET" | "POST";
  /** An exact path under /api/ that no kernel route uses. */
  path: string;
  /** Returns the body of an ok answer, or throws Refusal or ConfigError. */
  handle(request: RequestInput): Promise<unknown> | unknown;
}

export interface RequestInput {
  ctx: Ctx;
  /** The JSON object of the body; `{}` for a GET and for an empty body. */
  body: Record<string, unknown>;
  query: URLSearchParams;
}

/** One line of the route table (§6.16): what the docs test reads. */
export interface RouteDef {
  method: "GET" | "POST";
  path: string;
  body: string;
  response: string;
  token: boolean;
}

export interface StateSlice {
  /** ^[a-z][a-z0-9-]*$; unique; never a key of the kernel (§6.19). */
  id: string;
  read(ctx: SliceContext): unknown;
}

export interface SliceContext {
  ctx: Ctx;
  /** The kernel's keys, built before the slices. */
  state: Readonly<Record<string, unknown>>;
}

export interface MainCard {
  slot: "main";
  /** ^[a-z][a-z0-9-]*$; unique. */
  id: string;
  title: string;
  /** Cards render in ascending order, then by id. */
  order: number;
  render(ctx: CardContext): Html;
}

export interface DrawerCard {
  slot: "drawer";
  /** What it draws: "job", "run", "event", "role" or "timer" for the kernel. Unique. */
  kind: string;
  /** The item, or undefined when there is none with that id. */
  load(ctx: Ctx, id: string): unknown | undefined;
  title(item: unknown): string;
  render(ctx: DrawerContext): Html;
}

export type Card = MainCard | DrawerCard;

export interface CardContext {
  ctx: Ctx;
  state: Readonly<StateDocument>;
  slices: Readonly<Record<string, unknown>>;
  /** Every settings section in force, the kernel's and the modules' (§6.23): what a card builds a form of the settings from. */
  settingsSections: readonly SettingsSection[];
}

export interface DrawerContext extends CardContext {
  item: unknown;
}

export interface StateParts {
  queue: Queue;
  timers: Timers;
  /** The settings in force. */
  settings: Settings;
  health: Health;
  transport: TransportState;
  /** What the server says of itself. */
  app: StateDocument["app"];
  /** Every settings section in force, the kernel's and the modules': what every card is given (§6.15). */
  settingsSections: SettingsSection[];
  slices: StateSlice[];
  cards: MainCard[];
}

export interface HttpViews {
  /** The health document, as the server here sees it. */
  health: () => Health;
  transport: () => TransportState;
  /** The workers the ledger knows (§6.19). */
  workers: () => WorkerView[];
  usage: (filter: { days: number; jobId?: string; role?: string; worker?: string }) => UsageSummary;
}

export interface HttpActions {
  /** Makes the engine look at once after a change (§4). */
  wake(): void;
  /** What `POST /api/stop` calls after it answered (§6.21). */
  stop(): Promise<void> | void;
}

export interface HttpOptions {
  queue: Queue;
  timers: Timers;
  routes: Route[];
  cards: Card[];
  slices: StateSlice[];
  settingsSections: SettingsSection[];
  views: HttpViews;
  actions: HttpActions;
  /** The company's `server.port` unless given; 0 takes any free port. */
  port?: number;
  /** 24 random bytes in hex unless given. */
  token?: string;
  /** 500 unless given: how often another process's change is looked for. */
  lookMs?: number;
  /** 15000 unless given: the keep-alive of the stream. */
  pingMs?: number;
  /** The folder of the page's files: `../web` beside this module unless given. */
  webDir?: string;
  pid?: number;
  /** When the server started, in ms. */
  startedAt?: number;
}

export interface HttpHandle {
  url: string;
  port: number;
  token: string;
  /** The pages connected to the live stream. */
  pages(): number;
  /** Says that something changed in this process: the stream sends one `change`, at its next look at the latest (§6.17). */
  changed(): void;
  /** Ends the streams, closes the server and every connection. */
  close(): Promise<void>;
}
```

#### Exports

```ts
// The exports of http (src/http/index.ts)
export type * from "./types.ts";

export const DEFAULT_HTTP_LOOK_MS: number;
export const DEFAULT_STREAM_PING_MS: number;
/** The keys of the state document that belong to the kernel (§6.19). */
export const KERNEL_STATE_KEYS: readonly string[];
/** The kernel's routes (§6.16), as data. */
export const ROUTES: RouteDef[];
/** The kernel's keys from the parts, then a key a slice, then the main cards in their order, each rendered with the `settingsSections` of the parts in its context (§6.15). */
export function buildState(ctx: Ctx, parts: StateParts): StateDocument;
/** Listens on 127.0.0.1, and resolves when it does. Throws `port {n} is taken` when the port is taken; then nothing of the server remains, and no handle keeps a process alive. */
export function createHttp(ctx: Ctx, options: HttpOptions): Promise<HttpHandle>;
```

#### What http calls

Every earlier area: foundation; jobs; timers; roles (`roleViews`); pipeline (`runViews`, the ledger functions of the runs); transports (the types, the worker views, `createWorkerSteps` for the visit that `POST /api/jobs/next` and `POST /api/jobs/{id}/lease` note); health (`assessHealth` is not called here: `views.health` gives the document); usage (`usageSummary`). A change made through the server ends with `actions.wake()`.

#### The tests http must have (`test/http`)

1. The server listens on `127.0.0.1` only: its address is `127.0.0.1`, the handle's `url` begins with `http://127.0.0.1:`, and a connection to `::1` on the same port does not reach it.
2. `Host` of another name: 403; `127.0.0.1:{port}` and `localhost:{port}` are answered.
3. A POST without the token, and with a wrong one: 403; with the right one in a header the company named: 200.
4. `GET /api/jobs/next` is not a route: 404, and no job is leased.
5. PUT and DELETE: 405.
6. A body over `limits.bodyBytes`: 413; text that is not JSON, and JSON that is not an object: 400.
7. An unknown route: 404 with `{ ok: false, error }`.
8. A `Refusal` gives its status; a `ConfigError` gives 400; another error gives 500 and is written to stderr.
9. Every answer has `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`; the page, its files and the media also the content security policy of §6.17; no answer has `Access-Control-Allow-Origin`.
10. `/media/`: a file under `company/reports` with the right type; `..` in the path and `%2e%2e` encoded: 403; a missing file: 404; an extension that is not served: 404; one range: 206 with `Content-Range`; a range past the end: 416.
11. `GET /` is 200 and holds the token and the name of the header in its two meta tags; `GET /shell.js` is 200; a file that is not there is 404.
12. The stream: `hello` at once; one `change` after `handle.changed()` (what a listener of an area calls, §6.17); one after a write by another context on the same ledger; none in two looks when nothing changed; a `: ping` after `pingMs`; `close()` ends every stream and `pages()` is 0.
13. Every route of the table: its status and the shape of its answer, with a job, a run, a timer, a role and a setting in the ledger.
14. A route's refusal: `POST /api/runs/{id}/continue` on a run that is not waiting gives 409 with the message.
15. A module route: its GET works without the token; its POST needs it; its `Refusal` gives its status; a path that is not under `/api/` is refused at `createHttp`.
16. `POST /api/stop` answers `{ ok: true }`, then calls `actions.stop`.
17. A successful POST calls `actions.wake()` once; a refused one does not.
18. The state document has every kernel key; a slice's key is there with what it read; the cards are there in the order of `order` with their HTML, and every card was given the sections of `HttpOptions.settingsSections`.
19. A card whose id is twice, and a slice whose id is a kernel key or twice: refused at `createHttp`, with a message that names it.
20. The board's order of §6.19.
21. A card that throws: the answer is 500 and the message is on stderr.
22. A token given in the options is the one the page and the handle have.
23. Port 0: the handle says the port that was taken.
24. `POST /api/jobs/next` notes the visit of `as`, and so does `POST /api/jobs/{id}/lease` (§6.13).
25. `GET /api/drawer/job/{an id nobody knows}` is 404 with `no job {id}`; `GET /api/drawer/{a kind no card has}/{id}` is 404 with `no drawer of the kind "{kind}"`.
26. `POST /api/jobs/{id}/done` on a task with a body without `ok`: 400 with the message of §6.16.
27. A second `createHttp` on the port of a first that listens: rejected with `port {n} is taken`, and the first still answers.

#### Against the scope text

The scope text of the brief and this document say different things in three places; this document holds.

- *A token on every POST (compared in constant time; where the token comes from is company config).* The server makes the token at every start. Company config names only the header that carries it (`tokenHeader`: §6.17, D59).
- *Every error with one JSON object that carries a code.* The object is `{ ok: false, error }`, with the HTTP status of the refusal (§6.16). The status is what a program reads; there is no field `code`.
- *Routes, thin for now where the modules area fills them in next.* The kernel's routes are whole from this area on: `ROUTES` and one handler a row are written here (§6.16). The modules area adds cards and the routes of the modules; it fills nothing in (§7.12).

### 7.11 cli: the command line

**Builder: cli. Step 5. Paths: `src/cli`, `test/cli`.**

#### Files

| File | What it holds |
|---|---|
| `src/cli/main.ts` | The entry: the shebang, and `runCli(process.argv.slice(2), deps, io)`, whose code it gives to `process.exitCode`. It never calls `process.exit`: a process ends by itself |
| `src/cli/wiring.ts` | One line, already written, that re-exports `deps` from `src/app/wiring.ts`. Changed by nobody (below) |
| `src/cli/types.ts` | The declarations below |
| `src/cli/commands.ts` | `COMMANDS`, `help`, `version` |
| `src/cli/run.ts` | `runCli`: the dispatch, the context, the error line |
| `src/cli/args.ts` | Reading `--flag value` and the positional words |
| `src/cli/output.ts` | The one line, the error line |
| `src/cli/worker.ts` | `tick next`, `tick done`, `worker`, `worker stop`, `automation print` |
| `src/cli/board.ts` | `job …`, `task add`, `todo add`, `role …` |
| `src/cli/runs.ts` | `run …` |
| `src/cli/timers.ts` | `timer …` |
| `src/cli/settings.ts` | `settings`, `settings set` |
| `src/cli/status.ts` | `status`, `doctor`, `usage`, `events` |
| `src/cli/serve.ts` | `serve`, `start`, `stop` |
| `src/cli/init.ts` | `init` and the skeleton it writes |
| `src/cli/index.ts` | The exports |
| `test/cli/*.test.ts` | The tests |
| `test/cli/helpers/rig.ts`, `test/cli/helpers/company.ts` | The rig of the command line's tests: the config files of a company in a temporary folder, the command line run in the test's own process with its output kept, and a fake of the wiring that notes what it was given |

#### Declarations

```ts
// path: src/cli/types.ts
import type { HealthCheck } from "../health/index.ts";
import type { SettingsSection } from "../core/index.ts";
import type { ValidatorRegistry } from "../jobs/index.ts";
import type { ReportSectionHandler } from "../roles/index.ts";

/** What the composition root gives the commands that need every area: `src/app/wiring.ts`, handed on by `src/cli/wiring.ts` (§7.11). Each function takes the root of the company as `runCli` resolved it (§6.18). */
export interface CliDeps {
  /** What `serve` runs on the company at `root` (§7.13). It prints nothing. It resolves when the server listens; `done` resolves when the server has stopped. */
  serve?(root: string, options?: { port?: number }): Promise<{ address: string; port: number; pid: number; done: Promise<void> }>;
  launcher?: {
    /** §6.21, on the company at `root`. Each prints nothing: the line is the command's. */
    start(root: string, options: { quiet: boolean }): Promise<LaunchResult>;
    stop(root: string): Promise<LaunchResult>;
    /** What a probe of the port gave (§6.21), on the company at `root`: the port asked, or null when there was none to ask, and the JSON that answered `/api/health`, or null when nothing did. */
    probe(root: string): Promise<{ port: number | null; answer: unknown }>;
  };
  /** What the company at `root` adds through its modules, and the transports that are registered there (§7.13). Not there when nothing is wired. Never null: a company without a module gives empty lists. Rejects as `openApp` does. */
  extensions?(root: string): Promise<Extensions>;
}

export interface LaunchResult {
  ok: boolean;
  [key: string]: unknown;
}

/** What only the composition root knows: the registrations of the company's modules, and the transports that are registered. With no company module `settingsSections`, `healthChecks`, `validatedRoles` and `reportHandlers` are empty, and `validators` knows no role. */
export interface Extensions {
  /** The sections of the company's modules alone, in the order of their registration. */
  settingsSections(): SettingsSection[];
  /** The health checks of the company's modules, in the order of their registration. */
  healthChecks(): HealthCheck[];
  /** The ids of every transport that is registered, `bridge` first (§6.20): those of `transports.json` are there with or without a company module. */
  transportIds(): string[];
  /** The roles that have a validator of their own. */
  validatedRoles(): string[];
  /** The validators of the roles (§6.8) as the company's modules registered them; one that knows no role when no module registers one. */
  validators(): ValidatorRegistry;
  /** The handlers of report sections (§6.9) as the company's modules registered them, in their order; empty when no module registers one. */
  reportHandlers(): ReportSectionHandler[];
}

/** Where a command writes: stdout for the one line, stderr for diagnostics. */
export interface CliIo {
  out(line: string): void;
  err(line: string): void;
}

export interface CommandDef {
  name: string;
  usage: string;
  about: string;
}
```

#### Exports

```ts
// The exports of cli (src/cli/index.ts)
export type * from "./types.ts";

/** Every command of §6.18, as data: what `help` prints and the docs test reads. */
export const COMMANDS: CommandDef[];
/** Runs one command line. `deps` is null when nothing is wired. Exit code 0 or 1. */
export function runCli(argv: string[], deps: CliDeps | null, io?: CliIo): Promise<number>;
```

**The wiring** is two files, and the builder of cli changes neither. `src/app/wiring.ts` holds `deps`, and holds `export const deps: CliDeps = {};` until app is built (§7.13). `src/cli/wiring.ts` is `export { deps } from "../app/wiring.ts";`. With that `deps`, `serve`, `start` and `stop` print `not wired yet: the composition root is not built` as the error line; `status` and `doctor` work without the probe. `runCli` resolves the root once, as §6.18 says, to an absolute path. It refuses a folder that is not a company with the message of §6.18, as only `init` works in one. For every command but `init` it then opens one context, `openCtx(root)`, with the clock of the machine, and closes it with `closeCtx` before it returns, so that the process ends by itself; `init` opens none. It gives the root to each of the five when it calls it: `deps.serve(root, options)`, `deps.launcher.start(root, { quiet })`, `deps.launcher.stop(root)`, `deps.launcher.probe(root)` and `deps.extensions(root)`. Each of the five is awaited. A rejection of one is the error line of the command, with the message of the error; for `doctor` alone, a rejection with the code `ledger.locked` is the finding of §6.20, as it is when the command's own `openCtx` throws it.

**`serve` while it runs.** `runCli` awaits `deps.serve(root, options)`. When it resolves, the line is printed with what it resolved to. Then `runCli` awaits `done`, and returns 0 when it resolves. So the process stays as long as the server and ends when the server has stopped, by itself: `main.ts` gives the code to `process.exitCode`, and never calls `process.exit`, which would cut a stop short.

The doctor's config files: `pipeline.json` and `transports.json` are read through `loadPipelines` and `loadTransports` of their areas, and `company.json` and `roles.json` by foundation and roles; each is given to `assessHealth` as a `ConfigReader`. `doctor` and `status` take the rest of what they give `assessHealth` from `deps`, where there is one. From `deps.extensions(root)`, awaited, when `deps.extensions` is there: the ids registered (`transportIds`), the roles that have a validator (`validatedRoles`) and the health checks of the modules; without it the ids are `["bridge"]`, the roles none and the checks none. The id of the transport in force is `transport.id` of the settings, or null when the settings cannot be read, and `staleMs` is `DEFAULT_STALE_MS`; `alive` is left out, so that a pid is asked of the machine. `doctor` and `status` have the port and the answer from `deps.launcher.probe(root)`, which is `launcherProbe` (§7.13) and asks the port of §6.21. A `port` of null means there was none to ask: `doctor` then makes no finding of the server, and `status` says `running: false` with `address` null. With nothing wired (`deps.launcher` is not there) both do the same.

**`settings` and `settings set`.** The sections are the kernel's three, in the order of §6.23: `transport`, from `transportSettings(isRegistered)`, `queue`, `QUEUE_SETTINGS`, and `worker`, `WORKER_SETTINGS`; then those of the company's modules, the `settingsSections` of what `deps.extensions(root)` gives when there is one. `isRegistered` is true for an id of the `transportIds` of the same, and for `bridge` alone when `deps.extensions` is not there. So a transport of `transports.json` is accepted by `settings set transport` in a company without a module as in one with (§7.13). `settings` reads with `readSettings`, and `settings set` changes through `changeSettings` (§6.23); a name that is no section is refused with `no settings section "{section}": the sections are {list}`.

#### What cli calls

Every earlier area, each command through the function of its row of §6.16: foundation, jobs, timers, roles, pipeline, transports, health, usage. Never http: the commands write the ledger, as §6.18 says.

#### The tests cli must have (`test/cli`)

1. Every command prints exactly one line, a JSON object with `ok`, and exits 0: one test over `COMMANDS`.
2. An error prints the error line with the command's name, and exits 1; stdout has nothing else.
3. An unknown command and a missing argument: the two messages of §6.18.
4. `--root` and `FOREMAN_ROOT`; a folder that is not a company: the message that names `init`.
5. `tick next --as ann` leases a job and prints it with its prompt; a second call gives `none`; without `--as`: the refusal.
6. `tick done --ok` on a report that is not accepted exits 1 with the refusal; after the fix exits 0.
7. `tick done --fail` puts the job back with a backoff.
8. `worker`, `worker stop` and `automation print`: §6.13 and §6.14, each with its line.
9. `job list`, `job show`, `job cancel`, `job park`, `job retry`, `job done`: each with its line and its refusal.
10. `task add` with a title, with `--parent --as`, and refused for a role it does not manage.
11. `todo add`, `role list`, `role show`.
12. `timer list`, `timer show`, `timer set`, `timer on`, `timer off`, `timer fire`.
13. `run start` on a company with no server: the line says `queued`.
14. `run list`, `run show`, `run cancel`, `run continue`, `run reject`, `run retry`.
15. `settings` lists the three kernel sections in the order of §6.23, `transport`, `queue`, `worker`, and then those of a fake `extensions`; `settings set queue '{"attempts":4}'` changes it; `settings set transport '{"id":"nope"}'` is refused with nothing written; an unknown section is refused with the message of §6.23.
16. `usage` and `events`.
17. `status` with no server: `running` is false and the counts are right.
18. `doctor`: with `server.port` a port the test closed a moment before, `server.absent` is among the findings; with `server.port` 0 and no `server.json`, no finding of the server; exit 1 with a problem, 0 with a warning alone.
19. `serve`, `start` and `stop` with no wiring: the error line; with a fake `deps`: each prints what its result says and exits with its `ok`.
20. `init` in an empty folder writes the skeleton; a second `init` keeps every file and names them; `doctor` on the result, with `server.port` set to 0 in its `company.json` (§2.4), finds no problem.
21. `help` names every command of `COMMANDS`; `version`.
22. A command that runs as a child process (`process.execPath` and `main.ts`): one line on stdout, and the process ends.
23. `doctor` on a ledger whose write lock is held: the line is the `ledger.locked` finding and the exit code is 1; on a file that is not a database: the error line.
24. A fake `serve` whose `done` resolves later: the line is printed when `serve` resolves, and `runCli` returns 0 only when `done` does.
25. `tick next --as ann` notes the visit of `ann`.
26. With a fake `extensions` whose `transportIds` names a headless transport of the `transports.json` of the company: `settings set transport` with that id is accepted, and `doctor`, with that id in force, makes no `transport.unknown`.
27. The root: each of the five is given the root `runCli` resolved, absolute, with `--root`, with `FOREMAN_ROOT` and with neither of them (a fake `deps` records what each was given). A fake `extensions` that resolves later is awaited: nothing is printed before it resolved. After a command has returned, its context is closed: the ledger of the root can be removed on Windows.
28. A fake `extensions` that rejects: the error line of the command, and the exit code 1; when it rejects with `ledger.locked`, `doctor` prints the finding of §6.20.

#### Against the scope text

The scope text of the brief and this document say different things in five places; this document holds.

- *Commands: tick next, tick done, tick fail; task add, list, show, retry, cancel, park, grant; timer list, timer run; run start, run cancel, run status; doctor; worker; automation print; help.* The commands are those of §6.18. Where a name differs: a failure is reported with `tick done {id} --fail`, and there is no `tick fail`. What acts on a job is `job list`, `job show`, `job retry`, `job cancel`, `job park` and `job done`: a tick and a to-do are acted on by the same commands as a task. There is no `task grant`: the grant is `manages` in `roles.json` (§6.10). A timer is run with `timer fire`; a run is shown by `run show`, and the server by `status`.
- *Each command takes a --company folder.* The option is `--root {dir}` (§6.18).
- *An error object with a code.* The error line is `{ ok: false, command, error }` with the exit code 1. The HTTP status of a refusal is its code for a program; there is no field `code`.
- *The command strings printed for a worker are read from company config through the roles area.* They are read from company config and filled by foundation (`fillCommand`, §6.5.3). The command line never asks roles for them.
- *The commands serve, start, stop and status call functions the app area builds in a later step: they exist as stubs now; wire them, and test that they too print one line while the stub answers `not built yet`.* The wiring is written already: `deps` in `src/app/wiring.ts`, and the one line of `src/cli/wiring.ts`. This area changes neither. With the empty `deps`, `serve`, `start` and `stop` print the error line `not wired yet: the composition root is not built`; `status` is no stub, it works, with `running: false` when nothing answers (§6.21).

### 7.12 modules: the module registry, the cards, the `html` tag

**Builder: modules. Step 6. Paths: `src/modules`, `test/modules`.**

#### Files

| File | What it holds |
|---|---|
| `src/modules/types.ts` | The declarations below |
| `src/modules/html.ts` | `html`, `raw`, `escapeHtml`, `pathUrl` |
| `src/modules/registry.ts` | `createModuleRegistry` |
| `src/modules/api.ts` | `moduleApi`: what a company module is given |
| `src/modules/checks.ts` | The shape of a module's card, route, slice and health check, read before anything is kept |
| `src/modules/given.ts` | What a module hands to other registries: a settings section, a timer, a step, a validator, a report handler, a transport and hooks, read with the module named |
| `src/modules/kernel/parts.ts` | The pieces every kernel card is built of: how a moment and a time are said, a status as a pill, and the controls that ask the page to POST, to open a drawer or to copy a text |
| `src/modules/kernel/lines.ts` | What more than one kernel card draws the same way: a job with the operator's acts on it, the facts and the controls of a timer, a run with its acts |
| `src/modules/kernel/health.ts`, `src/modules/kernel/board.ts`, `src/modules/kernel/runs.ts`, `src/modules/kernel/queue.ts`, `src/modules/kernel/roles.ts`, `src/modules/kernel/timers.ts`, `src/modules/kernel/usage.ts`, `src/modules/kernel/events.ts`, `src/modules/kernel/settings.ts` | One file a kernel module |
| `src/modules/kernel/index.ts` | `KERNEL_MODULES`, in the order of §6.15 |
| `src/modules/index.ts` | The exports |
| `test/modules/*.test.ts` | The tests |
| `test/modules/helpers/*.ts` | What the tests of the modules share: the rig (a company with the kernel's modules registered through the real registry and the server on any free port of the loopback), a reader of rendered HTML, a company where everything happened, and the company module of the tests |

#### Declarations

```ts
// path: src/modules/types.ts
import type { Ctx, EventInput, Ledger, Param, Row, SettingsSection } from "../core/index.ts";
import type { HealthCheck } from "../health/index.ts";
import type { Card, Html, Route, StateSlice } from "../http/index.ts";
import type { Validator } from "../jobs/index.ts";
import type { PipelineHooks, StageDefinition } from "../pipeline/index.ts";
import type { ReportSectionHandler } from "../roles/index.ts";
import type { TimerDefinition } from "../timers/index.ts";
import type { TransportDefinition } from "../transports/index.ts";
import { ConfigError, Refusal } from "../core/index.ts";

export interface Module {
  /** ^[a-z][a-z0-9-]*$: unique, and not "kernel". */
  id: string;
  title: string;
  cards?: Card[];
  routes?: Route[];
  slices?: StateSlice[];
  healthChecks?: HealthCheck[];
  settings?: SettingsSection[];
  timers?: TimerDefinition[];
  steps?: StageDefinition[];
  validators?: { role: string; validate: Validator }[];
  reportHandlers?: ReportSectionHandler[];
  transports?: TransportDefinition[];
  hooks?: PipelineHooks;
}

/** The default export of a company module. */
export type ModuleLoader = (foreman: ModuleApi) => Module | Module[];

export interface HtmlTag {
  (strings: TemplateStringsArray, ...values: unknown[]): Html;
}

export interface ModuleApi {
  html: HtmlTag;
  raw(value: string): Html;
  pathUrl(path: string): Html;
  Refusal: typeof Refusal;
  ConfigError: typeof ConfigError;
  addEvent(ledger: Ledger, event: EventInput): number;
  /** Reads any table (§6.1). A module writes no row by hand: what it changes, it changes through what it is given. */
  query(ledger: Ledger, sql: string, params?: Param[]): Row[];
  queryOne(ledger: Ledger, sql: string, params?: Param[]): Row | undefined;
  now(ctx: Ctx): string;
  iso(ms: number): string;
  toRelative(root: string, file: string): string;
}

/** Where the registry gives what is not kept in it. */
export interface RegistryTargets {
  addSettings(section: SettingsSection): void;
  addTimer(definition: TimerDefinition): void;
  addStep(definition: StageDefinition): void;
  addValidator(role: string, validate: Validator): void;
  addReportHandler(handler: ReportSectionHandler): void;
  addTransport(definition: TransportDefinition): void;
  /** The owner is the module's id (§6.3.12). */
  addHooks(owner: string, hooks: PipelineHooks): void;
}

export interface ModuleRegistry {
  /** Throws ConfigError. A module that is refused changes nothing. */
  register(module: Module): void;
  list(): Module[];
  readonly cards: readonly Card[];
  readonly routes: readonly Route[];
  readonly slices: readonly StateSlice[];
  readonly healthChecks: readonly HealthCheck[];
}
```

#### Exports

```ts
// The exports of modules (src/modules/index.ts)
export type * from "./types.ts";

/** The escaping tag: every interpolation becomes text. An `Html` value passes as it is. */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Html;
/** Marks markup as HTML. For the markup of a card, never for text a model wrote. */
export function raw(value: string): Html;
export function escapeHtml(value: unknown): string;
/** A URL for `href` and `src`: a path that begins with one slash and has no quote, no bracket and no blank; anything else gives `#`. */
export function pathUrl(path: string): Html;
export function createModuleRegistry(targets: RegistryTargets): ModuleRegistry;
/** What a company module is given (§6.15). */
export function moduleApi(): ModuleApi;
/** The kernel's own modules, in the order below. */
export const KERNEL_MODULES: Module[];
```

**`html`.** `html\`<p>${title}</p>\`` escapes `<`, `>`, `&`, `"` and `'` in every interpolation: a string, a number, a boolean; `null` and `undefined` give nothing; an array joins its items the same way; an `Html` value is put as it is; anything else gives its JSON, escaped.

**The kernel's modules.**

| Module | Its main card (`order`) | What the card holds | Its drawer card |
|---|---|---|---|
| `health` | Health (10) | The status and every finding with its fix; the transport, the workers and the queue of §6.20; Stop server (`POST /api/stop`) | none |
| `board` | The board (20) | Four columns, **Queued**, **Running**, **For you**, **Done**, of §6.19's jobs, at most 50 a column; on a job: **Take** (`POST /api/jobs/{id}/lease` as the worker `page`, then copy `job.prompt` of the answer), Cancel, Retry, Park on a task and never on a tick (§6.2.10), and Done on a to-do; a form for a new task (`POST /api/tasks`) and one for a new to-do (`POST /api/todos`) | `job`: the job whole, its prompt included |
| `runs` | Runs (30) | The newest run that is `queued`, `running` or `waiting`, with its stages (status, attempts, time, the last lines of its log), and the runs that ended; Start a run (`POST /api/runs`); on the run: Cancel, Continue, Reject, Retry | `run` |
| `queue` | Tick queue (40) | The ticks: `leased`, then `queued`, then the last twenty that ended, each with its run, its stage, its attempts and who holds it | none |
| `roles` | Roles (50) | A role: its name, its purpose, its charter, what it manages and by whom it is managed, its schedule with on and off and the form of its spec, how many of its tasks wait, its last task; Run now (`POST /api/roles/{id}/run`) | `role` |
| `timers` | Timers (60) | Every timer: its spec in words, whether it is on, its next run, its last error; on and off, the form of its spec, Fire now | `timer` |
| `usage` | Usage (70) | The sums of §7.9 for the last seven days, by role and by worker | none |
| `events` | Events (80) | The newest 200 events; a job's and a run's events on their drawer cards | `event` |
| `settings` | Settings (90) | A form for every section of the card's context (`settingsSections`: the kernel's and the modules', §6.23), with what each field is about; a field of a list is one text, its items joined with `, ` | none |

The slice `usage` of the module `usage` is a `UsageSummary` of the last seven days.

The drawer card `job` shows the job whole: its prompt in a `<pre>` with **Copy prompt**, a `data-copy-text` that holds the prompt (§6.15: no lease is taken to read or to copy a prompt), its task, its files, its result and its error.

#### What modules calls

Every earlier area, for its types and for what a card reads: foundation, jobs, timers, roles, pipeline, transports, health, usage, http. It never starts anything and writes only through what a card's attribute asks the page to POST.

#### The tests modules must have (`test/modules`)

1. `html` escapes `<`, `>`, `&`, `"` and `'` in a string; a number is written; `null` and `undefined` give nothing; an array joins.
2. An `Html` value inside `html` is put as it is; `raw` makes one.
3. `escapeHtml` of an object gives its JSON, escaped.
4. `pathUrl`: `/api/state` passes; `javascript:…`, `//host/x`, `http://…`, a path with a quote and a path with a blank give `#`.
5. The registry: a module with every list gives each item to its place: cards, routes, slices and health checks stay; a section, a timer, a step, a validator, a handler, a transport and hooks reach every `add` of the targets.
6. An id twice, an id of the wrong shape, the id `kernel`: refused with the id in the message.
7. A card id twice, a drawer kind twice, a slice id twice: refused.
8. A card whose id is not of the right shape: refused.
9. A health check whose code is one of `HEALTH_CODES`, and a settings section whose id is one of the kernel's: refused.
10. A module that is refused changes nothing: the registry is as it was.
11. `moduleApi()`: each function is that of foundation; `Refusal` and `ConfigError` are the classes.
12. Every kernel module has an id and a title; their ids are the nine of §6.15; their orders rise as in the table.
13. Every kernel main card renders on an empty company without throwing, and its HTML is a string.
14. Every kernel main card renders on a full state (a job in every state, a run in every state, a timer, a worker, events) without throwing.
15. A title with `<script>` in it comes out escaped from every kernel card.
16. Every `href` and every `src` of every kernel card begins with `/` or is `#`.
17. No kernel card has an inline `style=`, an `on…=` attribute or a `<script>` or `<style>` tag.
18. The board's card has the four columns and the forms; a job's buttons carry the paths of §6.16; **Take** leases as the worker `page`; Park is on a task and on no tick.
19. Each kernel drawer card loads its item and renders; an id nobody knows gives undefined.
20. The roles card shows a role's schedule and what it manages; the timers card shows the spec in words.
21. The settings card has a form for every section of its context (a section of the kernel and one of a module), with a field for every field of the section; a field of a list is one text.
22. The drawer card `job` shows the whole prompt with a `data-copy-text` that holds it, and takes no lease.
23. With the real server on an ephemeral port and a temporary company: `GET /api/state` has the nine cards of the kernel modules, and `GET /api/drawer/{kind}/{id}` for a job, a run, a role, a timer and an event answers with the `title` and the `html` of the card.

#### Against the scope text

The scope text of the brief and this document say different things in one place; this document holds.

- *The board (ticks and tasks), roles, schedules, settings, health, usage, runs, events, each as a state slice plus the routes that act on it.* The kernel's keys of the state document are not slices: `buildState`, of the http area, makes them from `StateParts` (§6.19, §7.10). The kernel's routes are http's too (§6.16). What a kernel module adds here is its card, with its drawer card, and, for `usage`, the one slice. The slice and the routes of a company module are its own, as the scope text says.

### 7.13 app: the composition root, the launcher

**Builder: app. Step 7. Paths: `src/app`, `test/app`.**

#### Files

| File | What it holds |
|---|---|
| `src/app/types.ts` | The declarations below |
| `src/app/app.ts` | `openApp`: the one place that knows every area and puts them together |
| `src/app/loader.ts` | Loading the company's modules from their files |
| `src/app/serve.ts` | `startServe`: the engine, the transport in force, the timers, the sweep, the server, `server.json` |
| `src/app/server-file.ts` | `server.json` (§6.21): what a server writes of itself once it is up, what the launcher reads of it, and its removal |
| `src/app/spawn.ts` | The `spawn` of the launcher: the server started detached and with no window, its output on the log |
| `src/app/launcher.ts` | `launcherStart`, `launcherStop`, `launcherProbe` |
| `src/app/wiring.ts` | The real `deps` of the command line, in place of the stub (below) |
| `src/app/index.ts` | The exports |
| `test/app/*.test.ts` | The tests, with the structure test |
| `test/app/helpers/*.ts` | What the tests of the app share: the rig (a company in a temporary folder, its apps and its servers), the config files and the module files of its company, the fakes of the launcher, a process of the command line, and the reader of a source file that the structure tests use |

#### Declarations

```ts
// path: src/app/types.ts
import type { Clock, CompanyConfig, Ctx, SettingsSection } from "../core/index.ts";
import type { Engine } from "../pipeline/index.ts";
import type { Module, ModuleRegistry } from "../modules/index.ts";
import type { Queue, ValidatorRegistry } from "../jobs/index.ts";
import type { Roles } from "../roles/index.ts";
import type { Timers } from "../timers/index.ts";
import type { TransportRegistry } from "../transports/index.ts";

export interface AppOptions {
  clock?: Clock;
  /** `process.pid` unless given. */
  pid?: number;
  /** What children get: `process.env` unless given. */
  env?: NodeJS.ProcessEnv;
  /** Modules given here are registered before those of the company file. A test gives fakes. */
  modules?: Module[];
  /** 1000 unless given: the look of the engine. */
  lookMs?: number;
  /** 10000 unless given. */
  heartbeatMs?: number;
  /** 600000 unless given. */
  staleMs?: number;
  /** Whether a pid is alive; a test gives a fake. */
  alive?: (pid: number) => boolean;
}

export interface App {
  readonly ctx: Ctx;
  readonly company: CompanyConfig;
  /** What children get: the `env` of the options, `process.env` unless given. */
  readonly env: NodeJS.ProcessEnv;
  queue: Queue;
  /** The registry of the validators (§6.8): `roles()` says which roles have one of their own. */
  validators: ValidatorRegistry;
  timers: Timers;
  roles: Roles;
  engine: Engine;
  /** Every transport: `bridge`, then one for each entry of `transports.json`. */
  transports: TransportRegistry;
  modules: ModuleRegistry;
  /** The kernel's sections and the modules'. */
  settingsSections(): SettingsSection[];
  /** The runs this process follows (§6.20). */
  following(): string[];
  /** Stops what runs, closes the ledger. A second call does nothing. */
  close(): Promise<void>;
}

export interface ServeOptions {
  port?: number;
  token?: string;
  /** 500 unless given. */
  lookMs?: number;
  /** 15000 unless given. */
  pingMs?: number;
}

export interface ServeHandle {
  url: string;
  port: number;
  token: string;
  pid: number;
  /** The transport in force. */
  transport: string;
  stop(): Promise<void>;
}

export interface LaunchOptions {
  ctx: Ctx;
  /** The command line's own entry file, absolute. */
  entry: string;
  /** node:child_process `spawn`, detached and hidden, unless a test gives a fake. */
  spawn?: (file: string, args: string[], options: { cwd: string; logFd: number }) => { unref(): void };
  /** `fetch` with 1.5 s, unless a test gives a fake. */
  fetch?: (url: string, init?: { method: string; headers: Record<string, string> }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;
  /** Opens the page in the browser, unless a test gives a fake. */
  open?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** 20000 unless given: how long `start` waits for the server. */
  waitMs?: number;
}
```

#### Exports

```ts
// The exports of app (src/app/index.ts)
export type * from "./types.ts";

export function openApp(root: string, options?: AppOptions): Promise<App>;
/** What `serve` runs (§6.21). It listens before anything is started: a port that is taken rejects it, and nothing is left running. A step that fails undoes what the steps before it started (§7.13). */
export function startServe(app: App, options?: ServeOptions): Promise<ServeHandle>;
export function launcherStart(options: LaunchOptions & { quiet: boolean }): Promise<LaunchResult>;
export function launcherStop(options: LaunchOptions): Promise<LaunchResult>;
/** What a probe of the port gave (§6.21): the port asked, or null when there was none to ask, and the JSON that answered `/api/health`, or null when nothing did. What the doctor and `status` use. */
export function launcherProbe(options: LaunchOptions): Promise<{ port: number | null; answer: unknown }>;
```

#### What app calls

Every earlier area, because app is the one place that knows them all. What it does with them:

**`openApp`.**

1. `openCtx(root, { clock })`.
2. The registries: validators, report handlers, steps, hooks, transports (`bridge` first, then `loadTransports`).
3. The queue, with the validators, the report protocol (`reportProtocol(reportHandlers, queue)`) as its accept step, and its limits read from the settings.
4. The timers; the roles; the engine; the worker steps.
5. The module registry, whose targets are the registries above and the list of the settings sections.
6. The kernel's modules (`KERNEL_MODULES`), the modules of the options, then the company's modules (the loader, below).
7. The timers of the roles and the routine are registered. A timer definition is registered once: a second registration is refused (§7.4).

**The loader.** For each path of `company.modules`, in order: the file is resolved under the root (`inside`), imported with `import(pathToFileURL(file).href)`, and its default export is called with `moduleApi()`; what it returns is registered. A file that cannot be imported, a default export that is not a function, and a module that is refused stop `openApp` with `company/modules/{path}: {the message}`. A `.ts` file works outside `node_modules` only, which is where a company's folder is.

**`startServe`.** It listens before anything is started, and a step that throws undoes what the steps before it started (D83).

1. The transport in force (`transport.id` of the settings) from the registry; one that is not registered is refused: `the transport "{id}" is not registered; the registered ones are {list}`.
2. `createHttp`: it listens now, so a port that is taken is found with nothing to undo. It is given the routes, the cards, the slices and the settings sections (the kernel's and the modules', for the settings card), the views of health, of the transport and of usage, and the actions `wake` and `stop`.
3. `engine.start()`; the transport's `start`, given the context, the queue and `app.env`; `timers.start()`; the sweep's `start`: every 30 s the leases that ran out are ended and the to-do of §6.20 is looked for.
4. A listener of the queue, one of the engine and one of the timers (`onChange`) is connected to `changed()` of the handle: the page learns at once of a change made in this process (§6.17). A heartbeat and a line of a stage's log are not a change: the engine tells nothing of them.
5. `server.json`: `{ pid, port, token, startedAt, root, version }`, written through a temporary file and a rename.
6. The event `app.started`. `SIGINT` and `SIGTERM` stop the server as `POST /api/stop` does.
7. `stop()`: the server closes first and the streams end; then what step 3 started stops in the reverse of its order, the sweep, the timers, the transport (its children are stopped by their handles), the engine. Each step is waited for. The `server.json` it wrote itself is removed, and the event `app.stopped` is written when `app.started` was. It stops only what was started, so it is safe at every step, and a second call does nothing.
8. When a step throws, `startServe` first stops what the steps before it started, as `stop()` does, and the error gets out only then. Nothing is left running: no server, no child, no timer, no engine; the ledger stays open, for `close()`. It removes no `server.json` but the one it wrote itself: when step 5 was not reached, the file is left as it was, and in a second `startServe` on the root of a server that runs it is that server's and stays. So a second `serve` on a port that is taken ends with the error line and the code 1, and nothing of it keeps running (§6.21).

**Health's input.** The view of health and the doctor's call give `assessHealth` what it cannot read itself (§6.20): `idleMinutes`, from the settings; `transportId`, the `transport.id` in force, or null; `registeredTransports`, `transports.ids()`; `transport`, the state of the transport in force, or null in a command; `following`, `engine.following()`, empty in a command; `validated`, `app.validators.roles()`; `configs`, the readers of `company.json`, `roles.json`, `pipeline.json` and `transports.json`; `staleMs`, of the engine; and `alive`, that of the options.

**The launcher** is §6.21. Its probe is `GET http://127.0.0.1:{port}/api/health` with 1.5 s, on the port a launcher command asks (§6.21); `launcherProbe` says which port it asked.

**`src/index.ts`** is the public API. It is the integrator's file: written before any area is built, and changed by no builder. `NAME` and `VERSION` come from foundation, so the API is whole from the first step on:

```ts
// path: src/index.ts
export * from "./core/index.ts";
export * from "./jobs/index.ts";
export * from "./timers/index.ts";
export * from "./roles/index.ts";
export * from "./pipeline/index.ts";
export * from "./transports/index.ts";
export * from "./health/index.ts";
export * from "./usage/index.ts";
export * from "./http/index.ts";
export * from "./cli/index.ts";
export * from "./modules/index.ts";
export * from "./app/index.ts";
```

**`src/app/wiring.ts`** gives the command line what it needs, and it is the only file that changes for it. Each of its five functions takes the root of the company, as `runCli` resolved it (§7.11).

- `serve(root, options)` opens an app of the root and runs `startServe` on it: when that rejects, the app is closed and the error gets out, with nothing left running (above); otherwise it resolves with the `url`, the `port` and the pid of its handle, and a `done` that resolves when the server has stopped and the app is closed.
- The launcher's three are `launcherStart`, `launcherStop` and `launcherProbe`, each on a `LaunchOptions` made for the root: `ctx` from `openCtx(root)`, closed when the call has ended; `entry`; and the rest left to the real ones. `quiet` goes to `launcherStart` alone.
- `entry` is the command line's own file: `main.ts` in the `cli` folder beside this module's own in a checkout, and `main.js` there once built, the one of the two that is there.
- `extensions(root)` opens an app of the root (`openApp(root)`), reads it and closes it, so it is a promise and nothing stays open. It reads `settingsSections` from `app.settingsSections()`, what stands after the kernel's three; `healthChecks` from `app.modules.healthChecks`; `validatedRoles` from `app.validators.roles()`; `validators` from `app.validators`; `reportHandlers` from the modules the app registered, the `reportHandlers` of each in `app.modules.list()`, in their order; and `transportIds` from `app.transports.ids()`. With no company module it gives an `Extensions` whose sections, checks and validated roles are empty, whose `validators` knows no role and whose `reportHandlers` is empty, and whose `transportIds` is `transports.ids()` as ever: a headless transport of `transports.json` is registered for `doctor` and for `settings set` also then. It rejects as `openApp` does, and nothing stays open then either. Nothing runs in that app; what it writes is what `openApp` always writes, a timer of the routine or of a role that was not registered yet (§6.5.1).

`src/cli/wiring.ts` re-exports it and is not touched (§7.11).

#### The tests app must have (`test/app`)

The composition:

1. `openApp` on a company without modules: every part is there; the timers `routine` and `role:{id}` are registered and disabled.
2. A company module in the company folder that registers a validator: the validator runs when a job of that role is reported.
3. A module file that throws when imported, one whose default export is not a function, one that is refused: `openApp` stops with `company/modules/{path}: …`.
4. A module path that leaves the root: refused.
5. `transports.json` with a headless transport: it is in the registry after `bridge`.
6. The queue's accept step is the report protocol: a report line opens a to-do through the app's queue.
7. `startServe` on port 0: `GET /api/health` answers; `server.json` is there with the pid, the port and the token; `stop()` removes it; its port answers no more; the ledger closes; the temporary folder is removed on Windows.
8. `startServe` with a transport that is not registered: refused with the message that lists them, before it listens: nothing is started (`engine.following()` is empty).
9. With the headless transport in force, a job is taken and done by the child (the shared fake worker program, §7.1).
10. A run started over HTTP goes on by itself: queued, running, waiting at the operator stage, and continued by `POST /api/runs/{id}/continue`.
11. The settings of the page change the queue: `POST /api/settings/queue` with `leaseMinutes` changes the next lease.
12. `close()` twice does no harm.
13. A step that ends makes the stream send one `change`: `Engine.onChange` through `changed()`.
14. `serve` as a child process (`process.execPath`, `src/cli/main.ts`, `serve --root {root} --port 0`): it prints one line with a port, `GET /api/health` answers, `POST /api/stop` with the token of `server.json` makes the process end with the code 0 by itself, and `server.json` is gone. On a port that is taken by a server of another root (a second company the test started a `serve` on): the same command prints the error line with `port {n} is taken`, ends with the code 1 by itself, and no `server.json` is written in the root it was given.
15. A second `startServe`, by another `openApp` of the same root, on the port of the first: rejected with `port {n} is taken`; the first still answers; the second's engine follows nothing, and its `close()` does no harm; the `server.json` of the first is still there, so that the first can still be stopped by its token.
16. A transport in force whose `start` throws (a module of the options adds it): `startServe` rejects with the error, and nothing is left running: its port answers no more, `server.json` is not there, `engine.following()` is empty, and `close()` works.

The launcher:

17. `start` when nothing runs: the server is spawned detached and hidden (seen through the fake `spawn`), the log line is written, the page is opened, and the line has `address` and `pid`.
18. `start --quiet`, with nothing running and with this company's server running: the page is not opened in either.
19. `start` when this company's server runs: `alreadyRunning`, nothing is spawned, and the page is opened as after a start: the fake `open` was asked once, with the `address` of the line, and `opened` is true.
20. `start` when another company's server answers: the error line that names the port, and nothing is opened.
21. `start` when the server never answers: the error with `tail`, after `waitMs`, and nothing is opened.
22. `stop` when nothing runs: `running: false`; with a stale `server.json`: the file is removed and said.
23. `stop` when the server answers: `POST /api/stop` with the token of `server.json`, and the runs that were active are in the line.
24. `stop` when the graceful way fails: the pid is killed (the fake records it).
25. `stop` when another company's server answers: nothing is stopped.
26. `launcherProbe` gives the port it asked and the JSON that answered, `null` for the answer when nothing did; with `server.port` 0 and no `server.json`, the port is `null` and nothing is asked.
27. A real start, a hard stop and a restart, with the real `spawn` and the real server on a free port: a fixture company with a company module whose step waits until a named file is there; a run is started and is at that step; the server is killed by its pid, the one `GET /api/health` answered (`app.pid`); `launcherStart` again; the run is taken up (the event `run.resumed`) and, the file written, ends `done`.
28. `start` with an opener that cannot be started (a fake that throws): the line is the one of a start whose page was opened, with `opened` true, and nothing is said of the opener.

The wiring (`src/app/wiring.ts`, through `deps`):

29. `extensions(root)` on a company with a module: the sections, the health checks, the validators and the report handlers that the module registered, and the roles of those validators. On a company with a `transports.json` and no module: the three lists are empty, `validators` knows no role, `reportHandlers` is empty, and the ids are `bridge` and those of the file. After each call nothing is open: the ledger of the root can be removed on Windows, and a second call works.
30. `serve`, `launcher.start`, `launcher.stop` and `launcher.probe` act on the root they are given: with a second company beside the first, nothing of the first is read, written, started or stopped. `launcher.probe` of a root with `server.port` 0 and no `server.json` gives `port: null` and asks nothing.
31. `extensions(root)` on a company whose module throws when imported: it rejects with `company/modules/{path}: …`, and nothing stays open.

The structure (`test/app/structure.test.ts`), each rule a test:

32. No file under `src` outside `src/app` imports `src/modules`; nothing outside `src/app` imports `src/app`, the one line of `src/cli/wiring.ts` aside.
33. A file of one area imports another area only through its `index.ts`, the one line of `src/cli/wiring.ts` aside.
34. An area imports only areas of an earlier step (the table of §4), the one line of `src/cli/wiring.ts` aside.
35. No file under `src` has more than 400 lines.
36. Every export of every area's `index.ts` is an export of `src/index.ts`, and nothing else is.
37. Under `src`, `Date.now(` is in foundation's `systemClock` only; `shell: true`, `execSync`, `execFileSync` and `spawnSync` are nowhere; and no file names a program of the platform's shell: a file name that ends in `.cmd` or `.bat`, as an argument of a spawn or the value of a config may be. The two endings alone, as the message that refuses them has them (§6.5.6), are not a name: the test looks for a word before the dot.
38. No relative import under `src` and `test` ends in `.js`.
39. Every path the Files tables of section 7 name is there, and every file under `src` is in the folder of one area of §3, or is `src/index.ts`. A path with a wildcard that matches nothing is not a failure: the areas of a later step write their tests there. A path without a wildcard must be there.
40. `tsconfig.json` has `erasableSyntaxOnly: true` in its `compilerOptions` (§2.1, D37): the typecheck itself refuses an enum, a namespace and a parameter property.

#### Against the scope text

The scope text of the brief and this document say different things in five places; this document holds.

- *`createApp(companyDir, options)`.* It is `openApp(root, options)`.
- *Tests with a fixture company under `test/app`.* The fixture is made by `makeWorld` and its `files` (§7.1), in a temporary folder: nothing but the tests is committed under `test/app`.
- *Start and stop of a real detached process, and a restart that resumes what was open.* Tests 14 and 27, with the real `spawn` and the real server. The other tests of the launcher use the fake.
- *Start (a detached server process and a pid file); stop (by the pid file, gracefully, never by a process name).* The file is `server.json`: the pid, the port, the token, when the server started, the root and the version. `stop` asks the server over HTTP and stops only a pid the server named over HTTP, never one read from the file alone; a stale file is removed and said (§6.21).
- *The CLI commands serve, start, stop and status from the earlier step call these: replace their stubs here.* The stub is `deps` of `src/app/wiring.ts`: this area writes the real one there. `src/cli/main.ts` and the one line of `src/cli/wiring.ts` are not touched (§7.11).

### 7.14 example: the example company

**Builder: example. Step 8. Paths: `examples`, `test/e2e`.**

This area has no declarations and no exports: it is a company, not code of the kernel.

#### Files

The layout is §6.22. Each config file is valid as §6.5 says; the two charters are short markdown that says what the role reads, what it writes and what must hold. `README.md` of the example says, file by file and field by field, what every config file holds and why each value is what it is (§6.22).

#### What the example calls

The package's types, with `import type` from `@danikeyev/foreman`, in `company/modules/desk.ts`. Nothing at runtime: the fake worker is plain Node.

#### The tests the example must have (`test/e2e`)

Each test copies `examples/research-desk` to a temporary folder, without `company/state`, sets `server.port` to 0 in the copy (§2.4), and runs it there.

1. The example loads: `openApp` and `startServe`, and `doctor` finds no problem.
2. The whole pass with the bridge: `run start` of `brief`; the fake worker, a session started with `--entry` (§6.22), takes the tick of `draft` and reports, then the tick of `review`; the run is `waiting` at `release` with a to-do; `run continue`; the run is `done`. Both files are where the prompts said.
3. The validators: a report without `## Findings` is refused with a message that names it; a verdict that is not JSON is refused.
4. The report handler: lines under `## Follow-ups` in the researcher's report become parked tasks of the researcher.
5. The pass with the headless transport `fake-cli` in force: the run reaches `waiting` with no hand.
6. Through the command line as a child process (`process.execPath` and `src/cli/main.ts`): `task add`, `tick next --as ann`, the fake worker's report, `tick done --ok`, `job show` says `done`.
7. The page: `GET /` is 200; `GET /api/state` has the cards of the nine kernel modules and of the example; `GET /media/researcher/{report}` gives the report's text.
8. `timer on role:researcher`: at the moment, a task of the researcher is queued; a second moment with the first task still queued queues nothing.
9. A report with `Needs the operator: …` puts a to-do in **For you**.
10. `usage` after the pass: two jobs, and the attempts with their time.
11. A restart in the middle of the pass: the server is stopped hard while the run is at `review`, and started again; the run goes on to `waiting` at `release`, and to `done`.

#### Against the scope text

The scope text of the brief and this document say different things in three places; this document holds.

- *Every config file carries a comment on every field.* The documentation is in the `README.md` of the example, file by file and field by field: JSON has no comments, and the loaders stay strict (§6.5.2).
- *A fake worker: a small script that takes jobs from the queue.* It does, as a session started with `--entry` (§6.22). The headless transport of the example starts the same script with `--prompt-file`.
- *See the three stages finish in order and the two roles get their tasks.* They get their ticks: each stage of the pipeline is the work of a tick of one role, and test 2 sees them finish in order. Their tasks come from their schedules, which are off until the operator turns them on: test 8 turns one on.

### 7.15 docs: the quick start and the company guide

**Builder: docs. Step 9. Paths: `README.md`, `docs`, `test/docs`.**

This area has no declarations and no exports.

#### Files

| File | What it holds |
|---|---|
| `README.md` | What Foreman is, its status, the quick start, a map of the docs, development, the license |
| `docs/COMPANY-GUIDE.md` | How to write a company: the files of §6.5, a role and its charter, a pipeline, a transport, a module |
| `docs/ARCHITECTURE.md` | This document, brought in step with what was built and rewritten for a stranger (below) |
| `test/docs/*.test.ts` | The tests that keep the docs true |

**The quick start** in `README.md` is what a newcomer runs alone in five minutes, each step one command, and each command was run in a temporary folder before it was written here:

1. Install. The package is `@danikeyev/foreman`; while it is not published, it is installed from a checkout: `npm ci`, `npm run build`, `npm install -g .`. The command is `foreman`.
2. A company: `foreman init` in an empty folder, or a copy of `examples/research-desk` into one.
3. Check it: `foreman doctor`.
4. Start the console: `foreman start`. The page opens.
5. One pass of work: **Start a run** on the page, or `foreman run start`. Then a worker session is opened with the text of `foreman automation print`; it does the jobs, and the report is on the board.
6. Stop: `foreman stop`.

Before the quick start the README gives the name of the package, one paragraph of what Foreman is (§1.1) and its status: version 0, installed from a checkout while it is not published. The quick start says in one line what the process never does (§1.1), and it names the example folder. After it come a map of the docs, development (`npm run check`) and the license.

**The company guide** walks through one company from `init` to a pipeline with an operator stage, with every file of §6.5 as it is, and points at the example. It has a section for each of these, in this order:

1. The company folder, and every config file with every field.
2. What a role's prompt contains, and how to bound a task.
3. The report protocol.
4. The board and the to-dos.
5. Timers and schedules.
6. The pipeline and its stages.
7. Transports and the worker procedure.
8. The console and its cards.
9. The module registry.

And a last section that says plainly what version 0 leaves out (§1.4). The guide explains in its own words, for somebody who has not read the code. Where a reader needs an exact text (a message, a table, the rules of the fields), it links to the section of `docs/ARCHITECTURE.md` and copies nothing.

**This document at the docs step.** `docs/ARCHITECTURE.md` is brought in step with what was built, and rewritten for a stranger. Sections 0 to 4 and 7, which speak of builders, steps and reviews, become a description of how the kernel is put together: the areas, the rule of the dependencies, the files of each area, what each area exports. After it no file of the repository speaks of how the code was written: of who wrote an area, of the steps of the build or of a review. The word builder is left only where it means the prompt builder (§6.6.1), and step only where it means a stage of kind `step`, a turn of the worker procedure (§6.14) or the step of an algorithm. Sections 1, 5, 6 and 8 stay: a contract that was not built as it says is changed to what was built, and what was not built is dropped and named in §1.4. The tables the tests read stay where they are: the SQL of §6.1, the prompt of §6.14, the routes of §6.16, the commands of §6.18, the codes of §6.20 and the events of §6.24.

#### What docs calls

Nothing. Its tests call every area.

#### The tests docs must have (`test/docs`)

1. Every command of `README.md` and `docs/COMPANY-GUIDE.md` is in `COMMANDS`, with its arguments.
2. The route tables of §6.16 equal `ROUTES`, one row an entry: every row whose path begins with `/api/`, the row of a module's route left out, with its path up to `?` (the query string is no part of a route) and its token as the column says. The rows of **Reading** are routes without the token.
3. The command tables of §6.18 equal `COMMANDS`, entry by entry; the two rows of `tick done` are one entry, with the flags of both. `name` is the words of the first column before its first `{…}`. `usage` is the first column as it is written, without its quotes, then the flags of the arguments cell in their order, each as the cell writes it without its quotes; a cell that names no `--flag` adds nothing. So `tick next` has the usage `tick next --as {name} --role {id} --kind {tick or task}`, and `timer set {id} '{spec}'` has `timer set {id} {spec}`.
4. The codes of §6.20 equal `HEALTH_CODES`.
5. The events of §6.24 equal `EVENT_KINDS`.
6. The SQL block of §6.1 equals `MIGRATIONS[0].sql`, blank line for blank line, and applied alone it makes every table of §6.1.
7. The prompt of §6.14 equals `automationPrompt` of a company without the file.
8. The example's five config files (`company.json`, `roles.json`, `pipeline.json`, `transports.json`, `instructions.md`) load without an error.
9. `README.md` has the six steps of the quick start and names the example.
10. The text of the repository (`src`, `test`, `docs`, `examples`, `scripts`, `smoke`, `README.md`) has no personal path (no absolute path of a user's folder and no path of a checkout elsewhere on a disk), no email address, and no figure measured on a private system: no number written right before the word `token` or `tokens`.
11. Every command of the quick start from the second step on runs in a temporary company, through the entry of the command line (`process.execPath` and `src/cli/main.ts`), and prints one line with `ok: true`. The company is a copy of the example with `server.port` set to 0 (§2.4); `start` is run with `--quiet`, so that no page is opened on the machine of the tests (§6.21); the server it started is stopped with `stop` before the folder is removed, whatever became of the test. The first step is run by no test: it changes the machine.
12. Every block of `docs/ARCHITECTURE.md` that begins `// path: src/` equals its file, line for line; every block that begins `// excerpt:` is part of the file it names, declaration for declaration.

#### Against the scope text

The scope text of the brief and this document say different things in two places; this document holds.

- *A quick start: install, copy the example, check it, start the console, stop.* The quick start has those steps and one more between start and stop, because a console that shows nothing teaches nothing: one pass of work, with a run started and a worker opened (above).
- *`docs/ARCHITECTURE.md` brought in step with what was really built: keep the ownership table, now with the files that exist; keep the contracts; drop what was not built and say so.* So it is, and more: the parts that speak of how the code was built are rewritten for a stranger, because nothing in the docs may refer to builders, steps or reviews (above).

### 7.16 smoke: the pack smoke

**Builder: smoke. Step 9. Paths: `scripts`, `smoke`, `test/smoke`.**

This area has no declarations and no exports.

#### Files

| File | What it holds |
|---|---|
| `scripts/copy-web.ts` | Copies `src/web` to `dist/web`; fails when `src/web/index.html` is not there |
| `scripts/smoke.ts` | As it is, with one copy more (the example beside the consumer) and one check more: the installed package has `dist/web/index.html` |
| `smoke/consumer.ts` | The consumer's scenario below |
| `test/smoke/*.test.ts` | The tests |

**The build** must run the copy after `tsc`. `package.json` is the integrator's: the result of this area says that `scripts.build` must become `node scripts/clean-dist.ts && tsc -p tsconfig.build.json && node scripts/copy-web.ts`. Until then `dist/web` is not there, and the smoke fails on its new check: that is the expected state, and the result says so.

**The consumer's scenario** (`smoke/consumer.ts`), with the installed package alone:

1. A temporary company: a copy of `examples/research-desk`, without `company/state` and without `company/reports`. `scripts/smoke.ts` copies the example beside the consumer when it copies the consumer out of the source tree; the consumer copies it again into its own temporary folder, so that what it runs is never the example of the repository. It sets `server.port` to 0 in its copy (§2.4), so that the `doctor` of step 6 asks only the port of the server the consumer started.
2. `openApp`, then `startServe` on port 0.
3. `GET /api/health` answers.
4. A task of the `researcher` role is queued through the public API; the example's fake worker, started with `--entry` (§6.22), takes it from the queue, writes the report and reports.
5. The job is `done`: one validated outcome. Its usage row is there, and `GET /api/state` has the job.
6. The installed command line: `{node} {the installed dist/cli/main.js} doctor --root {the company}` prints exactly one JSON line, and it says `ok: true`.
7. Stop, close, remove the folder; print `{ "ok": true }`.

#### What smoke calls

The public API, by the package's name only: the consumer is copied out of the source tree and nothing else can satisfy its import.

#### The tests smoke must have (`test/smoke`)

1. `package.json`: `files` is `["dist"]`; `exports["."]` is `./dist/index.js` and `./dist/index.d.ts`; `types` is `./dist/index.d.ts`; `bin.foreman` is `./dist/cli/main.js`.
2. `scripts.build` runs `clean-dist.ts`, `tsc -p tsconfig.build.json` and `copy-web.ts`, in that order.
3. `scripts.check` runs the typecheck, the tests, the build and the smoke, in that order; `scripts.test` covers `test/**/*.test.ts`.
4. `dependencies` is absent or empty; `devDependencies` is `typescript` and `@types/node`.
5. `scripts/smoke.ts` checks `dist/web/index.html`, and copies the example beside the consumer.
6. `smoke/consumer.ts` imports the package by its name and nothing relative.
7. `scripts/copy-web.ts` and `scripts/smoke.ts` pass `node --check`.
8. `smoke/consumer.ts` starts the fake worker of the copied example with `process.execPath` and `--entry`, the installed `dist/cli/main.js`; it starts no command through a shell.

#### Against the scope text

The scope text of the brief and this document agree on what the smoke proves. Two places say more here: the example is copied by `scripts/smoke.ts` and once more by the consumer (the scenario, step 1); and `package.json` is not this area's to change, so the copy step of the build is asked for and not made (above). The brief's list of what nobody touches names `scripts` and `smoke` as it names them to every area: they are this area's own paths (§2.6, §3).

## 8. Decisions taken

Every question the brief left open is answered here with the default this contract takes, and the alternative an operator may prefer. An alternative is a change to this document before an area is built, or a migration after it.

**D1. How do commands reach the ledger?** Decision: every command of the command line writes the ledger directly, as the same user, without the token and without the server. Only the launcher's commands and the page talk HTTP. Alternative: every command through HTTP, so there is one door to guard; then nothing works while the server is down.

**D2. One table for the queue, or several?** Decision: one table `jobs` with a `kind`, for ticks, for tasks and for the operator's to-dos; one implementation. Alternative: a table a kind, with one state machine shared by three sets of rows.

**D3. When a tick and a task are both ready, which goes first?** Decision: when a tick and a task are both ready, the kind leased last goes second; the last kind is kept in the ledger, so workers in different processes alternate. Alternative: role tasks always first (then a busy role starves the pipeline), or one queue by age alone (then a burst of tasks holds a run's ticks for the length of the burst).

**D4. What is parking a job?** Decision: `parked` is a state: nothing leases the job, the board shows it in **Queued** as parked, and only the operator makes it ready. Only a task is parked: a tick is its run's to hold (§6.2.10). Alternative: a `queued` job with `availableAt` ten years ahead, which hides it among the jobs that are due.

**D5. What can be retried, and what can be cancelled?** Decision: `retry` starts a fresh cycle (attempts at 0) for a task that is `queued`, `parked` or `failed`; a tick is retried only through its run; `cancelled` and `done` are final. Alternative: a retry of a cancelled or rejected run from the stage where it stopped.

**D6. What happens when the operator cancels a job a worker holds?** Decision: a request (`cancelRequested`). The job becomes `cancelled` when the worker reports (and its report is refused) or when its lease runs out; the headless transport stops its child within a look. A parent that becomes `cancelled` takes its children. Alternative: cancel at once, which throws away work that may be finished and fights the lease.

**D7. Can a lease be renewed?** Decision: no renewal in version 0. An attempt ends within its lease; a worker that needs longer reports `--fail` with the reason, and the operator may raise `queue.leaseMinutes`. Alternative: a `renew` command, and a headless transport that renews while its child runs.

**D8. Does the time a tick waits for a worker count against its stage?** Decision: a `job` stage has no time limit and no cap on its waiting: waiting is not work. A `step` stage has `limitMinutes` on its own work. Health says when nobody comes (`worker.overdue`, `worker.absent`). Alternative: an optional `waitMinutes` on a `job` stage, after which the stage fails with a message that says nobody came.

**D9. How many runs may be going on at once?** Decision: one run runs at a time; `run start` always queues and never refuses; a waiting run gives the pipeline up. Alternative: refuse a second start while one runs, or let several run at once with a setting.

**D10. What does the routine do while a run is going on?** Decision: skipped, with the reason in the event log. Alternative: queued, so a backlog builds.

**D11. What does a timer do after a downtime, or after the clock jumps forward?** Decision: a moment that passed fires once, at the first check; the next counts from now when more than one was missed, and from the due moment otherwise, so there is no drift. The schedule moves in the transaction that runs the action, which is synchronous. Alternative: catch up every missed moment, or skip every missed moment.

**D12. What happens when a timer's action fails?** Decision: the moment is spent and the error is on the timer. Alternative: try again at every look until it succeeds, which floods when the cause stays.

**D13. What happens to the timers when the machine's zone changes?** Decision: not detected; each timer corrects itself at its next firing. Alternative: recompute every timer at the start when the machine's offset changed.

**D14. Where does each setting live?** Decision: each setting has one home. The structure of the company is in the files; what the operator changes while it runs (`transport`, `queue`, `worker`, the timers, a module's section) is in the ledger and has no key in the files. Alternative: a ledger value laid over a file value, key by key, which is how one setting comes to say two things.

**D15. How are ids made?** Decision: `{prefix}{n}`, the prefix from the company file, the number from a counter; an id is opaque everywhere else and no kind is inferred from it. Alternative: a time in a run's id; whole patterns in the company file, which the kernel then cannot generate from.

**D16. Where do the command strings of a prompt come from?** Decision: five templates in `company.json`, with placeholders; their defaults are the command line's own words. Alternative: only the words that start the command line in the file, and the rest of each command string written in the prompt builder.

**D17. Which fields does `roles.json` have?** Decision: ten fields, all given, named `id`, `name`, `purpose`, `charter`, `defaultTask`, `writes`, `commands`, `rules`, `manages`, `scheduleDefault`; a report's path must hold `<job>`. Alternative: optional fields with defaults, and the report's path fixed by the kernel.

**D18. Who validates a role's report?** Decision: one a role, registered by a module, optional; a role without one gets the built-in check alone, and health says so. Alternative: a validator for every role, and the server refuses to start without it.

**D19. Which line of a report asks for the operator?** Decision: tolerant (a list marker, bold, any case); the same title twice in one report opens one to-do; a report is scanned when it is a task's, or a tick's that ends in `.md`. Alternative: the exact prefix only, and one to-do a line.

**D20. What is a role's memory?** Decision: the report of the role's newest `done` task, while its file is there. Alternative: the report of a failed task too.

**D21. How large may a prompt be?** Decision: 16,000 characters for the whole prompt, 6,000 for a task's text, 40, 20, 20, 30 and 30 for the lists; over a cap is a refusal that names its numbers. The charter is a path. Alternative: higher caps, or cutting instead of refusing.

**D22. How does a prompt say what a job may change?** Decision: the kernel looks for it in a task's text and writes the last rule of the prompt; a tick's authority is its stage's field. Alternative: no rule from the kernel, and each charter says what it allows.

**D23. How does one role delegate to another?** Decision: the grant is `manages` in `roles.json`; a worker delegates with `--parent` and `--as`, holding the parent. It is a guardrail and not a wall: every command runs as one user. Alternative: grants in the ledger, changed by a command.

**D24. Which kinds of stage are there?** Decision: `job`, `step` and `operator`; a step that acts outside the company folder needs an `operator` stage before it. Alternative: one kind of stage with optional parts.

**D25. Is a rejected run a failed one?** Decision: a run state of its own, reached when the operator says no at a gate; only a `failed` run can be retried. Alternative: count a rejection as a cancellation.

**D26. How is the page made?** Decision: cards are HTML rendered on the server with an escaping tag; the page is a generic shell that carries out what the attributes ask. Alternative: render in the browser from the state document; then a company module cannot add a card without shipping a script.

**D27. Which cards does the page have beyond the ones the brief listed?** Decision: a **Runs** card (the run with its stages and its logs) and a **Timers** card (every timer, the routine and a module's included). Alternative: the run inside the tick queue card, and the timers inside the roles card and the settings card.

**D28. What may a company module import?** Decision: types only, with `import type`; what it uses at runtime it receives as its `ModuleApi`: the `html` tag, the errors, the clock, the paths, `addEvent`, and `query` and `queryOne` to read (D66). Alternative: an import of the package by name at runtime, which needs a build before the example can run from the sources.

**D29. How many transports are in force for a company?** Decision: one transport is in force for the whole company, a setting; a headless transport watches the queue, and the pipeline never calls a transport. Alternative: a transport for each role, which needs a field outside the ten of `roles.json`.

**D30. How many serve processes may a company have?** Decision: one serve process for a company. Alternative: several, with the work divided between them.

**D31. What bounds a worker's sitting?** Decision: tracked in the ledger by the worker's name, with budgets from the flags or from `worker.maxJobs` and `worker.maxMinutes`. Alternative: a `worker` command without memory, and no bound on a sitting.

**D32. Is there a pause for every worker?** Decision: not in version 0; `worker stop` names workers, and an operator cancels a job to stop it. Alternative: a flag of the queue that hands out nothing.

**D33. Is anything removed from the event log?** Decision: nothing is removed in version 0. Alternative: a cap, with the oldest events dropped.

**D34. Is there an `init` command?** Decision: there is one, and it writes a company that works without overwriting a file. Alternative: none, and the guide says to copy the example.

**D35. How is the server stopped?** Decision: gracefully, through `POST /api/stop` with the token the server wrote to `server.json`; the pid is killed only when that fails. Alternative: the pid only, which on Windows ends the process at once.

**D36. Which port, and which state folder?** Decision: 8787, and `company/state`. Alternative: another number, or a folder outside the repository.

**D37. Who owns a file two areas need, and which compiler option guards the syntax?** Decision: no file is written by two. The wiring of the command line is `src/app/wiring.ts`, app's, and one line in `src/cli/wiring.ts` that re-exports it, written beforehand and changed by nobody. `src/index.ts` is the integrator's from the start, and `NAME` and `VERSION` are foundation's, so that the public API is whole before any area is built. `erasableSyntaxOnly` goes into `tsconfig.json` on the shared request that the builder of foundation makes in its first result: TypeScript 7.0.2 knows it and it refuses what Node cannot strip. The integrator applies the request before the check of step 1, and the typecheck of every check after that enforces the rule (§3, §7.1). Alternative: a stub of the wiring inside cli's folder that app replaces, which breaks the rule that a builder writes under its own paths only; or a dynamic import with a computed path, which the build does not rewrite.

**D38. Who owns the test helpers?** Decision: one set, in `test/core/helpers`: inside the test root of foundation, so its builder may write them and no other builder may; the other areas import them. The fake worker program is one of them. Alternative: a folder of its own outside every test root, which no builder may write; or a set an area, fifteen times the same fakes.

**D39. How is this document kept true?** Decision: the route table, the command table, the codes, the events and the migration are data in the code, and the docs test compares them with this document; a structure test keeps the import rules. Alternative: trust and review.

**D40. Who writes the usage rows, and when?** Decision: `job_attempts`, written by the queue in the transaction of the lease and of the end of the attempt. Alternative: a listener on the events of the queue, which loses a row when the process dies between the two.

**D41. Is every success a 200, and does one path take both a worker's report and a to-do's Done?** Decision: 200 for every success. `POST /api/jobs/{id}/done` takes a worker's report and a to-do's Done. Alternative: a status by meaning (201, 202), and a path a kind.

**D42. How often does the to-do for a job nobody comes for open?** Decision: once for a job, for ever. Alternative: once each time the operator closes the to-do.

**D43. When is a config file read?** Decision: `company.json` and `transports.json` when a process starts; `roles.json` and `pipeline.json` at every use. Alternative: all four at every use, which lets a transport's command line change under a server that runs; or all four at the start only, which makes a new role wait for a restart.

**D44. How is the company's folder found?** Decision: `--root`, else `FOREMAN_ROOT`, else the working folder. Alternative: a company chosen by name from a folder of companies.

**D45. Where do the declarations of a contract stand in this document?** Decision: section 6 shows the lines a contract is made of; section 7 has the whole block of each file. A line of section 6 is a line of section 7. Alternative: section 6 without code.

**D46. What does `doctor` call a failure?** Decision: a problem makes it exit 1; a warning does not. Alternative: a warning fails too.

**D47. Which files does `/media/` serve?** Decision: `company/reports` only, and only by an extension list. Alternative: the whole root, which puts every file of the repository behind a GET.

**D48. Is a report accepted after its lease ran out?** Decision: refused: a report expires the leases first. Alternative: accepted while the row still says `leased`, which saves an attempt when nobody else took the job.

**D49. When are the queue's limits read?** Decision: `maxAttempts` is copied to the job when it is queued; `leaseMinutes` is read at each lease and the backoff at each release. Alternative: copy all three at enqueue.

**D50. In what order are the jobs of one kind leased?** Decision: what the operator or a role asked for goes before what a timer queued, then the oldest first. Alternative: age alone.

**D51. How does the operator answer a gate?** Decision: marking the to-do done continues the run; cancelling it rejects the run; the two commands do the same. Alternative: the commands only.

**D52. When is a run's owner gone?** Decision: no pid, a dead pid, or a heartbeat ten minutes old; and the pid of this very process when no engine in it follows the run, which the next start takes up at once (§6.3.5). Alternative: one minute, which a busy step can miss.

**D53. How is a headless transport's command given?** Decision: an array of arguments with placeholders, the prompt through a file, no shell, so no `.cmd` or `.bat`. Alternative: a command line parsed by the kernel, or a shell.

**D54. What happens to a role added while the server runs?** Decision: its tasks can be queued at once; its timer is there at the next start. Alternative: reread the roles at every look.

**D55. May a to-do be handed to a worker?** Decision: never leased, never parked, never retried: `open`, `done` or `cancelled`. Alternative: a to-do that can be handed to a worker.

**D56. Where does a headless transport come from: the config file, or a module?** Decision: `transports.json` names command lines, and the kernel makes a transport of each; a module registers one only for a transport that is code. Alternative: every transport from a module, and no file.

**D57. How are hooks called?** Decision: by the engine, in the server, from the event log at the end of each look; a transition made by a command or by the page is hooked within one look. Alternative: called by whichever process makes the transition, which would load every company module into every command.

**D58. How is the ledger migrated?** Decision: `PRAGMA user_version` is the version; one ordered list in the kernel, additive only, never edited once shipped; applied inside the one `BEGIN IMMEDIATE` transaction with which every opening begins, so a ledger is never half migrated, and a ledger another process holds is refused as `ledger.locked` after the busy timeout. Alternative: a table of the migrations applied, with a checksum of each, which notices an edited migration at the cost of a table and a rule more.

**D59. Where does the token come from?** Decision: the server makes it at every start (24 random bytes in hex); it travels in the header the company names (`tokenHeader`, `X-Foreman-Token` by default), stands in the page's own HTML, and the launcher reads it from `server.json`. No command of the command line needs it. Alternative: a token the operator writes and keeps, which survives a restart but lies on the disk in clear and is one more secret to protect.

**D60. Who may reach the server?** Decision: `127.0.0.1` only, the `Host` checked, no CORS header; the token guards every POST. Alternative: the other addresses of the machine too, with the token as a password, which puts the reports and the power to queue a prompt on the network.

**D61. When is a prompt made?** Decision: once, when the job is queued, and stored whole in the ledger: a tick's prompt names its run, and a charter changed later does not change a job that waits. Alternative: built at each lease, so a new charter reaches the jobs already queued, at the cost of a prompt nobody can read before the lease.

**D62. What happens in a folder without a company?** Decision: `openCtx` makes one of the defaults, for a library and a test; the command line refuses it with the message that names `init`. Alternative: a command line that silently makes a company of the defaults in whatever folder it is run.

**D63. Where does the worker procedure live?** Decision: `automation.md` in the company folder, over a default text in the kernel, printed by `foreman automation print` with its five placeholders filled. Alternative: the kernel's text only, which a company cannot change without a new version; or a procedure typed into a scheduler, outside the repository.

**D64. What is the example company?** Decision: `examples/research-desk`: two roles, a researcher and a reviewer; one pipeline, `brief`, of three stages, ending in an operator stage; one headless transport over a fake worker; one company module. It calls no model and needs no network, so the end-to-end tests run it. Alternative: an example that calls a real model, which needs a key and cannot run in a test.

**D65. Where the scope text of a brief and this document differ, which holds?** Decision: this document, named or not: the last part of each area names the differences that were known (§2.6), and a builder names in its result one it finds that is not there. Alternative: the scope text, which was written first, but not against the signatures.

**D66. What may a report handler change, and how does module code read the ledger?** Decision: a handler has three tools, `openTodo`, `createTask` and `park`: the queue's own functions, inside the transaction of the acceptance. Module code reads any table through `query` and `queryOne` of its `ModuleApi`. It writes no row by hand and changes no file (§6.9, §6.15). Alternative: `execute` and `tx` given to every module, which lets one write a kernel table around its state machine.

**D67. Where is the rule of the external steps checked?** Decision: by the engine, before it claims a run, with the registered steps; a run refused there fails before any stage starts (§6.3.11). What a command line gets of the modules has no step, so `startRun` and `doctor` make no check of it. Alternative: the check when `pipeline.json` is read, where nobody can tell whether a step is `external`.

**D68. How does the page learn of a change made in the server's own process?** Decision: `onChange` on the queue, on the engine and on the timers; the composition root connects the three to `changed()` of the server's handle (§6.17). Alternative: the stream waits for its look at the ledger, which sees only what another process committed.

**D69. What lines does a to-do hold?** Decision: `openTodo` takes `task` lines. The to-do of a report holds its whole line; left out, the title is the one line (§6.2.11). Alternative: no lines for a to-do, the title alone.

**D70. Can a tick be parked, and what happens to a tick the operator cancels by hand?** Decision: a tick is never parked; its run is retried or cancelled. A tick cancelled while its stage waits fails the stage with a message that says to cancel the run, and a retried run makes a new tick (§6.2.10, §6.3.2). Alternative: a new tick at once, which undoes what the operator asked for, for ever.

**D71. What does a `tx` inside a `tx` do when the inner change throws?** Decision: the inner change alone is undone, back to a savepoint; the outer change goes on, or is undone by its own throw (§4, §7.1). Alternative: the inner failure ends the whole transaction, which the caller never asked for.

**D72. How does `serve` end?** Decision: `serve` resolves when the server listens and gives `done`; the command prints its line then, awaits `done`, and returns 0. The process ends by itself, and `main.ts` gives the code to `process.exitCode`; nothing calls `process.exit` (§7.11). Alternative: `process.exit(0)` after a stop, which can cut the closing of the ledger short.

**D73. How is a field of a list written in a form, and on the command line?** Decision: as one text, its items separated by commas. The page sends the text; `changeSettings` takes an array or a text (§6.23). Alternative: one input an item, whose number the page cannot know before a section is read.

**D74. Is a module an origin of a job or of a run?** Decision: no. The six origins name the road through which a job was queued (§6.2.2), and a module goes through one of them. Alternative: an origin `module`, which says who wrote the code and not who asked for the work.

**D75. What counts as a visit of a worker?** Decision: every road by which a job is taken notes one: the loop, `tick next`, `POST /api/jobs/next`, and the **Take** of the page, `POST /api/jobs/{id}/lease` (§6.13). Alternative: the loop alone, which makes a worker on `tick next` look absent to health.

**D76. Which kind goes first when nothing was ever leased?** Decision: the tick, because it holds a run (§6.2.4). Alternative: the task, or the older job whatever its kind.

**D77. Where may a placeholder stand?** Decision: `<day>`, `<job>`, `<role>` and `<run>` in a path of `writes` and of `reads`, and `<run>` never in `roles.json`; a `{word}` in the five command strings. In a line of text a placeholder is refused (§6.5.4). Alternative: filling them wherever they stand.

**D78. Where is the example documented?** Decision: in its own `README.md`, file by file and field by field. JSON has no comments, and the loaders refuse a field nobody knows (§6.22). Alternative: comments inside the files, which would make them no JSON.

**D79. What does the quick start show?** Decision: six steps, with one pass of work between start and stop (§7.15). Alternative: four steps, which end on a console that shows nothing.

**D80. How does a card get the fields of the settings?** Decision: the context of a card carries the sections in force, `settingsSections`, which the server gives it from what the composition root collected (§6.15). Alternative: a key of the state document, which the page does not read; or the settings card asking each area itself, which leaves out the sections of the company's modules.

**D81. Who starts the child of a headless transport?** Decision: the transport does, with node:child_process `spawn`, unless a test gives a fake; and it passes `windowsHide: true` and `shell: false` in the options, whatever the spawner is (§6.12). Alternative: a spawner given by the composition root, which every test would have to give too.

**D82. When does the `validate` of a settings section run?** Decision: at a write alone, in `changeSettings`, after the fields; `readSettings` checks the stored fields and runs no `validate` (§6.23). So a value that was right when it was written and is not any more, the id of a transport removed from the file, is read as it is, and health reports it. Alternative: at a read too, which makes the settings of a company an error as soon as a transport is removed from its file, and so closes the page that was to change it.

**D83. What does `startServe` do when the port is taken?** Decision: it listens before anything is started, and a step that throws undoes what the steps before it started, as `stop()` does (§7.13). So `serve` on a taken port ends with the code 1 and leaves nothing running. Alternative: the engine, the transport and the timers first, which would leave them running after the failure, or need a stop of what never fully started.

**D84. When does the engine take up a run whose owner is gone?** Decision: at its start and at every look at which it follows no run, before it claims one (§6.3.5). Alternative: at the start alone, so a run whose owner died while a server was up waits for a restart.

**D85. What port does a launcher command ask when `server.port` is 0?** Decision: the `port` of `server.json` when there is one, and nothing when there is none: then `doctor` probes nothing and makes no finding of the server (§6.21). So no test asks the 8787 of the machine. Alternative: always the port of the file; then a company with port 0 gets a second server from `start`, and no `stop` finds the first.

**D86. What does a copy do when the page has no clipboard?** Decision: the text is selected on the page and a toast says so; nothing is sent (§7.2). Alternative: nothing, which leaves the one way to copy a prompt silent on a page that is not secure, or when the browser refuses the write.

**D87. May a builder add a file the Files table of its area does not name?** Decision: yes, under the paths of its area, with a shared request for the row of the file; the structure test checks that every file under `src` is in the folder of one area and that every path the tables name is there (§2.2, §7.13). Alternative: a test that refuses every unnamed file, which stops a split the rule of 400 lines asks for until the integrator comes.

**D88. Which fields of a `job` stage may be left out?** Decision: `authority`, which is `propose` then, and `reads`, `notReads`, `commands` and `rules`, which are empty lists then; `role`, `task` and `writes` are needed, and so are `uses` and `limitMinutes` of a `step` (§6.5.5). Alternative: every field given, as `roles.json` has it, which makes a stage carry four empty lists to say nothing.

**D89. How does the command line learn what the company's modules add?** Decision: from `extensions(root)`, which opens an app of the root, reads it and closes it: a promise, never null, and with no module it gives the transports of `transports.json` as ever; each function of the wiring takes the root as `runCli` resolved it (§7.11, §7.13). Alternative: a synchronous loader of the modules, a second way to load them; or wiring without a root, which serves whichever company the working folder holds.

**D90. Does `start` open the page when the server of the company runs already?** Decision: yes. Without `--quiet` the page is opened whenever this company's server answers, at step 1 or at step 3: the operator who runs `start` asks for the console (§6.21). Alternative: opening only after a server was started, which answers `alreadyRunning` without the page that was asked for.

