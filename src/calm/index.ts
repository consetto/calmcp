// calmcp's Cloud ALM clients: the client container of the Cloud ALM client (`client/clients.ts`),
// built from calmcp's configuration and refusing in calmcp's words.
//
// The container holds one HTTP client per Cloud ALM service and exposes the request primitives the
// MCP tool layer composes via the resource registry (see `tools/registry.ts`): `listOData`,
// `getOData`, `getRest`, `create`, `updateOData` and `postChange`.

import type { Logger } from 'pino';
import type { AuthProvider } from '../auth/index.js';
import { CalmClients as ClientContainer } from '../client/clients.js';
import type { Config, ServiceName } from '../config.js';
import { updateDisabled, writeDisabled } from '../errors.js';

/** The name operators know this server by; it appears in hints the client writes for them. */
export const APPLICATION_NAME = 'calmcp';

/**
 * Container of per-service HTTP clients plus generic read (and opt-in create and update)
 * primitives.
 *
 * The switches are enforced twice. The container of the client refuses on its own; the overrides
 * here refuse first, with the message that names the variable an operator has to set.
 */
export class CalmClients extends ClientContainer {
  /**
   * @param auth - The auth provider shared by every service client.
   * @param config - Validated configuration (for timeout and the access switches:
   *   `CALM_WRITE_ENABLED`, `CALM_UPDATE_ENABLED`).
   * @param logger - Application logger.
   */
  constructor(auth: AuthProvider, config: Config, logger: Logger) {
    super(auth, {
      timeoutMs: config.timeoutMs(),
      logger,
      applicationName: APPLICATION_NAME,
      writeEnabled: config.writeEnabled,
      updateEnabled: config.updateEnabled,
    });
  }

  /** @throws {ConfigError} When write access is disabled. */
  override async create(service: ServiceName, collection: string, body: unknown): Promise<unknown> {
    if (!this.writeEnabled) throw writeDisabled();
    return super.create(service, collection, body);
  }

  /** @throws {ConfigError} When update access is disabled. */
  override async updateOData(
    service: ServiceName,
    entitySet: string,
    key: string,
    body: unknown,
  ): Promise<unknown> {
    if (!this.updateEnabled) throw updateDisabled();
    return super.updateOData(service, entitySet, key, body);
  }

  /** @throws {ConfigError} When update access is disabled. */
  override async updateRest(service: ServiceName, path: string, body: unknown): Promise<unknown> {
    if (!this.updateEnabled) throw updateDisabled();
    return super.updateRest(service, path, body);
  }

  /** @throws {ConfigError} When update access is disabled. */
  override async postChange(service: ServiceName, path: string, body: unknown): Promise<unknown> {
    if (!this.updateEnabled) throw updateDisabled();
    return super.postChange(service, path, body);
  }
}
