/** The base of every error a caller can act on. `code` is for a program. */
export class ForemanError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    // In a log line the error then says which one it was, and not only "Error".
    this.name = new.target.name;
  }
}

/** A config file or a stored setting is wrong. The message names the file, the field and what to give. Code "config.invalid". */
export class ConfigError extends ForemanError {
  constructor(message: string) {
    super("config.invalid", message);
  }
}

/** A request names something missing or not in a state for it. `status` is the HTTP status. Code "refused". */
export class Refusal extends ForemanError {
  readonly status: 400 | 403 | 404 | 409;

  constructor(status: 400 | 403 | 404 | 409, message: string) {
    super("refused", message);
    this.status = status;
  }
}
