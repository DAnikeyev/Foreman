// The context every area works with: the root, the company's config, its paths, its ledger and a clock.
// A process makes one when it opens a company and closes it when it is done, so that its file goes.
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { loadCompany } from "./company.ts";
import { systemClock } from "./clock.ts";
import { ForemanError } from "./errors.ts";
import { openLedger } from "./ledger.ts";
import { companyPaths, realPath } from "./paths.ts";
import type { Clock, Ctx } from "./types.ts";

/**
 * The root as the disk names it. It must be a folder that is there: a company is not made in a path
 * that was mistyped. Throws ForemanError ("root.missing"), whatever is wrong with the folder.
 */
function realRoot(root: string): string {
  const absolute = resolve(root);
  let wrong: string | undefined;
  try {
    if (!statSync(absolute).isDirectory()) wrong = "it is not a folder";
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      throw new ForemanError("root.missing", `there is no folder "${absolute}": give the folder of the company with --root, or make the folder first`);
    }
    wrong = `it cannot be opened (${error instanceof Error ? error.message : String(error)})`;
  }
  if (wrong === undefined) {
    try {
      return realPath(absolute);
    } catch (error) {
      wrong = `it cannot be resolved (${error instanceof Error ? error.message : String(error)})`;
    }
  }
  throw new ForemanError("root.missing", `"${absolute}" is not a company folder: ${wrong}. Give the folder of the company with --root`);
}

// A root that is not there, is not a folder or cannot be resolved makes ForemanError ("root.missing"),
// and a folder of the paths that is a link out of the root makes Refusal (403).
/** The context of a company: its config, its paths, its ledger (made and migrated when it is new) and a clock. Throws ConfigError, and ForemanError ("ledger.unreadable", "ledger.locked"). */
export function openCtx(root: string, options?: { clock?: Clock }): Ctx {
  const real = realRoot(root);
  const company = loadCompany(real);
  const paths = companyPaths(real, company);
  const ledger = openLedger(paths.ledger);
  return { root: real, company, paths, ledger, clock: options?.clock ?? systemClock() };
}

export function closeCtx(ctx: Ctx): void {
  ctx.ledger.close();
}
