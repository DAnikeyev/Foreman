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
