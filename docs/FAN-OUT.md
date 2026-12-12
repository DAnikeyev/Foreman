# Fan-out: the cost and the design

Fan-out is one job's work handed to several jobs that run at once. This page says when that costs less than doing the
work in one session, gives the rule to decide, and designs the piece the kernel lacks on the queue it already has.
Nothing of it is built, and shards — the kernel cutting one task up by itself — are not designed here. A look taken on
2026-12-12: the prices are the providers' public ones, read that day from the three pages named at the end, and no
figure here was measured on any company. The letters stand for a company's own; the example is round numbers, to show
how the rule is used. Section numbers are those of `ARCHITECTURE.md`.

## What is here already

- A manager delegates with `{commands.delegate}` while it holds its own task: the task it queues has `parentId`, its
  prompt says which job delegated it, and a cancelled parent takes its children with it (§6.10, §6.2.9).
- Version 0 has no "wait for the children": the manager reports its own task done and reads what they reported in its
  next task, which somebody has to queue.
- `foreman tick next --count {n}` leases up to `queue.batchMax` jobs to one session, for a session that hands them to
  helpers of its own. The helpers are not jobs: no lease, no report checked by code, no row of usage.
- A prompt is built once, when a job is queued, and stored whole (§6.6); a job with a `onceKey` is made once for ever
  (§6.2.11).

## The cost of one session, and of N

The parts of one piece of work, in tokens of input:

| Letter | What it stands for |
|---|---|
| `s` | The standing part of a prompt: the instructions, the charter, the rules, the commands. Every session reads it before any work |
| `g` | What one piece adds to the context while it is done: what it reads, what its tools answer, its draft |
| `t` | The model calls one piece takes |
| `r` | The report of one piece, as the one that reads it pays for it |
| `p` | The cutting: what the parent writes to hand the pieces out |

**One session, N pieces in a row.** Every call sends the whole context again. At the calls of the k-th piece the context
holds the standing part and what the pieces before it left there: at most `s + k·g`. Over all N: `t·N·s + t·g·N(N+1)/2`.

**Fan-out, N children and a parent.** A child's context never holds more than its own piece: `t·(s + g)` each. The parent
is paid two contexts, once each: the one that cuts the work, `s + p`, and the one that reads the reports, `s + p + N·r`.

So fan-out costs less input exactly when `t·g·N(N−1)/2 > 2(s + p) + N·r`. The left is what one session re-reads because
it carries the pieces before it; the right is the price of a parent.

**With a cache.** Providers keep the start of a context and sell what is read again from it for a fraction of the price,
as long as the calls come closer together than the cache lives. Multiply the left of the rule by `c`, the price of a
cached read: 0.1 of an ordinary read on most models and 0.05 on some, at both providers, and 0.025 at one. The cache
also serves fan-out: sessions started at once from one folder build the same start and can read one another's cache — so
says the documentation of Claude Code, and no hit is promised — so the first child alone may pay for the write: 1.25 times
an ordinary read for the short life, at both providers, 2 and 2.5 times for the long one.

**An example, in round numbers:** `s` = 3,000, `g` = 12,000, `t` = 4, `r` = 800, `p` = 2,000.

| N | One session re-reads | With `c` = 0.1 | A parent costs | The cheaper, with the cache |
|---|---|---|---|---|
| 2 | 48,000 | 4,800 | 11,600 | one session |
| 3 | 144,000 | 14,400 | 12,400 | fan-out, at the edge |
| 5 | 480,000 | 48,000 | 14,000 | fan-out |
| 10 | 2,160,000 | 216,000 | 18,000 | fan-out |

The left grows as the square of N and the right in a straight line, so fan-out wins from some N on; where is `t·g`: a
piece that takes twenty calls instead of four, or reads three times more, makes it cheaper from two pieces on, cache or no cache.

## The rule

Four questions, in order:

1. Can the pieces be done apart, each from what it is given? A piece that needs what another piece learns is a next job.
2. Does one piece fit a context, with the standing part and room to work (`s + g` well under the window)? If not, the
   piece is too big: cut it smaller before handing any out.
3. Do all N pieces fit one context (`s + N·g`)? If not, fan-out is the only way, whatever it costs.
4. Else compare `c·t·g·N(N−1)/2` with `2(s + p) + N·r`. The left larger: fan-out. Otherwise one session.

The rule prices input alone: not wall time, where N children finish in the time of one, nor a bad cut, which every child pays for.

## The design: a reading for every fan-out

The kernel lacks one piece: **the reading**, the task in which the manager reads what its children reported. It is queued
by itself, and it is a job of its own.

**1. It is queued when the last delegated task ends.** The children of a task are the tasks that have it as `parentId`.
When the last of them that is open — `queued`, `parked` or `leased` — has ended, and the parent is `done`, the kernel
queues one task of the parent's role, in the transaction that ended the later of the two. It is made once for ever, by
the `onceKey` `reading:{parent}`. Three rules keep it small:

- The parent must be `done`: a parent still at work may delegate more, and one that failed or was cancelled gets no
  reading — a cancelled parent has taken its children with it.
- Only tasks are waited for. A to-do that a child's report opened is the operator's, and may wait for days.
- A reading delegates nothing: `task add --parent {a reading}` is refused. A manager that finds more work in the reports
  asks the operator, as its prompt already has a line for: `Needs the operator:` (§6.6).

**2. What it is told.** Its prompt is built when it is queued, by the roles (§7.5), and stored whole as every prompt is:

- The standing parts of a task's prompt (§6.6), and where line 8 says which job delegated: `This task reads the reports
  of the tasks that job {parent} delegated.`
- One block a child, oldest first: its role, its title, its task lines, how it ended — `done`, or `failed` or `cancelled`
  with its error — and its report, the text of the file its result names, read under the root.
- A budget: the blocks are cut to keep the whole under `limits.promptChars`; a report that does not fit is named by its
  path and not quoted.
- Its own task lines: read the reports; where a task failed, do that piece again or ask the operator; write the report.
  Its `writes` are the role's, with the reading's own id.

**3. A most for what one task delegates.** A setting of the ledger, section `queue`: `maxChildren`, 16 by default. Past
it `task add --parent` is refused, naming the parent, the most and what was asked — a guardrail, like the rest of §6.10.

**Why a job of its own, and not the parent made ready again.** A prompt is built once and never changed (§6.6), and the
reading has another prompt. As a job it gets what every job gets — a row of usage for each attempt, a report checked by
code, a place on the board — and nothing in the state machine moves; a parent made ready again needs a second prompt and
a status that says it waits.

Left out: shards, for the manager cuts and the kernel only carries and reads; and trees deeper than two, for a reading
delegates nothing.

## Where the prices come from

- OpenAI, *Prompt caching*: <https://developers.openai.com/api/docs/guides/prompt-caching>. GPT-5.6 and later: a cached
  read is 0.1 of the ordinary input price on most models and 0.05 on some; a cache lives at least 30 minutes, 12 hours on
  request, and a write into it is 1.25 times the input price, or 2.5 into the long one; 1,024 tokens are cached at least.
- Anthropic, *Prompt caching*, in the documentation of Claude Code: <https://code.claude.com/docs/en/prompt-caching>. A
  cache lives five minutes, one hour on request, and each hit resets the timer; sessions run in parallel in one directory
  read one another's cache.
- Anthropic, *Pricing*: <https://platform.claude.com/docs/en/about-claude/pricing>. A write is 1.25 times the base input
  price for five minutes and 2 times for one hour; a read is 0.1 of it on most models, and 0.05 or 0.025 on some.
