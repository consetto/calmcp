// SAP Cloud ALM client container.
//
// Holds one HTTP client per Cloud ALM service and exposes the request primitives a host composes:
//   - `listOData`   — GET an OData entity set with system query options.
//   - `getOData`    — GET a single OData entity by key, optionally expanding navigations.
//   - `getRest`     — GET a REST endpoint with a prebuilt query string.
//   - `create`      — POST a new OData entity or REST item (only with create access).
//   - `updateOData` — PATCH fields of an existing OData entity (only with update access).
//   - `postChange`  — POST to an endpoint that changes an existing object (only with update access).
//
// Which entity sets and paths exist is the host's knowledge; these primitives stay small and are
// not repeated per entity set.

import type { AuthProvider } from './auth.js';
import { SERVICE_PATHS, type ServiceName } from './connection.js';
import { ConfigError } from './errors.js';
import { CalmHttpClient, type HttpClientOptions } from './httpClient.js';
import { buildODataQueryString, type ODataCollection, type ODataQueryOptions } from './odata.js';

/** Options of the client container: the HTTP options plus what the clients may do. */
export interface CalmClientsOptions extends HttpClientOptions {
  /**
   * Whether creating objects is allowed. Off by default: a client reads only, unless its host
   * decides otherwise.
   */
  writeEnabled?: boolean;
  /**
   * Whether changing existing objects is allowed. Off by default and separate from
   * `writeEnabled`: changing a record can lose what creating one cannot.
   */
  updateEnabled?: boolean;
}

/**
 * Container of per-service HTTP clients plus generic read (and opt-in create) primitives.
 */
export class CalmClients {
  /** One HTTP client per Cloud ALM service, keyed by service name. */
  private readonly clients: Record<ServiceName, CalmHttpClient>;

  /**
   * Whether creating objects is allowed. A host reads it to decide what it offers, and
   * {@link create} enforces it again, so no code path can create on a read-only client.
   */
  readonly writeEnabled: boolean;

  /**
   * Whether changing existing objects is allowed. Enforced again in {@link updateOData} and
   * {@link postChange}.
   */
  readonly updateEnabled: boolean;

  /**
   * @param auth - The auth provider shared by every service client.
   * @param options - Timeout, logger, rate limiter and what the clients may do.
   */
  constructor(auth: AuthProvider, options: CalmClientsOptions) {
    this.writeEnabled = options.writeEnabled ?? false;
    this.updateEnabled = options.updateEnabled ?? false;
    // Build a client for every known service. `Object.keys` over a const map needs a cast.
    const services = Object.keys(SERVICE_PATHS) as ServiceName[];
    this.clients = {} as Record<ServiceName, CalmHttpClient>;
    for (const service of services) {
      this.clients[service] = new CalmHttpClient(auth, service, options);
    }
  }

  /**
   * GET an OData entity set as a collection.
   *
   * @param service - The owning service.
   * @param entitySet - The entity set name (e.g. "Features").
   * @param options - OData system query options.
   * @returns The OData collection envelope.
   */
  async listOData(
    service: ServiceName,
    entitySet: string,
    options: ODataQueryOptions = {},
  ): Promise<ODataCollection<unknown>> {
    const query = buildODataQueryString(options);
    return this.clients[service].get<ODataCollection<unknown>>(`/${entitySet}`, query);
  }

  /**
   * GET a single OData entity by key.
   *
   * @param service - The owning service.
   * @param entitySet - The entity set name.
   * @param key - The entity key (placed in the path).
   * @param expand - Optional comma-separated navigation properties to expand.
   * @returns The entity as parsed JSON.
   */
  async getOData(
    service: ServiceName,
    entitySet: string,
    key: string,
    expand?: string,
  ): Promise<unknown> {
    const query = expand ? `?$expand=${encodeURIComponent(expand)}` : '';
    return this.clients[service].get(`/${entitySet}/${encodeURIComponent(key)}`, query);
  }

  /**
   * GET a REST endpoint.
   *
   * @param service - The owning service.
   * @param path - Service-relative path beginning with `/` (e.g. `/tasks`).
   * @param query - Prebuilt query string including the leading `?` (or empty).
   * @returns The response as parsed JSON (array or object).
   */
  async getRest(service: ServiceName, path: string, query = ''): Promise<unknown> {
    return this.clients[service].get(path, query);
  }

  /**
   * POST a new OData entity or REST item.
   *
   * It creates; it never touches an existing entity. Changing one is {@link updateOData}, behind its
   * own switch.
   *
   * @param service - The owning service.
   * @param collection - The entity set (e.g. "Documents") or REST path (e.g. "tasks/<id>/comments").
   * @param body - The create payload, already validated by the host.
   * @returns The created entity as parsed JSON.
   * @throws {ConfigError} When create access is switched off.
   */
  async create(service: ServiceName, collection: string, body: unknown): Promise<unknown> {
    if (!this.writeEnabled) {
      throw ConfigError.createDisabled();
    }
    return this.clients[service].post(`/${collection}`, body);
  }

  /**
   * PATCH fields of an existing OData entity.
   *
   * Sends exactly the body it is given: the host reduces it to the fields it means to change,
   * after checking them. There is no PUT: a whole-object replace would reset every field
   * the caller did not mention.
   *
   * @param service - The owning service.
   * @param entitySet - The entity set name (e.g. "Features").
   * @param key - The entity key (uuid).
   * @param body - The fields to change.
   * @returns The response body (the updated entity, or undefined on 204).
   * @throws {ConfigError} When update access is switched off.
   */
  async updateOData(
    service: ServiceName,
    entitySet: string,
    key: string,
    body: unknown,
  ): Promise<unknown> {
    if (!this.updateEnabled) {
      throw ConfigError.updateDisabled();
    }
    return this.clients[service].patch(`/${entitySet}/${encodeURIComponent(key)}`, body);
  }

  /**
   * PATCH fields of an existing REST resource, such as `/tasks/<id>`.
   *
   * Like {@link updateOData}: sends exactly the body it is given, never retried, and behind the
   * update switch.
   *
   * @param service - The owning service.
   * @param path - Service-relative path beginning with `/`, the key already encoded.
   * @param body - The fields to change.
   * @returns The response body.
   * @throws {ConfigError} When update access is switched off.
   */
  async updateRest(service: ServiceName, path: string, body: unknown): Promise<unknown> {
    if (!this.updateEnabled) {
      throw ConfigError.updateDisabled();
    }
    return this.clients[service].patch(path, body);
  }

  /**
   * POST to an endpoint that changes an existing object rather than creating one, such as
   * `/tasks/updateTags`, which replaces a task's tag list. It is an update by effect, so it sits
   * behind the update switch, not the create switch: code that only creates must never reach it.
   *
   * @param service - The owning service.
   * @param path - Service-relative path beginning with `/`.
   * @param body - The payload, already checked by the host.
   * @returns The response body.
   * @throws {ConfigError} When update access is switched off.
   */
  async postChange(service: ServiceName, path: string, body: unknown): Promise<unknown> {
    if (!this.updateEnabled) {
      throw ConfigError.updateDisabled();
    }
    return this.clients[service].post(path, body);
  }
}
