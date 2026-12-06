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
