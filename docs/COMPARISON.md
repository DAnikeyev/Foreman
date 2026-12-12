# Foreman beside its neighbours

A look, taken on 2026-12-12, at what seven projects do that Foreman does too, and at what they do
otherwise. It is here so that a person who is choosing can see the differences from one page, and so
that the plan can say what to take from them and what to leave.

How to read it:

- Every row of the tables in *One by one* ends with the page it was read from; the table at a glance
  sums them up and carries no links of its own. The link is the proof; this page is the summary.
- Nothing is copied from a neighbour: each row is said here in this document's own words. A name in
  back ticks — a parameter, a field, a state — is the neighbour's own.
- *Not found* means that the pages read said nothing of it. It does not mean the project has nothing.
- Things move. The date of each fact is the date above; a release, a licence or a wind-down may have
  changed since.

## The six questions

1. **Who calls the model.** Does the project's own process talk to a model, or does it hand the work
   to a program someone else wrote — a coding agent, a chat, your own code?
2. **The unit of work.** What is one item of work: a role's action, a task, a ticket, a workflow, a job?
3. **What persists.** Where the state lives between two steps and after a crash, and whether a run
   goes on when the process comes back.
4. **How a person approves.** Where a person can stop the work, say no, or answer a question, and how
   that is decided.
5. **How token use is counted.** What is recorded of what the model was given and gave back, and
   whether a cost in money is among it.
6. **The licence.** The identifier, and anything added to the standard text.

## At a glance

| | Who calls the model | One unit of work | What persists | How a person approves | Token use | Licence |
|---|---|---|---|---|---|---|
| **Foreman** | Nobody in the process: it queues a prompt, and any coding agent is the worker | A job of one queue: a tick, a task, a to-do | One SQLite file, the ledger; a run resumes after a restart | A report line that opens a to-do; a stage of a pipeline that waits for the operator | Prompt characters and wall time per attempt; not tokens | MIT |
| **MetaGPT** | The framework | A role's action inside a written procedure | Files in a workspace folder; resuming a run: not found | A switch on a role: the run pauses for input in the terminal | Tokens, and a cost in money, with a budget | MIT |
| **CrewAI** | The framework | A task given to an agent | A memory store, LanceDB by default; a production one by MongoDB or your own | A flag on a task: a person reviews the agent's answer | Tokens per run, with the cached reads a part of the total, not on top; a cost in money: not found | MIT |
| **Symphony** (OpenAI) | A coding agent's own command line, started by the service | An issue of a tracker | The tracker and a folder per issue; no database; a run in flight is not resumed | Left to each implementation: the spec decides no policy | Tokens per session: input, output and total; a cost in money: not found | Apache-2.0 |
| **Vibe Kanban** | Coding agents' own command lines, started by the app | A card of a board, in a workspace of its own | A database; which engine, the pages read do not say | A person reads the diff and answers the agent; then the pull request | A gauge of the context per session; an accounting per task: not found | Apache-2.0 |
| **Temporal** | Your own code, in a worker you wrote | A workflow execution, made of activities | Event history in the server's database; a workflow is rebuilt from it after a crash | Signals and updates, placed by you in the code | Not found | MIT |
| **LangGraph** | Your own code, in a node you wrote | A step of a graph | Checkpoints of the graph's state: in memory, in SQLite, in Postgres | An interrupt placed anywhere in the code, answered by a command | Not found on the pages read | MIT |

## One by one

### Foreman, on the same six rows

Stated here so that the comparison is fair: the rows above are what Foreman is on `main`. Its
sources are its own architecture document and its licence file.

| Question | Foreman |
|---|---|
| Who calls the model | Nobody. The process queues a whole prompt and checks the file a worker writes back. Any coding agent is the worker: one that comes to the queue (the `bridge` transport), or one that Foreman starts through a command line of `transports.json`. ([architecture, §1.1](ARCHITECTURE.md)) |
| One unit of work | One row of one queue: a `tick` bound to a stage of a run, a `task` of a role, or the operator's to-do. A tick and a task have a lease, a backoff and a limited number of attempts; a to-do is never leased. ([§6.2, §6.11](ARCHITECTURE.md)) |
| What persists | One SQLite file with every change as an event. A run that was going on when the server stopped is taken up where it stood at the next start. ([§6.3](ARCHITECTURE.md)) |
| How a person approves | A stage of kind `operator` stops a run until the operator continues or rejects it, and it opens a to-do. Every report line that begins `Needs the operator:` opens a to-do too. ([§6.3, §6.7](ARCHITECTURE.md)) |
| Token use | One row per attempt: the characters of the prompt, the wall time, and how the attempt ended. The model's tokens are not known to the process. ([§6.11](ARCHITECTURE.md)) |
| Licence | MIT. ([LICENSE](../LICENSE)) |

### MetaGPT

A framework that gives large language models the roles of a software team and has them follow a
written procedure. Last push seen on 2026-01-21; the release GitHub marks as the latest is from
April 2024.

| Question | What the sources say |
|---|---|
| Who calls the model | The framework. The key and the model are set in a file of the home folder, `~/.metagpt/config2.yaml`, and one command runs a whole project. ([README](https://github.com/FoundationAgents/MetaGPT)) |
| One unit of work | A role's action: the README makes a written procedure for a team its core idea, applied to a team of models. ([README](https://github.com/FoundationAgents/MetaGPT)) |
| What persists | Files: a run creates a repository under a `workspace` folder. A database, or the resuming of a run after a crash: not found. ([README](https://github.com/FoundationAgents/MetaGPT)) |
| How a person approves | A role made with `is_human` set to true makes the run pause at that role's turn and wait for a line in the terminal. The page read is the guide of v0.6, and says itself that the terminal is inconvenient for a text of several lines or a structured write-up. ([human engagement, v0.6](https://docs.deepwisdom.ai/v0.6/en/guide/tutorials/human_engagement.html)) |
| Token use | A cost manager keeps the prompt tokens, the completion tokens and a cost in money, and keeps a budget, 10.0 unless one is given. ([cost manager](https://raw.githubusercontent.com/FoundationAgents/MetaGPT/main/metagpt/utils/cost_manager.py)) |
| Licence | MIT. ([LICENSE](https://raw.githubusercontent.com/FoundationAgents/MetaGPT/main/LICENSE)) |

### CrewAI

A framework where agents with a role, a goal and a backstory do tasks, in a crew in a fixed order or
under a manager, or in an event-driven flow. Release 1.15.52 on 2026-12-11.

| Question | What the sources say |
|---|---|
| Who calls the model | The framework. Its agents use the OpenAI API unless another model is given. ([README](https://github.com/crewAIInc/crewAI)) |
| One unit of work | A task: one assignment an agent completes. ([tasks](https://docs.crewai.com/concepts/tasks)) |
| What persists | A memory store: LanceDB under a folder of the project by default, and for production MongoDB or a storage backend of your own. Whether a crew's run resumes after a crash: not found. ([memory](https://docs.crewai.com/concepts/memory)) |
| How a person approves | A flag on each task, `human_input`, off by default: a person reviews the answer the agent gives. ([tasks](https://docs.crewai.com/concepts/tasks)) |
| Token use | After a crew runs, `usage_metrics` holds the tokens of all its tasks; `total_tokens` is what was billed, prompt and completion, and cached reads are a part of it, not added on top. A cost in money: not found. ([crews](https://docs.crewai.com/concepts/crews)) |
| Licence | MIT. ([LICENSE](https://raw.githubusercontent.com/crewAIInc/crewAI/main/LICENSE)) |

### Symphony (OpenAI)

A specification of a service that watches a tracker and runs a coding agent on each issue in a
folder of its own, with an experimental implementation in Elixir beside it. The README calls it an
engineering preview for trusted environments. Release v0.0.3 and last push on 2026-09-15.

| Question | What the sources say |
|---|---|
| Who calls the model | A coding agent's command line, started by the service: `codex app-server` unless configured otherwise, run through a login shell in the folder of the issue. ([SPEC](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)) |
| One unit of work | An issue, which an adapter may take from a ticket, a card or any other object of the tracker; each attempt at one is bounded, by default to twenty turns of the agent. ([SPEC](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)) |
| What persists | The tracker, and a folder per issue that is kept from one run to the next. No database: after a restart no retry timer is restored and no session in flight is taken to be recoverable. ([SPEC](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)) |
| How a person approves | The spec requires no one policy for approval, sandbox or confirmation, and asks each implementation to write down the one it chose. A run may end in a state a person reviews, rather than in done. ([SPEC](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)) |
| Token use | Per session: input, output and total tokens; per run: the same in aggregate, with the seconds it ran. How many of the input tokens were read from the cache, and a cost in money: not found. ([SPEC](https://raw.githubusercontent.com/openai/symphony/main/SPEC.md)) |
| Licence | Apache-2.0, the standard text. ([LICENSE](https://raw.githubusercontent.com/openai/symphony/main/LICENSE)) |

The README adds what the agents give as proof of their work in the demo — the status of a continuous
integration run, the remarks of a review, a walkthrough — and that a pull request is landed when it
is accepted. ([README](https://github.com/openai/symphony))

### Vibe Kanban

A board on which each card is one run of a coding agent, in a workspace with a branch, a terminal and
a development server. Ten agents and more can be swapped between. **The company behind it closed.**
On 2026-04-10 it wrote that most users were on the free tier and that it found no business model it
wanted; the project goes on, open source and kept by its community, and the hosted services went
thirty days later. Release v0.1.48 on 2026-12-05 — its tag carries a build number after that.

| Question | What the sources say |
|---|---|
| Who calls the model | The coding agents' own command lines, started by the app: Claude Code, Codex, Gemini CLI and others. ([README](https://github.com/BloopAI/vibe-kanban)) |
| One unit of work | A card, each in a workspace of its own. ([README](https://github.com/BloopAI/vibe-kanban)) |
| What persists | A database; which engine, the pages read do not say. The hosted side — the boards, the remarks, the organisations — was removed with the company. ([README](https://github.com/BloopAI/vibe-kanban), [shutdown](https://www.vibekanban.com/blog/shutdown)) |
| How a person approves | A person reads the diff, leaves a remark in it, and the agent is told without leaving the page; the pull request is reviewed on the forge after that. ([README](https://github.com/BloopAI/vibe-kanban)) |
| Token use | A gauge of how full the context is, per session, with the advice to begin a new session when it is high. An accounting of tokens or of money per task: not found. ([sessions](https://vibekanban.com/docs/workspaces/sessions)) |
| Licence | Apache-2.0, the standard text. ([LICENSE](https://raw.githubusercontent.com/BloopAI/vibe-kanban/main/LICENSE)) |

### Temporal

A durable-execution platform: a server that runs workflows as code and remembers every step of each,
with SDKs in several languages. It began as a fork of Cadence. Release v1.32.3 on 2026-12-07.

| Question | What the sources say |
|---|---|
| Who calls the model | Your own code. A model is called from an activity you wrote, if you write one: an activity is for what touches the world outside, and the documentation names a call of a model among them. ([README](https://github.com/temporalio/temporal), [workflows](https://docs.temporal.io/workflows)) |
| One unit of work | A workflow execution, made of activities for the steps that change something. ([workflows](https://docs.temporal.io/workflows)) |
| What persists | The history of events, which the documentation calls the source of truth for a workflow, in a database the server needs — Cassandra, MySQL or PostgreSQL. A workflow whose worker crashed is rebuilt from that history. ([workflows](https://docs.temporal.io/workflows), [deployment](https://docs.temporal.io/self-hosted-guide/deployment)) |
| How a person approves | Nothing built in. A person's decision enters a running workflow as a signal, which is asynchronous and returns nothing, or as an update, which is synchronous and can return a result; both are placed by you in the code. ([message passing](https://docs.temporal.io/develop/python/message-passing)) |
| Token use | Not found. ([README](https://github.com/temporalio/temporal)) |
| Licence | MIT. ([LICENSE](https://raw.githubusercontent.com/temporalio/temporal/main/LICENSE)) |

### LangGraph

A low-level framework for long-running agents with a state, written as a graph of nodes. Release
1.3.3 on 2026-12-12.

| Question | What the sources say |
|---|---|
| Who calls the model | Your own code. A node is a function you wrote, and it may call a model or run any other code. ([graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)) |
| One unit of work | A step of the graph. ([persistence](https://docs.langchain.com/oss/python/langgraph/persistence)) |
| What persists | Checkpoints of the graph's state, kept by thread: in memory, which is lost when the process restarts; in SQLite; or in Postgres for production. Resuming after an interruption and recovering from a failure are named as uses of it. ([persistence](https://docs.langchain.com/oss/python/langgraph/persistence)) |
| How a person approves | An interrupt, which is dynamic: it stands anywhere in the code and may be conditional. To answer it the graph is invoked again with a command that carries the answer, which needs a checkpointer and the thread's id. ([human in the loop](https://docs.langchain.com/oss/python/langgraph/human-in-the-loop)) |
| Token use | Not found on the pages read. ([README](https://github.com/langchain-ai/langgraph)) |
| Licence | MIT. ([LICENSE](https://raw.githubusercontent.com/langchain-ai/langgraph/main/LICENSE)) |

## What to adopt, and what to avoid

Foreman's place follows from the first column of the table: of the six neighbours, only Symphony and
Vibe Kanban leave the model to a coding agent, and of those two only Vibe Kanban takes any agent.
Foreman keeps that, and adds what neither has: a validated report, a ledger with a lease for every
tick and task, and a process that holds no key.

### Adopt

1. **Tokens as a field of the record, with what was read from the cache among them.** CrewAI keeps
   the cached reads apart from the total, as a part of it and not on top. Why it matters is in the
   documentation of the agents a worker would be: in the example of Codex's, 24,448 of 24,763 input
   tokens were read from the cache ([non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode)),
   and Claude Code's says that history read again goes at the cached rate
   ([costs](https://code.claude.com/docs/en/costs)). A prompt measured in characters says nothing of
   a cost; a token count that a worker reports does.
2. **A folder for each unit of work, kept from one attempt to the next.** Symphony gives each issue a
   folder and keeps it across runs; Vibe Kanban gives each card a branch and a terminal. A job whose
   files survive its own failure can be tried again without doing the first part twice.
3. **An approval that stands exactly where the risk is.** LangGraph lets an interrupt stand anywhere
   and be conditional; CrewAI puts the decision on each task. One gate at the end of a pipeline is a
   beginning: a list of what must wait for a person, by kind of change, is the step after it.
4. **The diff as the thing a person reads.** Vibe Kanban shows the change and takes the remark back
   to the agent. A job's drawer that showed what the job wrote, and let the operator answer with a
   task, would shorten the loop from a report to the next try.
5. **A document that says what it does not decide.** Symphony requires no one policy for approval and
   asks each implementation to state its own. Foreman's architecture document already lists its
   decisions with the alternative; it could say as plainly what is left to the operator.
6. **The history as the record.** Temporal rebuilds a workflow from its history and nothing else.
   Foreman's ledger writes an event for every change; a page that reads a job's events as its story
   is a small step from what is there.

### Avoid

1. **A framework that calls the model from its own process.** MetaGPT and CrewAI do, and with
   LangGraph the call is a function you write inside it. The worker is then a model behind an API,
   not a program that can read a folder, run a command and be replaced by any other.
2. **An approval that waits for a terminal.** MetaGPT's human role pauses the run for a line typed
   into the same terminal. A process that must stay open for a person is a process that cannot be
   left alone.
3. **A server to run beside your own.** A Temporal service that is deployed needs its own server and
   one of three databases ([deployment](https://docs.temporal.io/self-hosted-guide/deployment)). Its
   development server is one process with nothing to install, and keeps its state in memory by
   default ([development server](https://docs.temporal.io/develop/run-a-development-server)): good
   to try with, and not what anything runs on. One process and one file that can be copied is what
   Foreman is when it is tried and when it is deployed.
4. **A memory that is a store of its own, with no bound decided.** CrewAI's memory is a database
   beside the run, LanceDB by default and a backend for production. The previous report is a memory
   with a bound: what the role wrote, and no more.
5. **A shell between the queue and the worker.** Symphony starts the agent's command through a login
   shell, which reads a profile before the command runs. A child started from an array of arguments,
   with no shell, does only what was written for it.
6. **A feature that lives somewhere else.** Vibe Kanban's boards, remarks and organisations were
   hosted, and went when the company did; what was local went on. What Foreman can do, it does on the
   loopback address, with nothing of anybody's between.
