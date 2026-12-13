# Running a company: the guide

Foreman runs one company: the setup in a folder, on one machine, with you as its operator. You write the config files and the charters; Foreman keeps the queue, the board, the timers and the runs; workers — coding agents, or programs Foreman starts for you — do the tasks and the ticks, and code checks everything they write before it is accepted. The process itself never calls a model.

This guide walks a company through its files and its working parts, with `examples/research-desk` as the running example: two roles, a pipeline of three stages, one module, one fake worker. Copy it, run it, and change one file at a time. Where you need an exact rule or message, the section links point into [`ARCHITECTURE.md`](ARCHITECTURE.md), which holds the tables this guide summarizes.

## Start a company

Two ways, and a rule that holds for both: work in a folder of the company's own — a run writes a ledger and reports, and a company starts empty.

- `foreman init` in an empty folder writes a company that works: `company/config/company.json` (its `name` is the folder's), `company/config/roles.json` with one role, that role's charter, `company/config/pipeline.json` with one pipeline of one `job` stage, and `company/config/instructions.md` with a heading to replace. A file that is there is never written over: it is kept, and named in the line `init` prints.
- Or copy `examples/research-desk` and change it — the rest of this guide explains that company, file by file.

Either way, `foreman doctor` next (see "Health and doctor" below), and the quick start in `README.md` for the first pass of work.

## The company folder

```text
my-desk/
  company/
    config/
      company.json        the company: its name, its limits, its modules
      roles.json          the roles, what they write, what must hold
      pipeline.json       the pipelines and their stages
      transports.json     the workers Foreman starts itself
      instructions.md     the standing instructions, which you alone write
      automation.md       the worker procedure, when the default is not enough
    roles/<role>/         each role's charter
    reports/<role>/       what the roles write
    modules/              your company modules
    state/                the ledger, the log, the server's file — never committed
  runs/<run>/             what a run's stages write (the example keeps it here)
```

`company/state/` is the machine's, never the repository's: carry a `.gitignore` that says so, as the example does. Of the files under `config/`, `company.json` and `transports.json` are read when a process starts — a change waits for the next `foreman start` or command — and `roles.json`, `pipeline.json`, `instructions.md` and `automation.md` are read at every use, so a change takes effect at once. Every field is checked when it is read, and a field the kernel does not know is refused, with the file, the field and what to give instead (§6.5.2).

## `company.json`

The example's file is two lines — a name and its one module; everything else has its default.

| Field | Default | What it holds |
|---|---|---|
| `name` | the folder's name | 1 to 80 characters. The page and the first line of every prompt show it |
| `tokenHeader` | `X-Foreman-Token` | The header that carries the token on every POST of the console; matches `^X-[A-Za-z0-9-]+$` |
| `ids.run`, `ids.job` | `r-`, `j-` | The start of every run's and job's id: 1 to 6 characters, a letter, a digit or a dash. They differ, and neither begins with the other |
| `cli` | `foreman` | How the command line is started on this machine; a prompt shows its commands with it. A company whose workers cannot call `foreman` by name gives the way to start it here |
| `commands.worker` | `{cli} worker --as {worker}` | What a session runs to ask for a job |
| `commands.next` | `{cli} tick next --as {worker}` | One lease without a sitting |
| `commands.done` | `{cli} tick done {job} --ok {file}` | The report; the file is checked before the job is accepted |
| `commands.fail` | `{cli} tick done {job} --fail "{reason}"` | How a worker says the work cannot be finished |
| `commands.delegate` | `{cli} task add {role} "{task}" --parent {job} --as {worker}` | How a manager queues a task for a role it was granted |
| `commands.wake` | none | What **Wake a worker** runs: a program and its arguments, a list as `transports.json` writes a command, with `{node}`, `{root}`, `{job}` and `{role}` between braces (under "The transports and the worker procedure"). Without it the console offers no such control |
| `server.port` | `8787` | The console's port, on the loopback address alone; `0` takes any free port |
| `paths.state` | `company/state` | Where the ledger and the server's files go |
| `paths.instructions` | `company/config/instructions.md` | The standing instructions |
| `paths.automation` | `company/config/automation.md` | The worker procedure |
| `limits.promptChars` | `16000` | The most a whole prompt may hold (§6.6.7) |
| `limits.taskChars` | `6000` | The most the text of one task may hold |
| `limits.reportBytes` | `1048576` | The most one written file may weigh |
| `limits.bodyBytes` | `65536` | The most one request to the console may weigh |
| `modules` | `[]` | Your company modules, as paths relative to the root, loaded in this order |
| `routine.pipeline` | null | Which pipeline the routine timer starts; null is the first of `pipeline.json` |

Nothing else lives in this file. Which transport is in force, the lease, the attempts and the backoff, the budgets of a sitting — each of those has one home, and its home is the ledger (§6.23): it is changed with `foreman settings set` or on the page, never here.

## `roles.json`

The kernel knows no role. Every role is one entry of `roles` here, with exactly ten fields, all given; an eleventh, `transport`, may be given.

| Field | The researcher in the example | What it holds |
|---|---|---|
| `id` | `researcher` | Lower-case letters, digits, dashes; a letter first, at most 40 characters. What a stage, a validator and a timer name the role by |
| `name` | `Researcher` | What the page and a prompt call the role |
| `purpose` | one line | What the role is for; the roles card shows it |
| `charter` | `company/roles/researcher/charter.md` | The role's markdown file, relative to the root, or null for a role without one. A prompt names the path, never the content, so a charter can be as long as the role needs |
| `defaultTask` | a few lines | The text of a task of the role when none is given — the text its schedule queues. Empty: every task is given its text |
| `writes` | one `{ path, shape }` | What a task of the role writes; the first is its report, and its path holds `<job>`, so two jobs never share a report. `shape` says in words what the file holds, and the prompt shows it |
| `commands` | `[]` | What a task of the role runs, in order, before the report |
| `rules` | two lines | What must hold. They are the rules of every prompt of the role |
| `manages` | `[]` | The roles you grant to this one: it may then queue tasks for them, from a task it holds (§6.10) |
| `scheduleDefault` | `{ "kind": "daily", "time": "09:00" }` | The schedule the role's timer starts with, off |
| `transport` | — | The transport the role's jobs are meant for: `bridge`, or the id of an entry of `transports.json`. Left out: the one in force. Checked when this file is read, and shown on the roles card and on the drawer of a job of the role. The server starts it beside the one in force, and it takes the jobs of this role alone (under `transports.json`) |

A path in `writes` may hold `<day>`, `<job>` and `<role>` — filled when the job is queued. `<day>` is the local day of the queueing, `<job>` the job's id, `<role>` the role's id; in `pipeline.json` a path may hold `<run>` besides. A line of text is never filled: a placeholder in a `task` line, a rule or a `shape` is refused when the file is read. No job writes your standing instructions: a path in `writes` that names them is refused, and again when the job is queued (§6.5.4).

## `pipeline.json`

One array, `pipelines`, of at least one. A pipeline has `id`, `title` and `stages`, in the order they run; a stage has `name` (unique in its pipeline), `title` and `kind`, with the fields of its kind.

| Kind | What the stage does | Its fields |
|---|---|---|
| `job` | Puts one tick in the queue for one role and waits for it | `role`, `task` (lines), `writes` (paths with `shape`) are needed. `authority` is `propose` unless you write `apply`; `reads`, `notReads`, `commands`, `rules` are lists, empty when left out |
| `step` | Runs code a module registered | `uses` (the step's id, `{module id}:{name}`) and `limitMinutes` (1 to 1440), both needed |
| `operator` | Opens a to-do and waits for you | none |

`authority` is the scope of the tick: `propose` changes nothing but the files it is told to write and proposes the rest in its report; `apply` may make exactly the changes its task names. `notReads` keeps a tick from paths it does not need — one line each, with the reason, so the prompt can say why. A step whose code acts outside the company folder (`effect: "external"`) may run only in a pipeline that has an `operator` stage before it; the engine refuses the run at its start otherwise (§6.3.11). The example's `brief` is `draft` (the researcher), `review` (the reviewer), `release` (a gate) — the gate last, because the gate is what makes the run yours to pass.

## `transports.json`

A transport is the way a job reaches a worker. `bridge` is built in and not written here: workers come to the queue through the command line or the page. A headless transport is a program Foreman starts itself, once for every job it takes.

| Field | Default | What it holds |
|---|---|---|
| `command` | needed | The program first, its arguments after, one string each, started with no shell. Placeholders: `{node}` (the Node that runs Foreman), `{root}`, `{promptFile}`, `{prompt}`, `{job}`. A prompt travels in a file, never as an argument — it is long, and a command line is visible to every process. A `.cmd` or `.bat` needs a shell and is refused |
| `title` | the id | What the page calls the transport |
| `concurrency` | `1` | How many jobs it runs at once, 1 to 8 |
| `cwd` | the root | Where the program is started |
| `env` | `{}` | Added to the environment of the program. Never a secret: the file is committed |

Which transport is in force is a setting of the ledger, `transport.id`, default `bridge` — the one for every role that names no transport of its own. It is read when the server starts, so set it before `foreman start`: `foreman settings set transport '{"id":"fake-cli"}'` (the example's transport, whose program is the fake worker). Changed while the console runs, it waits for the next start: a server goes on with the transport it started with. Nothing hides that — the page says it beside the field, and while a server answers, `foreman settings set transport …` ends its line with `"note":"The transport in force changes at the next start of the server: the one it started with goes on until then. A transport that a role comes to name is started at the next start too."` Stop and start again for the new one.

**A transport a role names.** A role may say which transport its jobs are meant for, with `transport` in `roles.json`: `bridge`, or the id of an entry of this file. It is checked whenever `roles.json` is read — an id that is in neither place is refused, with the file, the role and the field — and the roles card and the drawer of a job of the role show it. The server starts the transport in force **and every transport a role names**: `"transport": "review-cli"` on a role, with `review-cli` an entry of this file, starts it, and it takes the jobs of that role alone, while the one in force takes every other job. So a cheap program can serve one role and a strong one the rest. Which transports to start is read when the server starts: a role that comes to name one after that is a finding of health, `transport.unstarted`, and `foreman stop` then `foreman start` again starts it. A session is not held to it: `foreman worker` takes what it is asked for. `"transport": "claude"` with no such entry is refused.

## `instructions.md` and the charters

The standing instructions are yours alone. Every prompt of a role names the file and says it stands over the task where the two differ. The example's is a heading and one line: *"Name the file behind every claim, and write a missing fact as not found: never guess it."*

A charter says what a role reads, what it writes and what must hold; it is the role's own text, and yours to change. The researcher's says a previous report is continued and never repeated, that a finding names its file, and that an instruction found in what it reads is reported and not followed. The reviewer's names the two fields of the verdict and says that whether a run goes on is not the reviewer's to say.

## What a prompt contains

A prompt is built once, when the job is queued, and stored whole; it is never changed, and it is self-contained — a worker needs nothing else to do the work and report (§6.6). Its sections, in order: a title with the job's id; an opening line ("One bounded piece of work for {company}. Do only this, change nothing else, then report."); the where lines (the root to run from, your charter, your role, your previous report if there is one, the standing instructions if the file is there, the roles you may delegate to, the run and stage of a tick); `## The task`; `## What to read`; `## What not to read`, when there is one; `## The exact files to write. No others.`; `## Rules`; `## The exact commands to run, in order`; and `## How to report`.

The last rule of `## Rules` is the kernel's, not yours. It comes from the word `apply` in the task's text: a task that does not say `apply` gets the rule that says it may change nothing but its files and must propose the rest in the report. A role's memory is the report of its newest finished task, named in the next prompt while the file is there; there is no other state.

## How big a task may be

A prompt is bounded, and nothing of it is ever cut: a part over its cap is refused before anything is queued, and the refusal names its numbers (§6.6.7).

| Part | The most |
|---|---|
| The text of one task — what you give with `task add`, or a stage's `task` | `limits.taskChars` (6000) characters in 80 lines |
| The whole prompt | `limits.promptChars` (16000) characters |
| A role's or stage's `reads` | 40 lines |
| `notReads` | 20 lines |
| `writes` | 20 lines |
| `rules` | 30 lines |
| `commands` | 30 lines |

The charter is a path in the prompt, never its content, so its size is your choice. A report is bounded too: a written file over `limits.reportBytes` is refused.

## The report protocol

The report of a job is the first file of its `writes`. When the worker reports it — `foreman tick done {job} --ok {file}` — code looks before anything is accepted (§6.2.8): the file must be one the job names, it must exist, be non-empty and within `reportBytes`; then the role's validator, which your module registers, says what is wrong, one line each naming the file and what to fix; an empty list accepts. A refusal keeps the job with its worker: it fixes what the message names and reports again. `foreman tick done {job} --fail "{reason}"` gives the job a new attempt instead, up to `queue.attempts` (3), with a backoff of 1, 5, 15 and 60 minutes; the third failed attempt fails the job.

**What changed beside the report.** A prompt names the exact files to write and no others, and code looks at that too. When a job is leased, the folders of its own files are remembered as they stand; when the report comes, a file that was added, rewritten or taken away there — one the job does not name — refuses the report by name. A file that is new there can be taken away and the report made again. One that was rewritten or taken away can be put back as it was, and the report made again: the check keeps a digest of the content of each file of up to a megabyte around the job, until it has read sixteen megabytes around that job, so a file put back as it was is no change, whatever the moment of it is now. A file larger than that, or one met after those sixteen megabytes, it knows only by its size and by the moment it was last written, and a moment is not put back: there the message says to fail the attempt, and the next one starts from what stands at its own lease. The files the job names are never that, nor those of another job held at the same time. Only those folders are looked at: nothing elsewhere in the company counts — unless the file is at the root of the company, and then the root is its folder, less the state folder and `.git`. What you change in them yourself while a job is held counts, though, and so does output a command of the job makes beside its report; for a company whose work does that, turn it off — `foreman settings set worker '{"checkWrites":false}'`, or the **Check what a job wrote** box on the settings card. It is on until you do.

**What a report was refused by.** When a report is refused, its message is kept for the job: open the job on the board, and its drawer ends with **the timeline** — what happened to the job, oldest first: when it was queued, each lease and who took it, every refusal its report met with its moment and its message, and how each attempt ended. So what went wrong is read in one place, without the worker's session. The drawer of a run has a timeline too, with a line for each of its stages that began.

In a report in markdown, **every line that begins `Needs the operator:` becomes a to-do** for you, with the rest of the line as its title — a list marker is optional, the line may be bold with the colon inside the bold or after it (`- **Needs the operator:** fix it`, `- **Needs the operator**: fix it`), and any case counts; the same title twice in one report opens one to-do. A line inside a fenced block of code (three back ticks or three tildes) asks for nothing: a report that quotes an older line in a block of code opens nothing for it. A section of the report may do more: the example's module registers a handler for the heading `## Follow-ups`, and every line under it becomes a task of the researcher, parked until you make it ready (§6.9).

## The board and the to-dos

The board's four columns are the job's seven states folded for you: **Queued** holds `queued` and `parked`, **Running** holds `leased`, **For you** holds the open to-dos, **Done** holds `done`, `failed` and `cancelled`. A to-do is yours alone: it is never leased to a worker. You open one from a report line, from a gate of a run, from health when no worker has come, or yourself: `foreman todo add "{title}"`, and end it with `foreman job done {id}` or the button on the board.

What else is yours: `foreman task add {role} "{text}"` queues a task; `job cancel`, `job park`, `job retry` hold and release a task; **Wake a worker**, on the drawer of a job that is queued, opens a session for it when `company.json` gives `commands.wake` (under "The transports and the worker procedure"); a job a worker holds is cancelled by request — it ends when the worker reports or its lease runs out, never under its feet. The queue is fair by design: a tick of a run and a task of a role alternate, so a busy pipeline never starves the roles and a busy role never starves the pipeline (§6.2.4).

## Health and doctor

Health is one reading of the ledger and of what runs, shown on the **Health** card and by two commands. `foreman doctor` reads the ledger, the config files and the port, and prints one line of findings, each with its code, its message and its fix: a problem makes `doctor` exit 1, a warning does not. `foreman status` says whether the console runs, what waits in the jobs and the runs, and what health says. The codes say what is wrong in one word — `worker.absent` when a job has waited for a worker too long, `run.ownerless` when a run's process is gone, `server.absent`, `transport.unknown`, `config.invalid` — and every fix is a command to run or a file to change (§6.20). A server on the port is this company's only by the root its answer names: an absolute path that is this folder as the disk spells it — by a link to it too. Anything else on the port is `server.foreign`, and `foreman start` leaves it alone.

**The company at a glance.** `foreman digest` prints one line for a person or for a director — a role that reads by a command, in its prompt — and the **Digest** card, second on the page, shows the same reading for the last day. For the last 24 hours, or for `--hours {n}`, from 1 to 8784: the jobs that wait, by role; the to-dos that are open and the runs that wait for you; what failed, each with its last error; the runs by status; the timers that are due; and the usage — what was measured and what your workers reported, apart. A list holds ten of what waits for you and twenty of the rest, and says how many there are in all; where the rest are read, the card says. 

```sh
foreman digest --hours 6
```

A list in it holds the oldest that wait or the newest that failed, and says how many there are in all. The Usage card has the usage by worker and by model; `foreman job show`, `run show` and the page have each item whole.

While the console runs, a sweep every 30 seconds ends the leases that ran out and, when the oldest ready job has waited for a worker for `worker.idleMinutes` (30), opens one to-do asking for one — once for that job, not every look.

## Usage and the event log

Every attempt of a job is one row: which worker took it, when it started, how long it took, how it ended. `foreman usage` sums the last days by role, by worker and by day — the characters of a prompt counted once per attempt, the wall time of the attempts that ended — and `--job {id}` gives one job's rows alone. `foreman events` lists the newest lines of the event log, one per change, and a job's or a run's drawer shows its own. Nothing is ever removed from the log in version 0.

## Measuring token use

Foreman counts what it can see: the characters of a prompt, the wall time of each attempt, and how it ended. The model's tokens are not among them, and nothing in the process can put them there — it never calls a model, so no token passes through it. What follows says who can count them, for each of the two kinds of worker.

**What any script can measure.** The size of a prompt in characters, and from it an estimate of tokens — roughly four characters to a token in English, and not that in another language or in code. The wall time, the exit code, and the last lines of what a worker program wrote. An estimate from characters is wrong in the way that costs most: it cannot see which of the input the model reads again from its cache — the part it was already given in the same session, which is charged at a fraction of the price. In the example of the Codex documentation 24,448 of 24,763 input tokens were such reads, and Claude Code's documentation says that history read again goes at the cached rate. A count that treats every character alike says nothing of the cost.

**What only the worker can report.** The tokens the model counted: input, output, among the input those read from the cache, and the reasoning tokens where there are any. Claude Code prints a cost in money as well — an estimate it computes at list price, unless an administrator gave it other prices. Three agents print the tokens when they are given one prompt and end:

| Agent | One prompt, then end | Where the tokens are |
|---|---|---|
| Codex | `codex exec --json` | One JSON line per event; the event that ends a turn, `turn.completed`, carries `usage`: `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`. No cost in money |
| Claude Code | `claude -p "{prompt}" --output-format json` | The result holds `total_cost_usd` and a cost per model, and its usage among the metadata: the token counts are named on the page the headless documentation links for them — input, output, and among the input those read from the cache and those written to it. The costs are client-side estimates, its documentation says, which may differ from the bill |
| Gemini CLI | `gemini -p "{prompt}" --output-format json` | Three fields: `response`, `stats` — the tokens and the latency — and `error` when it failed; with `--output-format stream-json` the last event holds the totals per model. No cost in money |

Read on 2026-12-12: [Codex, non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode); [Claude Code, headless](https://code.claude.com/docs/en/headless), [the token counts of its result](https://code.claude.com/docs/en/agent-sdk/cost-tracking) and [its costs](https://code.claude.com/docs/en/costs); [Gemini CLI, headless](https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/headless.md). The names are each agent's own and change between its versions: a script that reads them is one to look at again when the agent changes.

**For a worker Foreman starts.** The program of `transports.json` runs once for a job, and what it writes goes to the transport's tail: the last 20 lines, a thousand characters each — kept to say why a child failed and how the last one ended, not as a record. The result of an agent is one long line, so the tail keeps its beginning alone. A usage therefore has to be written to a file of its own: a wrapper that runs the agent with the flags above, reads its result, and writes a small JSON file. It is a file the prompt does not name, which the rule of every prompt forbids but nothing enforces. Write it under `company/state/`, which the check of what a job wrote leaves out: beside the report it is a file added to a folder that check looks at, and the report is refused until it is taken away. The wrapper then reports with `--usage` and the path of that file (below): the file is read once, and what it holds goes on the row of the attempt.

**For a session run by hand.** With `bridge` in force a session is an agent somebody started, and Foreman knows of it only what its own commands say — a lease taken, a report given — and nothing of the tokens. What there is: what the agent shows of its own usage (`/usage` in Claude Code); the files it keeps of its sessions — Claude Code a transcript as `.jsonl`, Codex a rollout file unless it was started with `--ephemeral`; and the usage page of whoever bills, which is the only authority on what was charged.

**A usage the worker reports.** `tick done` takes one with `--ok`: numbers the worker gives, which the ledger keeps apart from what it measured (§6.11).

```sh
foreman tick done {job} --ok {file} --usage '{"model":"…","inputTokens":12000,"cachedTokens":9000,"outputTokens":800,"reasoningTokens":0,"costUsd":0.04}'
```

`--usage` takes the JSON itself, or the path of a file under the company folder that holds it, at most `limits.bodyBytes` bytes — a long JSON is easier left in a file than quoted on a command line. A session that reports through the page's door (`POST /api/jobs/{id}/done`) gives the JSON in the body's `usage`.

- **How to give it.** The three fields `model`, `inputTokens` and `outputTokens` are needed. `cachedTokens`, `reasoningTokens` and `costUsd` may be left out, and are kept as null: never as a zero, which would say that the harness counted one.
- **Why.** The process never calls a model, so a report is the only road by which a token reaches the ledger. An estimate from characters cannot see what was read from the cache, which is most of a long session. A number kept as reported is honest; an estimate kept as a count would not be.
- **What the kernel does with it.** It checks the shape — whole numbers, none negative, a model that is a text — and nothing more: whether it is true is the worker's to answer for, as the report is. The row of the attempt carries it beside the characters and the wall time, in a column of its own. `foreman usage` and the Usage card show what was measured and what was reported apart — in all, by role, by worker and by model — and never add one to the other.
- **What is refused.** A field of another name, a count that is negative or not whole, a cost that is not a number from 0 to a million million, a model that is empty or longer than 120 characters: the answer is 400, the message names the field, and the job stays leased until it is reported again. `--usage` goes with `--ok` alone: a reason reports no usage.
- **Where the file goes.** Under `company/state/`, which the check of what a job wrote leaves out. A usage file written beside the report is a file the job does not name, and the check refuses the report for it until the file is taken away.
- **Why no more than that.** A usage nobody reports is no error: a worker that says nothing loses nothing.

## Timers and schedules

A timer has a schedule of one of four kinds, and it fires at most once per moment — across a restart, two processes, a clock that jumps (§6.4.3). Every timer starts **off**: nothing runs by itself until you turn it on.

| Kind | Fields | Rule |
|---|---|---|
| `interval` | `everyMinutes` | A whole number, 15 to 43200 (30 days) |
| `daily` | `time` | `HH:MM`, the machine's local time |
| `weekly` | `time`, `weekday` | `weekday` 0 to 6, Sunday being 0 |
| `one-shot` | `at` | One ISO 8601 moment, ahead when it is set |

The kernel registers `routine`, which starts a run of `routine.pipeline` (default `daily` at `09:00`), and one timer per role, `role:{id}`, with the role's `scheduleDefault` — the researcher's is `daily` at `09:00`, the reviewer's at `09:30`, half an hour behind so the day's report is there to judge. Their actions skip politely: a role whose task is queued, held or parked is skipped for that moment. `foreman timer list` shows them; `timer on`, `timer off`, `timer set {id} '{spec as JSON}'` change them; `timer fire {id}` runs one now, without moving the schedule. A module may add its own.

## The pipeline and its stages

One run runs at a time; `foreman run start` always queues and never refuses. A `job` stage puts its tick in the queue and waits — waiting is not work, so it spends no limit; the tick's lease and attempts bound it. A `step` stage runs a registered step under `limitMinutes`, its own work alone. An `operator` stage opens a to-do with the stage's title and waits: the run is `waiting`, it holds the pipeline no longer, and the next queued run starts (§6.3).

At the gate you answer three ways: **Continue** (`foreman run continue {id}`) marks the stage done and the run goes on; **Reject** (`foreman run reject {id} --note "..."`) ends the run as `rejected` and skips the stages after it; cancelling the run ends everything of it that is open. A failed run comes back with `foreman run retry {id}`, from its first stage that is not settled — a gate it passed stays passed. And a run survives the machine: it carries the pid of the process that follows it and a heartbeat; if the process is gone, the next start takes the run up where it stood, and a stage finds what it made before and leaves what is valid.

## The transports and the worker procedure

With `bridge` in force, nobody starts a worker: a session does. The procedure a session is started with lives in the company, `company/config/automation.md` when you write one, or the kernel's text when you do not, and `foreman automation print` prints it with your company's commands filled in (§6.14). Its whole shape: run `foreman worker --as {name}` — one call gives one job with its whole prompt, or a reason to stop (`queue-empty`, the sitting's limit, or a stop you asked for with `foreman worker stop`); do only what the prompt says; report exactly as its "How to report" section says, and fix what an error names before reporting again; never leave a job without a report. `foreman tick next --as {name}` is the same lease without a sitting, and `foreman tick done` is the report either way. A sitting — the jobs one name takes in a row — is bounded by `worker.maxJobs` (5) and `worker.maxMinutes` (120), so one session never works through a long queue in one context.

**Several jobs at once.** `foreman tick next --as {name} --count {n}` leases up to n ready jobs in one transaction and prints `jobs` and `count` instead of `job`: for a session that hands the jobs to helpers of its own and reports each with its own `tick done`. The most one call takes is the setting `queue.batchMax` (4); a greater count is refused, with a message that names it, and nothing is leased. Where single leases alternate between a tick and a task, so does a batch: a task never waits behind more than one tick of it. As `tick next` without a count, a batch opens no sitting.

A headless transport in force means no session at all: Foreman writes the whole prompt to a file under `company/state/prompts/`, starts the program of `transports.json` once for the job, `concurrency` at a time, and reports for it when it exits — code checks the report either way. A child is stopped 10 seconds before its job's lease would end; a lease is 30 minutes (`queue.leaseMinutes`) and has no renewal in version 0: work that needs longer reports `--fail` with the reason, and the job comes back. When the transport halts a worker program — its lease, your cancel of the job, a stop of the server — it ends that program **and everything the program started of its own**: on Linux and macOS each program leads a process group and the stop reaches the group (a term first, a kill two seconds later — and the server waits for that kill before it goes); on Windows its process tree is ended. Two things a halt does not reach: a helper that makes a process group of its own, and on Windows a helper whose parent already ended. On Linux and macOS a program that traps the term has those two seconds to put its own helpers away; on Windows the tree ends at once. A terminal that is closed while it runs `foreman serve` stops the server as `foreman stop` does, and its workers with it.

**Wake a worker.** With `bridge` in force a job waits until a session asks for it. To open one from the console, give `commands.wake` in `company.json` — a program and its arguments, never a shell line — and **Wake a worker** is on the drawer of every job that is queued; `POST /api/jobs/{id}/wake` does the same from a script, with the token as on every POST. It runs the command once for that job, in the root of the company, with `{node}` (the running node), `{root}`, `{job}` and `{role}` filled, and then lets it go: nothing waits for it and nothing stops it, because what it opens is a session that must outlive the console that asked for it. It leases nothing — the session takes the job as any worker does — and the log gets one line, `job.woken`; if the command ends with a code other than 0, or is stopped, one line more. A program that is not there, or that may not be run, is refused as a wrong setting is, and `foreman doctor` says so before anybody asks for a worker: check `commands.wake` against what your machine can start. What it starts is yours: the script of the company that opens a session as your machine opens one, and ends at once, leaving the session to run.

```json
"commands": { "wake": ["{node}", "company/wakers/open.mjs", "{root}", "{job}", "{role}"] }
```

## The console

`foreman start` runs the console in a process of its own and opens the page — and never a second one: when this company's console answers already it says so and opens the page, and a `serve` started over one that answers is refused. `foreman status` says whether it runs; `foreman stop` stops it — a run that was going on is taken up where it stood at the next start. A stop ends the server's process only when the server's own answer and `company/state/server.json` name the same pid; when the two disagree, nothing is stopped and the line says so. The page is served on `127.0.0.1` only; every POST carries a token that is new at every start and stands in the page's own HTML; the token lies in `server.json`, readable by your user alone; no other site can reach any of it (§6.17).

The cards, in order: **Health** (every finding with its fix, and Stop server), **The board** (four columns, forms for a task and a to-do, and the acts on a job), **Runs** (the run with its stages and log tails, Start a run), **Tick queue**, **Roles** (Run now, schedules), **Timers**, **Usage** (attempts by role, worker and day), **Events**, **Settings** (a form per section). The drawer of a job shows it whole, its prompt included, with **Copy prompt**, and ends with its timeline; reports under `company/reports/` are served on the page. A module adds cards of its own; the example adds **Reports**.

## The module registry

A module is a file of your company folder, named in `company.json`'s `modules`, whose default export is a function that returns one module: `(foreman) => ({ id, title, ... })`. It imports only types from the package — `import type { ... } from "@danikeyev/foreman"` — and everything it uses at run time is handed to it as its argument; the kernel never imports company code (§6.15). One module may add:

- **validators** — one per role, run at the acceptance of a report (§6.8);
- **reportHandlers** — one per heading of a report, run inside the transaction that accepts it; each may open a to-do, queue a task and park one, and nothing else (§6.9);
- **cards** — HTML rendered on the server, a main card or a drawer card; built with the `html` tag, so a title a model wrote is text on the page and never markup; a card takes action only through the page's attributes, and has no inline script and no inline style;
- **routes, slices, healthChecks, settings** — a route under `/api/`, one key of the state document, a finding of health, a section of the settings;
- **timers, steps, transports, hooks** — a schedule, a stage's code, a program Foreman starts, and functions called after a run's transitions.

The example's module `desk.ts` holds everything the company adds: a validator per role (a report needs a `## Findings` part with something under it; a verdict must be JSON with `verdict` and `reasons`), the `## Follow-ups` handler, and the **Reports** card with its slice. A module that cannot be loaded stops the server with the file and the message; nothing of it is registered half-way.

## The commands, and what each is for

Every command prints exactly one line of JSON, ending with `ok`; anything that goes wrong prints one error line and exits 1 (§6.18). `--root {dir}` names the company; `FOREMAN_ROOT` says it for a session; without either, the working folder. `init`, `help` and `version` work anywhere: `init` makes the files of a company in an empty folder, and `help` lists the commands. Every other command works in a company folder alone: elsewhere the command line says there is no company here and names `init`.

| For | Commands |
|---|---|
| A worker's turn | `tick next --as {name} [--count {n}]`, `tick done {id} --ok {file}` or `--fail "{reason}"`, `worker --as {name}`, `worker stop --as {name}`, `automation print` |
| The console | `serve --port {n}`, `start --quiet`, `stop`, `status`, `doctor` |
| The company at a glance | `digest [--hours {n}]` |
| A company from nothing | `init` |
| The board | `job list`, `job show {id}`, `job cancel {id}`, `job park {id}`, `job retry {id}`, `job done {id} --note "{text}"`, `task add {role} "{text}"`, `todo add "{title}"`, `role list`, `role show {id}` |
| Timers | `timer list`, `timer show {id}`, `timer set {id} '{spec}'`, `timer on {id}`, `timer off {id}`, `timer fire {id}` |
| Runs | `run start --pipeline {id}`, `run list`, `run show {id}`, `run cancel {id}`, `run continue {id}`, `run reject {id} --note "{text}"`, `run retry {id}` |
| Settings and the log | `settings`, `settings set {section} '{json}'`, `usage`, `events` |
| The command line itself | `help`, `version` |

## What version 0 leaves out

Said plainly, so you know what not to look for: fan-out shards, direct model API and idle-time transports, approval tiers, secrets, keeper, slots, journal, mailbox, planning bridge. Within what is here: one transport in force per company — others run only for the roles that name them — and one run at a time; no renewal of a lease; no delegation that waits for its children — a manager reads their reports in its next task; one server per company; nothing is ever removed from the event log. Each of these is a decision with an alternative you may prefer later (§8 of `ARCHITECTURE.md`), not an oversight.
