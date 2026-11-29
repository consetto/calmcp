// Per-tool-call context. It lives in the Cloud ALM client, whose HTTP client reads the abort signal
// from it; calmcp sets it around every tool call.

export { type CallContext, currentSignal, runWithContext } from './client/context.js';
