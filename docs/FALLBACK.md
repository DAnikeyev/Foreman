# Fallback: what happens when something goes wrong

Today every attempt that ends badly counts, with one backoff whatever failed; a worker edits the root in place; the
ledger is one file, copied by hand. This page sorts a failure into classes and says of each whether the attempt counts,
how long the wait is and who is told; how a role goes to its next transport while one is spent; how the files of a job
are kept apart; and the ledger, checked and brought back. Nothing of it is built. Section numbers are those of
`ARCHITECTURE.md`; what is said of SQLite, of Node and of git was read on 2026-12-13 from the pages named at the end.

## What happens today

- An attempt is spent at the lease, not at its end (§6.2.5). One that ends badly returns to `queued` after
  `queue.backoffMinutes` (`[1, 5, 15, 60]`), and `failed` at the third (§6.2.6). One backoff whatever failed: a file of
  `writes` missing (§6.2.8), a program that is not there, a lease that ran out (§6.2.7), and the server's stop (§6.12).
- Who is told is health, on the page and by `foreman doctor`: `job.failed`, `run.failed`, `job.lease-lost` and
  `transport.failed`, each a warning (§6.20). Nobody is woken.
- A worker edits the root in place. The write-set check refuses a file changed outside the `writes` of the job (§6.2.8),
  and nothing else keeps two jobs from writing one file at once; a job that fails leaves what it wrote.
- The ledger is one SQLite file in the write-ahead log mode (§6.1), copied by hand. `doctor` reads the config files and
  the port, and not the ledger's own integrity.

## Three classes

| Class | What it looks like | The attempt | The wait | Who is told |
|---|---|---|---|---|
| The job's | The worker reports `--fail`, or code refuses the report and the worker gives up | Counts, as today | `queue.backoffMinutes` | `job.failed` after the last; `run.failed` for a tick |
| The worker's: the program | A child ends without a report and with a code other than 0 | Does not count | None | `transport.broken` after three in a row, a problem |
| The worker's: the network | The worker hands the job back: `tick done {id} --defer "{reason}"` | Does not count | `queue.deferMinutes`, 5 | `job.deferred`, a warning the third time |
| The plan's | A child ends with the line that says its transport is spent | Does not count | Until the moment the line names | `transport.spent`, a warning |

- **One transition for all that does not count**, J14: `leased` → `queued` with `attempts` unchanged and `released` one
  more — a column of the job, 0 at its queueing and at `retry` —, the event `job.deferred`,
  `{job} handed back: {reason}`. The most is `queue.freeAttempts`, 3: past it a handing back counts as a failure, so that
  a job nobody can do is not handed back for ever.
- **How the kernel tells the classes apart.** A report of failure is the job's. A handing back is the worker's. A child
  that ends with no report at all and a code other than 0 is the program's. A child stopped at the end of its lease is
  the job's, and counts, as today (§6.2.7). The kernel reads the words of no model and of no harness.
- **The stop of the server** is of the worker's class too, for a child: a job whose child the server stopped — its
  headless transport ends it at the next start (§6.12, step 1) — is handed back, and is not one attempt the less. A job
  with a session stays with it, and its lease runs out as ever.

## A transport that is broken, and one that is spent

Three children of one transport in a row end without a report and with a code other than 0: the transport is `broken`. It
leases nothing until a restart. Its state keeps the last lines a child wrote (§6.12), and health says `transport.broken`,
a problem: `The worker program "{id}" ended without a report {n} times in a row: {the last lines}.` Fix:
`Run its command by hand from the root, then restart the server.` A child that reports, or says that the transport is
spent, ends the row.

**How a transport says that it is.** What a harness prints of a plan out of limits is its own: the kernel reads none of
it. The program of the transport — the company's, a few lines around the harness — turns what the harness says into its
last line: `foreman-spent: {moment} {reason}`, the moment in ISO 8601. The transport keeps it, `spent: { until, reason }`
in its state, leases nothing until the moment; the attempt of the child that said it is handed back. A moment more than 7
days ahead is cut to 7 days. A line with no moment in it is no line, and the attempt is the program's. A session says the
same in its report: `tick done {id} --defer "{reason}" --until {moment}`.

**How a role goes to its next transport.** The `transport` of a role takes a list, `["strong-cli", "cheap-cli"]`; a
string is a list of one. The first that is neither spent nor broken serves the role (§6.12, D96): the state document says
which (§6.19), and `health.transports` says which roles each serves now. When the one serving is spent, the jobs of the
role go to the next at its next look, and come back when the first is no longer spent. Past the last of the list a job
waits for the first: the one in force is never the fallback of a role that names a transport. Health says
`transport.spent`, a warning: `The worker program "{id}" is spent until {at}: {reason}.` Fix:
`Wait, or give its roles another transport in company/config/roles.json.`

## The files of a job: a worktree a job

A role may say `"isolate": "worktree"`. At the lease the kernel runs, as it runs the system's own program on Windows
(§6.12), `git worktree add --detach company/state/worktrees/{job}-{attempt} HEAD`: "A git repository can support multiple
working trees, allowing you to check out more than one branch at a time." A tree for an attempt: a job tried again gets a
new one. The job works on what is committed, in a tree of its own: two jobs never write one file. What is not committed
in the root is not there. The child runs there, `{root}` is that tree, and the report is read from there.

- At the report the kernel commits what the job wrote on the branch `foreman/{job}-{attempt}`, with an author of its own
  passed to git on the command line, `-c <name>=<value>`: "The value given will override values from configuration
  files", so no configuration of the machine is needed. The worker commits nothing.
- **Brought back by a fast-forward only.** When HEAD of the root is the commit the worktree was made from, the kernel
  runs `git merge --ff-only foreman/{job}-{attempt}` — "resolve the merge as a fast-forward when possible. When not
  possible, refuse to merge and exit with a non-zero status" —, removes the worktree and the branch. When HEAD moved, or
  git refuses, the branch waits: the job is `done`, health says `job.unmerged`, an information, and the drawer says where
  its work waits. Fix: `Merge it by hand, or give the merging to a role.` The kernel resolves no conflict.
- **What a failed one leaves.** The worktree and the branch, with what the job wrote, for whoever looks at what went
  wrong: the drawer names both. They stay until `foreman job clean {id}` removes them, or until more than 10 are kept and
  the oldest goes. A job that wrote nothing makes no branch and leaves nothing.

## The ledger

- **What may spoil it.** A hand — the SQL of a person or of an agent on the file while it runs —, a copy by hand, a crash
  of the machine, and a folder on a network share, where "WAL does not work over a network filesystem". Of a crash SQLite
  says that the transaction half written "should be automatically rolled back the next time the database file is
  accessed", and that the recovery process is "fully automatic". Of a copy by hand it says that it is safe "as long as
  there are no transactions in progress while the copy is taking place", and that the write-ahead log must "be copied
  together with the database file itself": `foreman.db` alone may lack what is still in `foreman.db-wal`.
- **What is checked**, by `foreman doctor`: `PRAGMA integrity_check`, which answers `ok` or names what is wrong; and two
  rules of the kernel's own, a lease with no attempt and an attempt with no lease. The findings are `ledger.corrupt`, a
  problem, and `ledger.inconsistent`, a warning. Each of the two names the command that fixes it, and
  `foreman doctor --fix` runs those that are safe to run.
- **How it is brought back.** `foreman backup <file>` writes one archive: the ledger through the backup of SQLite, which
  `node:sqlite` gives as `backup()` — "This method abstracts the `sqlite3_backup_init()`, `sqlite3_backup_step()` and
  `sqlite3_backup_finish()` functions", so that a server which runs is safe —, the config files, and the version of the
  package. `foreman restore <file>` goes into a folder with no ledger or a closed one, and refuses one that holds jobs
  unless `--force` is given. With no archive, the shell of SQLite has `.recover`, "usually able to recover data from all
  uncorrupted parts of the database": the operator runs it, for the kernel has no dependency.

## The parts, in their order

1. **An attempt that was not the job's does not count:** J14, `--defer`, `queue.deferMinutes`, `queue.freeAttempts`,
   `job.deferred`. 2. **A transport that is broken.** 3. **A transport that is spent, and a role's list of transports.**
   4. **A worktree a job.** 5. **What a failed job leaves.** Each part is built by a change of its own. The ledger is two
   more: `foreman backup` and `foreman restore`, and `doctor` that verifies the ledger and names the fix.

## Where the outside facts come from

- SQLite, *How To Corrupt An SQLite Database File*: <https://www.sqlite.org/howtocorrupt.html>. The recovery of a crash,
  the copy by hand, the write-ahead log copied with the file.
- SQLite, *Write-Ahead Logging*: <https://www.sqlite.org/wal.html>. The sentence on a network filesystem.
- SQLite, *Command Line Shell For SQLite*: <https://www.sqlite.org/cli.html>. `.recover`.
- Node.js, *SQLite: `sqlite.backup(sourceDb, path[, options])`*:
  <https://nodejs.org/api/sqlite.html#sqlitebackupsourcedb-path-options>.
- git, *git-worktree*, *git-merge* and *git(1)*: <https://git-scm.com/docs/git-worktree>,
  <https://git-scm.com/docs/git-merge>, <https://git-scm.com/docs/git> — the working trees, `--ff-only`, and
  `-c <name>=<value>`.
