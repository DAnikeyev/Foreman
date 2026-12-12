// Which transport serves a role (§6.12). A role names one in `roles.json`, or names none and goes by
// the one in force. The rule stands here, where the field is read: the server that starts the
// transports, the transport that leases by it and the health that says which roles a transport serves
// all ask this one place, and none keeps a copy of the rule.

/** A role as far as its transport goes: the transport it names, or nothing — absent, or null where a reader of only that field found none. */
export type NamesTransport = { readonly transport?: string | null };

/**
 * The transport that serves a role: the one it names, else the one in force. `inForce` is null when
 * it is not known, and then only a role that names a transport is served by one.
 */
export function servingTransport(role: NamesTransport, inForce: string | null): string | null {
  return role.transport ?? inForce;
}

/**
 * The transports that serve the roles: the one in force and every one a role names, each once — the
 * one in force first, then in the order of the roles. Those are the transports a server starts, and
 * no other.
 */
export function transportsInUse(roles: readonly NamesTransport[], inForce: string): string[] {
  return [...new Set([inForce, ...roles.map((role) => role.transport ?? inForce)])];
}

/**
 * The roles whose jobs the transport `id` serves, in the order of the roles: those that name it and,
 * when it is the one in force, those that name none.
 */
export function rolesServed(roles: readonly (NamesTransport & { readonly id: string })[], id: string, inForce: string | null): string[] {
  return roles.filter((role) => servingTransport(role, inForce) === id).map((role) => role.id);
}
