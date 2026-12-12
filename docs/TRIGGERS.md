# Triggers: a tick and a trigger, through one door

Work starts today by the clock — a timer at each due moment, the tick —, by a hand, or from inside the work. This page
designs the other ways, the triggers: a message, a change under the root, a rule on the event log, a condition on a timer.
All end in the three actions of a timer and a hand, through one function. Nothing of it is built. Section numbers are
those of `ARCHITECTURE.md`; the outside facts were read on 2026-12-13 from the pages named at the end.

## What starts work today

- **A timer.** At each due moment — a tick here, and not the job that a stage queues — its action, `fire(ctx)`, answers
  `{ note }` or `{ skipped: reason }`: the routine starts a run of its pipeline, a role's schedule queues a task of the
  role's `defaultTask`, and each skips when one of its own waits or runs (§6.4.3, §6.4.7).
- **A hand.** The page and the command line: a run (`POST /api/runs`, `run start --pipeline {id}`), a task
  (`POST /api/tasks`, `task add`), a to-do, and **Run now** on a role (§6.16).
- **From inside the work**, with no hand: a handler of a report's section queues a task (§6.9), a manager delegates
  (§6.10), and the sweep of health, which is the kernel's own, opens a to-do (§6.20).

Every road ends in one of three actions, on the one queue: a task — a role and lines of text, or its default —, a run — a
pipeline —, and the fire of a timer; the origin of what they make says who queued it (§6.2.2). Nothing starts work from a
message: the server answers the loopback alone, and its token is new at every start (§6.17). Nothing starts it from a
change of a file: the kernel walks no folder to see what changed; the one walk it makes is the write-set check's (§6.2.8).
The hooks of modules are read from the event log for the transitions of a run alone, and are code a module registers (§6.3.12).

## The door

**A trigger** is an entry of `company/config/triggers.json`, read at every use as `pipeline.json` is (D43): `{ id, title,
on, do }`, with `key` and `quietMs` where they are wanted. The file says what a trigger is. The ledger says whether it is
on — a row of a table `triggers`: `enabled`, `token`, `lastFiredAt`, `lastError` —, as it does for a timer (§6.23).

- **`on`**, the source: `{ "kind": "message" }`, `{ "kind": "change", "under": ["company/inbox"] }`, or
  `{ "kind": "event", "name": "job.failed", "where": { "role": "writer" } }`. Time is not one: it stays a timer.
- **`do`**, the action: `{ "kind": "task", "role": "writer", "task": ["…"] }` — the lines may be left out for the role's
  default —, `{ "kind": "run", "pipeline": "brief" }`, or `{ "kind": "fire", "timer": "routine" }`. These three, and no
  other: no action gives a prompt its text from outside.
- **The trip.** One function, `trip(ctx, id, source, material)`, is the door: each source calls it, and it calls an action.
  It does nothing when the trigger is off. It acts in one transaction, with the event `trigger.fired`,
  `trigger {id} tripped by {source}: {note}`. What it starts has the origin `trigger`, a seventh (§6.2.2). A refusal of the
  action is the event `trigger.failed`, and there is no second try.

**A burst is made one.** A trip of a key waits `quietMs` after the last message, change or event of that key: one waits
for a key, a later one replaces it, and it is made once. `key` is a path into the material — the body of a message, the
path of a file, the `data` of an event —, and the trigger's id when left out. The most is 6 trips a minute for a trigger;
past it a trip is `trigger.skipped`, `more than {n} in a minute`, and health says so. A trip waiting at a stop is not made.

## The three sources

**1. A message: a hook with a token of its own.** The route `POST /api/hooks/{id}` takes a JSON object of at most
`limits.bodyBytes` (65536, §6.5.3). It is the one POST that does not take the token of the server, which is new at every
start: it takes the trigger's own, in the header `X-Foreman-Hook`, compared as the token of the server is — the SHA-256
of both, `timingSafeEqual` of the digests (§6.17).

- **Where the token lives.** In the ledger, in the row of the trigger: 32 random bytes in hex, made by
  `foreman trigger token {id}` and printed once — in no HTTP answer, on no page and in no file that is committed; the
  ledger alone holds it. A trigger with no token refuses every message: 409, `the hook has no token: make one with
  foreman trigger token {id}`. It is the first secret in the ledger: should the kernel gain a keeper of secrets, the row
  would keep a name and the keeper the value.
- **The body is material, never the task.** It is written to `company/state/inbox/{id}/{n}.json` before the trip. The
  lines of `do.task` may name it as `{inbox}`, filled with that path when the prompt is built (§6.6): the one place
  outside the command strings where a word in braces is filled (§6.5.4). The role reads a message as a file, not as its task.
- **A stranger at the port.** The server answers the loopback alone (§6.17), so a message from another machine needs a
  program on this one to carry it. That program verifies its source as GitHub's webhooks are verified — an HMAC of the
  body with a secret, sent in a header of its own — and posts to the hook. A wrong token is 403, and is counted: one
  event `trigger.refused` a minute for a trigger at the most, so that a stranger cannot fill the log.

**2. A change under the root.** Every second the kernel walks the folders that change triggers name, as the write-set
check walks the folders of a job (§6.2.8): each file by its size, its moment and, where it is small enough, a digest of
its content. It tells the door the paths whose stamp moved. It is a walk and not `fs.watch`, of which Node says that it is "not 100% consistent across
platforms", that watching "can be unreliable, and in some cases impossible, on network file systems", and that the name
of the file "is not always guaranteed to be provided".

- The first walk after a start makes no trip: else every start would fire every trigger.
- A folder of more than 5000 files is not walked — the most a snapshot keeps (§6.2.8) —; its line on the page says so.
- While a job that the trigger started is under way, its folders are not walked for it: what its job writes is no change
  to it, and what else changes then waits for the next change. So a trigger does not feed on its own work.

**3. A rule on an event of the log.** Every change writes an event (§6.24). The door reads the log as the engine reads it
for the hooks (§6.3.12) — after a cursor, in pages, at the end of a look, so that an event written by another process is
seen within one look —, and for every kind. `where` compares fields of the `data` of the event for equality.

- Events written before the server started trip no rule, as they call no hook.
- A rule never acts on what a trigger made: an event whose job or run has the origin `trigger` is passed over, and a rule
  on a `trigger.*` event is refused in the file, so that no rule calls itself.

## A timer with a condition

A keeper acts while a stock is low, and not otherwise. A timer gains `when`, a test on a JSON file under the root:
`{ "file": "company/state/stock.json", "path": "units", "below": 5 }`, with five operations: `is`, `below`, `above`,
`has` and `empty`. Its action looks first. When the test does not hold, the moment is skipped and no event is written —
this amends §6.4.3, step 4, where a skipped action writes `timer.skipped` —, and the line of the timer on the page says
when it was last looked at and what it found, so that a stock which is fine for a week leaves no 672 lines. A file that
is not there, is not JSON or has no such path fails the timer once: `timer.failed`.

The keeper is then a role with `scheduleDefault: { "kind": "interval", "everyMinutes": 15 }` — 15 is the least an interval
may be (§6.4.1) — and a `when`. Every 15 minutes the stock is looked at. While it is low, a task of the role is queued,
one at a time as every schedule is (§6.4.7); once the stock is filled, the moments are skipped again.

## What is refused

| Where | What is refused | Said as |
|---|---|---|
| The file | An id twice; an `on` or a `do` of no known kind; a task of a role that is not in `roles.json`; a run of a pipeline that is not in `pipeline.json`; a timer that is not registered | `company/config/triggers.json: triggers[{i}]…`, as every config file is refused (§6.5.2) |
| A change | A folder that is not a plain path under the root, or that names `company/state` or `.git` | The file, the trigger and the folder |
| A rule | An event of no kind of §6.24; a field of `where` that the `data` of the kind never holds; a `trigger.*` event | The file, the trigger and the field |
| A message | A token missing or wrong; a body that is not a JSON object or is too large; a trigger with no token | 403; 400 or 413 (§6.17); 409 |
| At a trip | A trigger that is off; more than 6 a minute; a refusal of the action | No event; `trigger.skipped`; `trigger.failed` |

## The parts, in their order

1. **The door:** the file, the table, `trip`, the origin `trigger`, the events, `foreman trigger list`, `on`, `off` and
   `trip`, the part of the timers card and what health says of a trigger that skips. 2. **A timer with a condition.**
   3. **A message:** the route, the token, the inbox. 4. **A change under the root:** the walk, the quiet, the rule of the
   job of the trigger. 5. **A rule on an event of the log.** Each part is built by a change of its own, in this order.

## Where the outside facts come from

- Node.js, *File system: `fs.watch`*: <https://nodejs.org/api/fs.html#fswatchfilename-options-listener> — the three
  sentences quoted, under *Caveats*, *Availability* and *Filename argument*.
- Node.js, *Crypto: `crypto.timingSafeEqual(a, b)`*: <https://nodejs.org/api/crypto.html#cryptotimingsafeequala-b>.
- GitHub, *Validating webhook deliveries*: <https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries>
  — the header `X-Hub-Signature-256`, and that the hash is an HMAC of the body with the secret of the webhook.
