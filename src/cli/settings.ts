// The settings (§6.23): every section in the order of the table, the kernel's three and then those of
// the company's modules, each read and changed through the one function of foundation that keeps a
// setting in one home. Which transports are registered is the composition root's to know: it says so
// through the wiring when there is one, and without it the built-in transport alone is there (§7.11).
import { changeSettings, readSettings, Refusal } from "../core/index.ts";
import type { SettingsSection } from "../core/index.ts";
import { QUEUE_SETTINGS } from "../jobs/index.ts";
import { transportSettings, WORKER_SETTINGS } from "../transports/index.ts";
import { noMore, word } from "./args.ts";
import type { Handler, Scope } from "./run.ts";
import { serverAnswers } from "./status.ts";

/** The transport that is built in: the one registered when nothing is wired. */
const BRIDGE = "bridge";
const EXAMPLE = '{ "attempts": 4 }';

/** Every section in the order of §6.23. `registered` names the transports that exist, for the check the section "transport" makes at a write. */
export function sectionsOf(registered: readonly string[], modules: readonly SettingsSection[]): SettingsSection[] {
  return [transportSettings((id) => registered.includes(id)), QUEUE_SETTINGS, WORKER_SETTINGS, ...modules];
}

/** The sections of the company as its commands list them. */
export async function sections(scope: Scope): Promise<SettingsSection[]> {
  const extensions = await scope.extensions();
  return sectionsOf(extensions?.transportIds() ?? [BRIDGE], extensions?.settingsSections() ?? []);
}

export const settingsCommands: Readonly<Record<string, Handler>> = {
  settings: async (scope, args) => {
    noMore(args, 0);
    const all = await sections(scope);
    return { ok: true, settings: readSettings(scope.ctx.ledger, all), sections: all };
  },

  // The words after the section are the fields: a shell that lost the quotes around them splits the JSON into words.
  "settings set": async (scope, args) => {
    const section = word(args, 0);
    const text = args.words.slice(1).join(" ");
    if (text.trim() === "") throw new Refusal(400, `{json} is needed: ${args.usage}`);
    let patch: unknown;
    try {
      patch = JSON.parse(text);
    } catch (error) {
      const said = error instanceof Error ? error.message : String(error);
      throw new Refusal(400, `the fields are not JSON (${said}): give them as a JSON object, for example '${EXAMPLE}'. ${args.usage}`);
    }
    // The cast says what the caller is asked for: foundation refuses what is not an object of the section's fields.
    const all = await sections(scope);
    const settings = changeSettings(scope.ctx, all, section, patch as Record<string, unknown>);
    // What a server that runs goes on with, said when one answers: it read the setting when it started (§6.23).
    const fields = all.find((one) => one.id === section)?.fields ?? [];
    const said = fields.filter((field) => Object.hasOwn(patch as object, field.key) && field.whileRunning !== undefined).map((field) => field.whileRunning as string);
    const note = async (): Promise<string | undefined> => {
      if (said.length === 0) return undefined;
      try {
        return (await serverAnswers(scope)) ? [...new Set(said)].join(" ") : undefined;
      } catch {
        // The setting is written by now, so a probe that fails is no fault of the command: the line goes out without the note.
        return undefined;
      }
    };
    const found = await note();
    return found === undefined ? { ok: true, settings } : { ok: true, settings, note: found };
  },
};
