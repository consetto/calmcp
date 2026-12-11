#!/usr/bin/env node
// calmcp entry point. Checks the Node.js version before anything else is loaded (an older one fails
// inside undici before calmcp could say why), then loads calmcp itself (main.ts). Keep the static
// imports of this file to nodeVersion.ts: tests/unit/nodeVersion.test.ts checks it.

import { nodeVersionProblem } from './nodeVersion.js';

const problem = nodeVersionProblem(process.versions.node);
if (problem !== undefined) {
  process.stderr.write(`calmcp failed to start: ${problem}\n`);
  process.exit(1);
}
await import('./main.js');
