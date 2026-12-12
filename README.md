# Foreman

Foreman is an open-source kernel for running a small company of AI roles on one machine. It keeps one queue of self-contained prompts, one SQLite ledger, a task board, timers, a run pipeline and a local web console. **The process itself never calls a model**: it queues complete prompts and checks what workers write back, so any coding agent can be the worker. Before anything a worker writes is accepted, code checks it, and a refusal names what to fix. Every report line that begins `Needs the operator:` becomes a to-do on the board. Nothing a run makes public happens without the operator.

A company is a folder: a `company.json`, a `roles.json` with a charter per role, a `pipeline.json`, and — if you want workers that Foreman starts itself — a `transports.json`. Code you add (validators for what a role writes, cards for the console) is loaded from the company folder as a module; the kernel imports none of it.

## Status

Version 0, pre-release. It works: the queue with leases, backoff and validators; roles with charters and schedules; bounded prompts; the report protocol; timers (interval, daily, weekly, one-shot) with a never-fires-twice rule; run pipelines whose stages are `job`, `step` or an `operator` gate; a bridge for workers that come to the queue and headless transports that Foreman starts; health findings and `foreman doctor`; the local web console; a module registry; the command line; an example company that runs with no model and no network.

Not in version 0: fan-out shards, direct model API and idle-time transports, approval tiers, secrets, keeper, slots, journal, mailbox, planning bridge. The package is not on npm yet: install it from a clone (below).

## Quick start

From a fresh clone of this repository: build the command line, then run a copy of the example company. The example calls no model, needs no key, and reaches nothing beyond the loopback; its fake worker stands in for a coding agent. Node 24 or newer is required. The commands below work in bash, zsh and PowerShell.

1. Install from the clone and put the command on the path (skip the last line if you would rather not link globally, and call the command line as `node <path to the clone>/dist/cli/main.js` instead of `foreman` below):

   ```sh
   npm install
   npm run build
   npm link
   ```

2. Copy the example into a folder of your own — never run a company inside the clone:

   ```sh
   cp -r examples/research-desk ~/desk
   cd ~/desk
   ```

3. Check it. `doctor` reads the ledger, the config files and the port:

   ```sh
   foreman doctor
   ```

   ```json
   {"ok":true,"status":"warning","findings":[{"code":"server.absent","severity":"warning","message":"The server is not running on http://127.0.0.1:8787.","fix":"foreman start"}]}
   ```

   A finding that is only a warning leaves the exit code at 0; a problem makes it 1. If the port is taken, the finding says so and names the file. Open `company/config/company.json` and add a `server` part beside `name`, with a free port (the example leaves it out, so 8787 is the default):

   ```json
   "server": { "port": 8788 }
   ```

4. Put the fake worker in charge, so that no session is needed — Foreman starts it itself for every job that is ready. This is a setting of the ledger; it must be in force before the server starts:

   ```sh
   foreman settings set transport '{"id":"fake-cli"}'
   ```

   ```json
   {"ok":true,"settings":{"transport":{"id":"fake-cli"},"queue":{"attempts":3,"leaseMinutes":30,"backoffMinutes":[1,5,15,60],"batchMax":4},"worker":{"maxJobs":5,"maxMinutes":120,"idleMinutes":30,"checkWrites":true}}}
   ```

5. Start the console in a process of its own and open the page (add `--quiet` to skip the browser):

   ```sh
   foreman start
   ```

   ```json
   {"ok":true,"address":"http://127.0.0.1:8787","pid":1234,"opened":true,"log":"company/state/foreman.log"}
   ```

6. Start a run of the example's pipeline `brief` — a draft, a review, then a gate for you:

   ```sh
   foreman run start
   ```

   ```json
   {"ok":true,"run":{"id":"r-1","pipeline":"brief","status":"queued","origin":"operator","createdAt":"2026-12-07T04:44:32.692Z","startedAt":null,"endedAt":null,"error":null,"owner":null,"heartbeatAt":null,"waitingFor":null}}
   ```

   Within a few seconds the fake worker has taken the tick of `draft` and the tick of `review`, and the run waits at `release`: the board has a to-do for you, **Approve the brief**. `foreman run list` shows the run and its stages (the run `waiting`, its `waitingFor` the job of the gate); the files are at `company/runs/r-1/draft.md` and `company/runs/r-1/verdict.json`.

7. Continue the run past the gate, and stop the console:

   ```sh
   foreman run continue r-1
   foreman stop
   ```

   ```json
   {"ok":true,"stopped":1234,"graceful":true,"runs":[]}
   ```

To watch work happen again: turn a role's schedule on (`foreman timer on role:researcher`), or start one more run. To read one prompt as a worker gets it, open the job's drawer on the page and use **Copy prompt**. A real worker is any coding agent given the procedure `foreman automation print` prints: it takes a job, does what the prompt says, and reports — nothing else.

## The docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — how the kernel is put together: the areas, the ledger, every state machine, every contract between areas, the route and command tables.
- [`docs/COMPANY-GUIDE.md`](docs/COMPANY-GUIDE.md) — how to run a company: every config file with every field, prompts and their caps, the report protocol, timers, pipelines, transports, the console, modules.
- [`docs/COMPARISON.md`](docs/COMPARISON.md) — Foreman beside six neighbours (MetaGPT, CrewAI, OpenAI's Symphony, Vibe Kanban, Temporal, LangGraph) on the same six questions, every row linked to its source, and what to adopt and to avoid.
- [`docs/FAN-OUT.md`](docs/FAN-OUT.md) — when one job's work costs less handed to several jobs than done in one session: the cost model, the rule to decide, and the design of the reading task on the queue. A design; no part of it is built.
- [`docs/TRIGGERS.md`](docs/TRIGGERS.md) — what may start work beyond a timer, a hand and the work itself: a message, a change under the root, a rule on the event log, and a condition on a timer, all through one door. A design; no part of it is built.
- [`docs/FALLBACK.md`](docs/FALLBACK.md) — what happens when something goes wrong: three classes of a failure and what each costs an attempt, a transport that is broken or spent, a worktree a job, and the ledger checked and brought back. A design; no part of it is built.
- [`docs/KEEPER.md`](docs/KEEPER.md) — how a credential reaches a worker's environment by name, and nowhere else: the rule, what `doctor` says of a missing name, and the stores of the three systems with what each costs. A design; no part of it is built.
- [`examples/research-desk/README.md`](examples/research-desk/README.md) — the example company, file by file and field by field: what it does and why each value is what it is.

## Development

```sh
npm run check
```

type-checks, runs the tests (about 820), builds to `dist/`, then packs the result and installs the tarball into a scratch folder to prove the compiled package works on its own. Requires Node 24 or newer. CI runs the same check on Linux, Windows and macOS for every pull request and for every push to `main`.

## License

[MIT](LICENSE)
