// The logger the client writes to. An interface, so the client does not choose a logging library:
// a pino logger fits as it is, and so does a thin wrapper around any other.

/** What the client needs from a logger. Only debug output is written. */
export interface ClientLogger {
  /** Write a debug line: structured details first, then a short message. */
  debug(details: Record<string, unknown>, message: string): void;
  /** Whether debug lines are written at all, so that costly details are not built for nothing. */
  isLevelEnabled(level: 'debug'): boolean;
}

/** A logger that writes nothing. The default when the host passes none. */
export const silentLogger: ClientLogger = {
  debug() {},
  isLevelEnabled() {
    return false;
  },
};
