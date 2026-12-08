// Terminal input and output for `calmcp setup` and `calmcp doctor`, injectable for tests.

import { createInterface } from 'node:readline/promises';
import type { CheckLine } from './check.js';

export interface Io {
  print(line?: string): void;
  /** Ask a question; undefined when the terminal cannot answer (no TTY, or `--no-input`). */
  ask?(question: string): Promise<string>;
}

/** stdout, and stdin for questions when both are terminals and input is allowed. */
export function terminalIo(input: boolean): Io {
  const io: Io = { print: (line = '') => process.stdout.write(`${line}\n`) };
  if (input && process.stdin.isTTY && process.stdout.isTTY) {
    io.ask = async (question) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return (await rl.question(question)).trim();
      } finally {
        rl.close();
      }
    };
  }
  return io;
}

const MARK = { ok: '✓', warn: '!', fail: '✗' } as const;

export function printLines(io: Io, lines: readonly CheckLine[], indent = '  '): void {
  for (const line of lines) io.print(`${indent}${MARK[line.status]} ${line.text}`);
}
