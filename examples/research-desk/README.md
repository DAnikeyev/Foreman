# Research desk: an example company

A company for Foreman that works as it is: two roles, a pipeline of three stages, one company module and a fake worker. It is what the tests run on, and what a newcomer copies to start a company of their own.

It calls no model, needs no key, and reaches nothing beyond the loopback. The fake worker stands in for a coding agent: it reads a prompt, writes a fixed content to every file the prompt names, and reports. So the whole kernel can be watched at work: the queue, the validators, the report protocol, the gate of the operator and the page.

## What the company does

- **The roles write reports.** The researcher writes, in markdown, what it found: one finding a line, each with its file. The reviewer judges one text and writes a verdict in JSON. Each has a schedule, and each schedule is **off** until the operator turns it on.
- **A line of a report can ask for work.** A line that begins `Needs the operator:` becomes a to-do on the board. A line under `## Follow-ups` becomes a task of the researcher, parked until the operator makes it ready.
- **The pipeline `brief` makes one research brief in three stages.** `draft` is the researcher's tick: a draft built on the reports. `review` is the reviewer's tick: a verdict on the draft. `release` is a gate: the operator reads the verdict, and continues the run or rejects it. Nothing after `review` runs until the operator says so.
- **Code checks every report before it is accepted.** The module of the company holds a validator for each role. A report without `## Findings`, or a verdict that is not JSON, is refused with a message that names the file and what to fix.

## The files

```text
research-desk/
  README.md                           this file
  .gitignore                          company/state/, company/reports/, company/runs/
  company/
    config/
      company.json                    the company: its name and its one module
      roles.json                      two roles: researcher and reviewer
      pipeline.json                   one pipeline, brief, of three stages
      transports.json                 one headless transport, fake-cli: the fake worker
      instructions.md                 the standing instructions: a heading and one line
    roles/researcher/charter.md       what the researcher reads, writes and must hold
    roles/reviewer/charter.md         what the reviewer reads, writes and must hold
    modules/desk.ts                   the company module: validators, a report handler, a slice and a card
  workers/
    fake-worker.ts                    the fake worker
```

JSON has no comments, and the kernel refuses a field it does not know, so nothing is explained inside the config files: it is explained here, file by file and field by field. A field that is left out in a file is in its table too, with its default.

## Run a copy

Work in a copy, never in this folder: a run writes a ledger and reports, and a copy starts empty. With the command line installed (`foreman`), from the folder of the copy:

1. `foreman doctor` reads the ledger, the config files and the port. On a fresh copy it says `ok`.
2. Put the fake worker in charge, so that no session is needed: `foreman settings set transport '{"id":"fake-cli"}'`. The transport in force is read when the server starts, so set this before the next step; Foreman then starts the fake worker itself for every job that is ready, one at a time.
3. `foreman start` starts the console in a process of its own and opens the page.
4. **Start a run** on the page, or `foreman run start`. The run goes through `draft` and `review` and stops at `release`, with a to-do for the operator: **For you** on the board. Read `company/runs/<run>/verdict.json`, then **Continue** or **Reject**.
5. Give the roles their tasks: **Run now** on a role, or `foreman timer on role:researcher` to turn its schedule on. The report lands under `company/reports/` and on the card **Reports**.
6. `foreman stop` stops the console. A run that was going on is taken up where it stood at the next start.

To read one prompt as a worker gets it: open the drawer of a job and **Copy prompt**.

With the transport `bridge` in force (the default) nobody starts a worker, and a session does the work by hand. The fake worker can be that session, one turn of the worker procedure at a time:

```sh
node workers/fake-worker.ts --entry <the command line's own file> --root . --as session
```

`--entry` names the file the command line starts from: `src/cli/main.ts` in a checkout of this repository. Each turn takes one job, writes its files, reports, and prints one JSON line; a turn that finds nothing says why it stopped.

## The files, field by field

Each file has its table. The first column is the field, as the file spells it; the second is what this company gives; the third says what the field holds, and why it has that value here.

### `company.json`

| Field | Value here | What it holds, and why it has this value |
|---|---|---|
| `name` | `Research desk` | The name of the company, 1 to 80 characters. The page and the first line of every prompt show it. It says what the company is, and names no product and no person. |
| `tokenHeader` | left out | The HTTP header that carries the token on every POST. The default is `X-Foreman-Token`; the page reads the name of the header from its own HTML, so a copy needs no other setting. |
| `ids` | left out | The start of every id: a run's and a job's. An id is opaque, so the defaults are enough for a copy. |
| `run` | left out | The prefix of a run's id, inside `ids`: `r-` by default. A letter, a digit or a dash, 1 to 6 characters. |
| `job` | left out | The prefix of a job's id, inside `ids`: `j-` by default. It differs from the one of the runs, and neither begins with the other, so no id reads as two kinds. |
| `cli` | left out | How the command line is started on this machine: `foreman` by default, which is what the package puts on the path. A prompt shows its commands with it. |
| `commands` | left out | Five command templates, with placeholders. A prompt never holds a command string that the kernel wrote: each comes from here. |
| `worker` | left out | Inside `commands`: what a session runs to ask for a job. `{cli} worker --as {worker}` by default. |
| `next` | left out | Inside `commands`: one lease without a sitting. `{cli} tick next --as {worker}` by default. |
| `done` | left out | Inside `commands`: the report. `{cli} tick done {job} --ok {file}` by default: the report names a file, and code checks it. |
| `fail` | left out | Inside `commands`: how a worker says the work cannot be finished. `{cli} tick done {job} --fail "{reason}"` by default. |
| `delegate` | left out | Inside `commands`: how a manager queues a task for a role it was granted. `{cli} task add {role} "{task}" --parent {job} --as {worker}` by default. No role manages another here, so no prompt shows it. |
| `server` | left out | Where the console listens. |
| `port` | left out | Inside `server`: 8787 by default, on the loopback address alone. The tests give their copies 0, which takes any free port, so that no test asks the port of a machine. |
| `paths` | left out | Three files and folders, relative to the root. The defaults keep everything a run makes inside the company folder. |
| `state` | left out | Inside `paths`: `company/state` by default. The ledger, the log, `server.json` and the prompt files of a headless transport. It is never committed. |
| `instructions` | left out | Inside `paths`: `company/config/instructions.md` by default. The standing instructions, which the operator alone writes. |
| `automation` | left out | Inside `paths`: `company/config/automation.md` by default. The worker procedure; a company without the file has the text of the kernel. This company has no file, so `foreman automation print` prints that text. |
| `limits` | left out | The caps of a prompt and of a request. They keep a prompt small; the defaults are the kernel's. |
| `promptChars` | left out | Inside `limits`: the most a whole prompt may hold, 16000 characters by default. A prompt over it is refused, never cut. |
| `taskChars` | left out | Inside `limits`: the most the text of a task may hold, 6000 characters by default. |
| `reportBytes` | left out | Inside `limits`: the most one written file may weigh. |
| `bodyBytes` | left out | Inside `limits`: the most one request to the page may weigh. |
| `modules` | `["company/modules/desk.ts"]` | The company modules, as paths relative to the root, in the order they are loaded. There is one: it holds everything this company adds to the kernel. |
| `routine` | left out | Which pipeline the routine starts. |
| `pipeline` | left out | Inside `routine`: null by default, which is the first pipeline of `pipeline.json`. There is one pipeline, so nothing needs naming. |

So the file is two lines. Every other setting lives in the ledger and is changed with `foreman settings set` or on the page: which transport is in force, the lease, the attempts and the backoff, the budgets of a sitting. None of them is written in a file, so no setting can say two things.

### `roles.json`

The kernel knows no role. Every role, what it writes, what it must hold and who was granted to it comes from this file, and a change reaches the next job at once.

| Field | Value here | What it holds, and why it has this value |
|---|---|---|
| `roles` | two entries | The list of the roles. Each has exactly the ten fields below, and all ten are given. |
| `id` | `researcher`, `reviewer` | The id of the role, in lower case: what a stage, a validator and a timer name it by. Lower-case letters, digits and dashes, a letter first. |
| `name` | `Researcher`, `Reviewer` | What the page and a prompt call the role. |
| `purpose` | one line each | What the role is for, in one line. The roles card shows it. |
| `charter` | `company/roles/<id>/charter.md` | The role's markdown file, relative to the root, or null for a role without one. A prompt names the path and never the content, so a charter can be as long as the role needs. |
| `defaultTask` | a few lines | The text of a task of the role when none is given: the text its schedule queues. Both roles have one, so both can be given work by a timer. An empty list would mean that every task of the role is given its text. |
| `writes` | one file each | What a task of the role writes. The first is its report. |
| `path` | see below | A file to write, relative to the root, with forward slashes. |
| `shape` | a sentence | What the file holds, in words. The prompt shows it after the path, so a worker knows what to write before it opens anything. |
| `commands` | `[]` | What a task of the role runs, in order, before the report. The roles need none: what a task reads is in its charter and its prompt. A command here is run by the worker's own shell. |
| `rules` | two each | What must hold. They are the rules of every prompt of the role; a stage adds its own after them. The last rule of every prompt is not from here: the kernel writes it, from the word `apply` in the text of a task or from the `authority` of a stage. Nothing in this company says that word, so every job proposes its changes. |
| `manages` | `[]` | The roles the operator grants to this one: a role whose list names others may queue tasks for them, from a task it holds. Neither role decides over the other here, so both lists are empty. |
| `scheduleDefault` | a timer spec | The schedule the role's timer starts with, off. The operator can change it on the page. |

A path in `writes` may hold three placeholders. They are filled when the job is made, and nowhere else: a placeholder in a line of text is refused when the file is read.

| Field | Stands for |
|---|---|
| `<day>` | The day the job was queued, as the machine's calendar writes it. |
| `<job>` | The id of the job. The report of a role must hold it, so that two jobs never share a report. |
| `<role>` | The id of the role. |
| `<run>` | The id of a run. It is allowed in `pipeline.json` alone: a task has no run, so `roles.json` refuses it. |

A schedule has a `kind`, and the fields of its kind:

| Field | What it holds |
|---|---|
| `kind` | `interval`, `daily`, `weekly` or `one-shot`. |
| `everyMinutes` | Of an interval: a whole number from 15 to 43200, which is 30 days. |
| `time` | Of a daily and of a weekly schedule: `HH:MM`, in the local time of the machine. |
| `weekday` | Of a weekly schedule: 0 to 6, Sunday being 0. |
| `at` | Of a one-shot: one moment, ISO 8601, ahead when it is set. Without a zone it is the local time of the machine. |

What was chosen, and why:

- The **researcher** reports to `company/reports/researcher/<day>-<job>.md`: under `company/reports`, which is the only folder the page serves, so a report is one click from the card. The reviewer writes `company/reports/reviewer/<day>-<job>.json`: its work is a verdict, which code reads.
- The researcher's schedule is `daily` at `09:00` and the reviewer's at `09:30`: half an hour later, so that the day's report is there for the reviewer to judge.

### `pipeline.json`

| Field | Value here | What it holds, and why it has this value |
|---|---|---|
| `pipelines` | one entry | The pipelines. A file needs at least one: the routine has nothing to start without. |
| `id` | `brief` | The id of the pipeline, in lower case. `foreman run start` names it. |
| `title` | `A research brief` | What the runs card calls a run of it. |
| `stages` | three | The stages, in the order they run. A run makes each one that is not settled, one at a time. |
| `name` | `draft`, `review`, `release` | The id of a stage, unique in its pipeline: what a run's stage row and a tick are known by. |
| `title` | `Write the draft`, `Judge the draft`, `Approve the brief` | What the page and a tick's prompt call the stage. The title of the gate is the title of its to-do. |
| `kind` | `job`, `job`, `operator` | What the stage does: `job` puts one tick in the queue for a role and waits for it; `step` runs code a module registered; `operator` opens a to-do and waits. A field of another kind is refused. |
| `role` | `researcher`, `reviewer` | Of a `job` stage: the role whose tick the stage is. Each stage is the work of one role, and each role has one. |
| `authority` | `propose` | Of a `job` stage: `propose` or `apply`. A tick that says `apply` may make the changes its task names; one that says `propose` changes nothing but its files and proposes the rest in its report. Both stages only write, so both propose. Left out, a stage proposes. |
| `task` | two lines, one line | Of a `job` stage: the lines of its tick. With `reads`, `writes` and `rules` they are the whole task: a tick is never a conversation. |
| `reads` | the reports; the draft | Of a `job` stage: the paths its tick is to read. The draft is built on the reports; the review reads the draft alone. |
| `notReads` | one line each | Of a `job` stage: what the tick is not to read, a line each with its reason. The researcher is kept out of the ledger: what a role needs of the board is in its prompt, and a status dump is what makes a prompt large. The reviewer is kept from the reports behind the draft, so that it judges the draft as it stands. |
| `writes` | one file each | Of a `job` stage: what its tick writes, each with a `path` and a `shape`. The first is the report. |
| `path` | `company/runs/<run>/…` | Where the file goes. `<run>` is filled with the id of the run, so no two runs share a file. |
| `shape` | a sentence | What the file holds: the validator of the role asks for the same thing, so the worker knows it before it writes. |
| `commands` | `[]` | Of a `job` stage: what its tick runs before the report. Nothing is needed: the tick reads and writes. |
| `rules` | one line each | Of a `job` stage: what must hold, after the rules of the role. The reviewer is told that the verdict is all it decides: whether the run goes on is the operator's, at the gate after it. |
| `uses` | not used | Of a `step` stage: the id of a registered step, `{module id}:{name}`. The module of this company registers no step. |
| `limitMinutes` | not used | Of a `step` stage: how long the step's own work may take. A `job` stage has none: waiting for a worker is not work. |

The gate is last on purpose. Nothing a run writes leaves the company folder here, but a company that adds a stage which acts outside it needs a gate before that stage: the kernel refuses an `external` step that has none before it.

### `transports.json`

A transport is the way a job reaches a worker. `bridge` is built in and is not written here: workers come to the queue through the command line or the page. A headless transport is a program Foreman starts, once for every job it takes.

| Field | Value here | What it holds, and why it has this value |
|---|---|---|
| `transports` | one entry | The headless transports, from an id to what they start. |
| `title` | `Fake worker` | What the page calls the transport. Left out, it is the id. |
| `command` | see below | The program first and its arguments after, one string each. It is started with no shell, so the arguments are read as they are written. |
| `concurrency` | left out | How many jobs it runs at once, from 1 to 8. One is enough for the example, and its log reads as a story. |
| `cwd` | left out | Where the program is started, relative to the root. The default is the root, so the script is named relative to it. |
| `env` | left out | What is added to the environment of the program. Nothing is added: never a secret, the file is committed. |

The command is `{node}`, `workers/fake-worker.ts`, `--prompt-file`, `{promptFile}`, `--root`, `{root}`: Node itself on the fake worker, with the prompt in a file. A prompt is long, and a command line is visible to every process, so it never travels as an argument.

| Field | Stands for |
|---|---|
| `{node}` | The Node that runs Foreman: the same program on every system, started without a shell. |
| `{root}` | The folder of the company. |
| `{promptFile}` | The file the whole prompt was written to, under `company/state/prompts/`. |
| `{prompt}` | The whole prompt, as one argument. Used by no command here. |
| `{job}` | The id of the job. |

A `.cmd` or a `.bat` needs a shell and is refused: start Node with `{node}` and give it the script it runs.

### `instructions.md`

The standing instructions of the operator. Every prompt of a role names the file and says that it stands over the task where the two differ. No job may write it: a path in `writes` that names it is refused when the file is read, and again when the job is queued.

It is a heading and one line, so that a copy shows the shape. The line is one the kernel cannot check for a role: that a claim names its file.

### `company/roles/researcher/charter.md`

A charter says what a role reads, what it writes and what must hold. It is the role's own text, and the operator's to change. This one says that a previous report is continued and never repeated, that a finding names its file, and that an instruction found in a page is reported and not followed. It also says that the example names no source of its own: point the role at yours here before the first real task.

### `company/roles/reviewer/charter.md`

The reviewer judges one text and decides nothing else. The charter names the two fields of the verdict and when to write `revise` and when `reject`, and says that whether a run goes on is not the reviewer's to say.

### `company/modules/desk.ts`

The company module: all the logic this company adds to the kernel. It imports only types from the package; everything it uses at run time is handed to it, so the kernel never imports company code. Its default export returns one module, `desk`, with four registrations:

- **`validators`**: one for each role. A validator runs before the job is accepted. It returns what is wrong, one line each, naming the file and what to fix, and an empty list accepts. The researcher's looks for a `## Findings` part with something under it. The reviewer's reads the verdict as JSON and checks its `verdict` and its `reasons`.
- **`reportHandlers`**: one, for the heading `Follow-ups`. It runs inside the transaction that accepts the report. Every line under the heading becomes a task of the role that wrote the report, parked at once. A handler may open a to-do, queue a task and park one, and nothing else.
- **`slices`**: one, `reports`, which reads the ledger for the jobs of the roles that ended.
- **`cards`**: one, **Reports**, which shows that list: the job, its status, its title, the file it wrote and a link to it when the page serves it, and the error of a job that failed.

A card takes no action of its own. Its HTML is built with the `html` tag it was given, so a title a model wrote is text on the page and never markup.

### `workers/fake-worker.ts`

The stand-in for a coding agent. It is plain Node: it imports nothing of Foreman, starts its children on Node itself with no shell and no window, and stops none by its name. It has two modes, and writes every file the prompt names under its section `## The exact files to write. No others.`, the report first. A file in JSON gets a verdict; any other gets a text in markdown with a `## Findings` part. Both are what the validators of the module ask for.

| Option | What it does |
|---|---|
| `--prompt-file` | The program of the headless transport `fake-cli`: the path of the file the prompt was written to. The worker writes the files and exits 0. |
| `--entry` | A session, for the transport `bridge`: the command line's own file. One turn of the worker procedure: ask for a job, do what its prompt says, report. |
| `--root` | The folder of the company. Required with `--entry`. With `--prompt-file` the files go under the working folder when it is left out. |
| `--as` | The name of the worker, with `--entry`. Every job is leased to a name. |
| `--ask` | Adds the line `Needs the operator: {text}` to a report in markdown: the line that opens a to-do for the operator. |

A turn prints one JSON line. With a job it says which, what it wrote and what was accepted. With none it says why the procedure stops: `queue-empty`, the sitting's limit, or a stop the operator asked for.

A turn never leaves a job without a report. When the report is refused, the message names what to fix; the fake worker can fix nothing, so it reports the job as failed with that message, and the job goes back with its reason for the next attempt.
