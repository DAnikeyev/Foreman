// The transports by name, the one that is built in, and the two settings sections of this area.
//
// A transport is how a job reaches a worker. The kernel names one, `bridge`: the workers come to the
// queue by themselves, through the command line or the page, and nothing is started for them. Every
// other transport is a command line of the company (transports.json) or code that a module registers,
// and the kernel knows none of them: they are added to the registry by their id, and one of them is
// in force for the whole company. Which one is a setting of the ledger, as what bounds the sitting of
// a worker is (§6.23): one home for each, and none in a file that a page cannot change.
import { ConfigError, readSettings } from "../core/index.ts";
import type { Ledger, SettingsSection } from "../core/index.ts";
import type { TransportDefinition, TransportRegistry, TransportState } from "./types.ts";

/** The id of a transport, as a worker may be named by it: lower case letters, digits and dashes. */
const ID = /^[a-z][a-z0-9-]*$/;

export function transportSettings(isRegistered: (id: string) => boolean): SettingsSection {
  return {
    id: "transport",
    title: "Transport",
    fields: [
      {
        key: "id",
        label: "Transport",
        type: "string",
        default: "bridge",
        about: "How jobs reach a worker: bridge, where the workers come to the queue by themselves; or a headless transport of company/config/transports.json, whose worker program Foreman starts for each job. It serves every role that names no transport of its own; a role may name another in company/config/roles.json, and the server starts that one too.",
        // Read once, when the server starts (§7.13): a server that runs goes on with the transport it started with.
        whileRunning: "The transport in force changes at the next start of the server: the one it started with goes on until then. A transport that a role comes to name is started at the next start too.",
      },
    ],
    // Runs at a write alone (D82). An id that is not registered any more, because its transport left the file, is read as it is and said by health: the page must stay open to change it.
    validate(values) {
      const id = values.id;
      if (typeof id !== "string" || !isRegistered(id)) {
        throw new ConfigError(
          `settings transport: "${String(id)}" is not a transport that is registered: the registered ones are those of company/config/transports.json, and "bridge"`,
        );
      }
    },
  };
}

/** The section "worker" of §6.23. */
export const WORKER_SETTINGS: SettingsSection = {
  id: "worker",
  title: "Worker",
  fields: [
    {
      key: "maxJobs",
      label: "Jobs a sitting",
      type: "integer",
      min: 1,
      max: 100,
      default: 5,
      about: "The most jobs one worker name takes in a sitting, unless the worker gives its own number with --max-jobs. A sitting ends at every stop, so a session that comes back starts a fresh one.",
    },
    {
      key: "maxMinutes",
      label: "Minutes a sitting",
      type: "integer",
      min: 1,
      max: 1440,
      default: 120,
      about: "How long a sitting may last, unless the worker gives its own number with --max-minutes.",
    },
    {
      key: "idleMinutes",
      label: "Idle (minutes)",
      type: "integer",
      min: 1,
      max: 1440,
      default: 30,
      about: "How long the oldest ready job may wait, with no worker visiting since it became ready, before health says that nobody came.",
    },
    {
      key: "checkWrites",
      label: "Check what a job wrote",
      type: "boolean",
      default: true,
      about: "Whether a report is refused when a file changed in the folders of the job's own files that the job does not name. Read at each lease and at each report.",
    },
  ],
};

/** Whether the write-set check is on (§6.2.8): the setting as it stands. The queue is told it, as it is told its limits. */
export function writesAreChecked(ledger: Ledger): boolean {
  return readSettings(ledger, [WORKER_SETTINGS]).worker.checkWrites !== false;
}

export function createTransportRegistry(): TransportRegistry {
  const definitions = new Map<string, TransportDefinition>();
  return {
    add(definition) {
      // Asked of a string only: the pattern would take the word "undefined" for an id.
      if (typeof definition.id !== "string" || !ID.test(definition.id)) {
        throw new ConfigError(`the transport "${String(definition?.id)}" is not registered: its id must match ^[a-z][a-z0-9-]*$, and name it as a worker is named`);
      }
      // Two transports of one id would both answer to the one setting that says which is in force.
      if (definitions.has(definition.id)) throw new ConfigError(`the transport "${definition.id}" is registered twice: each transport has its own id`);
      definitions.set(definition.id, definition);
    },
    get: (id) => definitions.get(id),
    ids: () => [...definitions.keys()],
  };
}

/** The state of the bridge, which never changes: no child, no exit, no error. */
const NONE: TransportState = { id: "bridge", running: [], lastExit: null, lastError: null };

export function createBridgeTransport(): TransportDefinition {
  return {
    id: "bridge",
    title: "Bridge",
    // Workers come to the queue through the command line (`tick next`, `worker`) or the page, and report the same way: there is nothing to start, to watch or to stop.
    start: () => ({ id: "bridge", state: () => ({ ...NONE, running: [] }), stop: async () => {} }),
  };
}
