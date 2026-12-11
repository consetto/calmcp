// The oldest Node.js calmcp runs on, checked by index.ts before anything else is loaded. This file
// imports nothing: on an older Node.js, loading undici (the HTTP client under the MCP SDK and the
// Cloud ALM client) throws a TypeError inside the library, and an MCP host shows only "Server
// disconnected". Claude Desktop, for one, runs an extension with a Node.js of its own.

/** What package.json `engines` and the bundle's `compatibility.runtimes.node` declare. */
export const MIN_NODE_VERSION = '22.19.0';

/**
 * The first working release of each major line: undici 8 requires 22.19, and it needs zlib's zstd
 * decompression, which 23 gained in 23.8. Every line from 24 on has both.
 */
const FIRST_WORKING: Readonly<Record<number, readonly [number, number]>> = {
  22: [19, 0],
  23: [8, 0],
};

/** Why calmcp cannot run on this Node.js version, or undefined when it can. */
export function nodeVersionProblem(version: string): string | undefined {
  const [major = 0, minor = 0, patch = 0] = version
    .replace(/^v/, '')
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const first = FIRST_WORKING[major];
  const works =
    major >= 24 ||
    (first !== undefined && (minor > first[0] || (minor === first[0] && patch >= first[1])));
  if (works) return undefined;
  return (
    `calmcp needs Node.js ${MIN_NODE_VERSION} or later; this is Node.js ${version}. ` +
    'Install a current Node.js from https://nodejs.org. In Claude Desktop, turn off ' +
    '"Use Built-in Node.js for MCP" (Settings, Extensions, Advanced settings) to use it.'
  );
}
