import type { AttemptOutcome, JobKind, ReportedUsage } from "../jobs/index.ts";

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
  /** What its worker reported with its report (§6.11). Null when it reported none, or when what the row holds is no usage of the shape above. */
  reported: ReportedUsage | null;
}

/**
 * What the workers reported, summed on its own (§6.11): the numbers of the harnesses, beside the characters and the
 * time the kernel measured, and never added to them. A count that no attempt gave is null, and never a zero.
 */
export interface ReportedSum {
  /** The attempts that reported a usage. */
  attempts: number;
  inputTokens: number;
  outputTokens: number;
  /** Null where no attempt reported it. */
  cachedTokens: number | null;
  reasoningTokens: number | null;
  costUsd: number | null;
}

export interface UsageSum {
  attempts: number;
  /** The prompt's characters, once for each attempt: what each attempt cost to read. */
  promptChars: number;
  /** Of the attempts that ended. */
  wallMs: number;
  byOutcome: Record<AttemptOutcome, number>;
  /** Summed on its own, beside the rest. */
  reported: ReportedSum;
}

export interface UsageGroup extends UsageSum {
  /** A role id, a worker name, or a local day (`YYYY-MM-DD`). */
  key: string;
}

/** The reports of one model, summed. */
export interface UsageByModel extends ReportedSum {
  /** The model as its workers named it. */
  model: string;
}

export interface UsageSummary extends UsageSum {
  /** At most 50 each, the most used first. */
  byRole: UsageGroup[];
  byWorker: UsageGroup[];
  byDay: UsageGroup[];
  /** At most 50, the most reported first. */
  byModel: UsageByModel[];
}
