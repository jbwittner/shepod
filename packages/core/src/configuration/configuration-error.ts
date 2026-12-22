/** Something wrong in the repository's files. Its message is shown: it names a file, never its content. */
export class ConfigurationError extends Error {
  /** An error with this message, made for the user. */
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}
