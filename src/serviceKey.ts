// The service key of an SAP Cloud ALM API service instance, as SAP BTP hands it out: the file a
// user downloads, and the copy `calmcp setup` saves.
//
// calmcp builds the token and API host names from tenant and region itself (src/client/connection.ts)
// and never sends the client secret to a URL taken from a file. The key's two URLs are therefore
// only read to learn tenant, region and auth region, and a key whose URLs do not have the expected
// form is refused rather than guessed at. No message quotes the key's content.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ConfigError } from './errors.js';

/** What calmcp takes from a service key. */
export interface ServiceKeyValues {
  tenant: string;
  region: string;
  authRegion: string;
  clientId: string;
  clientSecret: string;
}

/** The variable naming a service key file. */
export const SERVICE_KEY_ENV = 'CALM_SERVICE_KEY';

/** The variable overriding calmcp's configuration directory (tests, unusual setups). */
export const CONFIG_DIR_ENV = 'CALM_CONFIG_DIR';

/** File name of the key `calmcp setup` saves in the configuration directory. */
export const SAVED_KEY_FILE = 'service-key.json';

const REGION = '[a-z]{2}\\d{2}(?:-\\d{3})?';
/** `https://<subdomain>.authentication.<region>.hana.ondemand.com` */
const TOKEN_HOST = new RegExp(
  `^([a-z0-9][a-z0-9-]{0,62})\\.authentication\\.(${REGION})\\.hana\\.ondemand\\.com$`,
  'i',
);
/** `https://<region>.alm.cloud.sap/api`, or with the tenant in front of the region. */
const API_HOST = new RegExp(
  `^(?:([a-z0-9][a-z0-9-]{0,62})\\.)?(${REGION})\\.alm\\.cloud\\.sap$`,
  'i',
);

const NOT_A_KEY =
  'is not a service key of the SAP Cloud ALM API: it needs uaa.url, uaa.clientid, ' +
  'uaa.clientsecret and endpoints.Api';

/**
 * Read tenant, region and credentials from the text of a service key.
 *
 * @param text - The key file's content.
 * @param origin - What messages call the key, e.g. its path.
 * @throws {ConfigError} If the text is not a Cloud ALM API service key of the expected form.
 */
export function parseServiceKey(text: string, origin: string): ServiceKeyValues {
  let json: unknown;
  try {
    json = JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    // The parser's own message can quote the input, which holds the secret.
    throw ConfigError.invalid(`${origin} is not valid JSON`);
  }
  const key = json as { uaa?: Record<string, unknown>; endpoints?: Record<string, unknown> } | null;
  const uaa = key?.uaa;
  const api = key?.endpoints?.Api ?? key?.endpoints?.api;
  if (
    typeof uaa?.url !== 'string' ||
    typeof uaa.clientid !== 'string' ||
    typeof uaa.clientsecret !== 'string' ||
    typeof api !== 'string' ||
    !uaa.clientid.trim() ||
    !uaa.clientsecret.trim()
  ) {
    throw ConfigError.invalid(`${origin} ${NOT_A_KEY}`);
  }

  const token = httpsHost(uaa.url)?.match(TOKEN_HOST);
  if (!token?.[1] || !token[2]) {
    throw ConfigError.invalid(
      `${origin}: uaa.url is not of the form https://<subdomain>.authentication.<region>.hana.ondemand.com`,
    );
  }
  const apiHost = httpsHost(api)?.match(API_HOST);
  if (!apiHost?.[2]) {
    throw ConfigError.invalid(
      `${origin}: endpoints.Api is not of the form https://<region>.alm.cloud.sap/api`,
    );
  }
  const tenant = token[1].toLowerCase();
  if (apiHost[1] && apiHost[1].toLowerCase() !== tenant) {
    throw ConfigError.invalid(`${origin}: endpoints.Api names another tenant than uaa.url`);
  }
  return {
    tenant,
    region: apiHost[2].toLowerCase(),
    authRegion: token[2].toLowerCase(),
    clientId: uaa.clientid.trim(),
    clientSecret: uaa.clientsecret.trim(),
  };
}

/** The host of an https URL, or undefined for anything else. */
function httpsHost(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.hostname : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Read a service key file.
 *
 * @throws {ConfigError} If the file cannot be read or is not a service key.
 */
export function readServiceKey(path: string): ServiceKeyValues {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    throw ConfigError.invalid(`cannot read the service key file ${path}`);
  }
  return parseServiceKey(text, `the service key file ${path}`);
}

/**
 * calmcp's configuration directory: `CALM_CONFIG_DIR`, else `%APPDATA%\calmcp` on Windows, else
 * `$XDG_CONFIG_HOME/calmcp` (default `~/.config/calmcp`).
 */
export function configDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  const override = env[CONFIG_DIR_ENV]?.trim();
  if (override) return override;
  if (platform === 'win32' && env.APPDATA) return join(env.APPDATA, 'calmcp');
  return join(env.XDG_CONFIG_HOME?.trim() || join(home, '.config'), 'calmcp');
}

/** Where `calmcp setup` saves the service key. */
export function savedKeyPath(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  return join(configDir(env, platform, home), SAVED_KEY_FILE);
}
