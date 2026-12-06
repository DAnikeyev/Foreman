// Not built yet: foundation. The signatures are the contract's (docs/ARCHITECTURE.md, section 7.1);
// the builder of the area writes the bodies.

/** The base of every error a caller can act on. `code` is for a program. */
export class ForemanError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    throw new Error('not built yet: foundation');
  }
}

/** A config file or a stored setting is wrong. The message names the file, the field and what to give. Code "config.invalid". */
export class ConfigError extends ForemanError {
  constructor(message: string) {
    super("config.invalid", message);
    throw new Error('not built yet: foundation');
  }
}

/** A request names something missing or not in a state for it. `status` is the HTTP status. Code "refused". */
export class Refusal extends ForemanError {
  readonly status: 400 | 403 | 404 | 409;

  constructor(status: 400 | 403 | 404 | 409, message: string) {
    super("refused", message);
    this.status = status;
    throw new Error('not built yet: foundation');
  }
}
