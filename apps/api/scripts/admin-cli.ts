import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

/**
 * Prompts on the terminal. Refuses to run without a TTY: secrets are never read from args, env or pipes.
 *
 * Automated tests only (NODE_ENV=test): answers are read line by line from piped stdin so the command
 * can be exercised against an isolated database. Never available in any other environment.
 */
const scripted = process.env.NODE_ENV === 'test' && !process.stdin.isTTY;
let scriptedLines: string[] | undefined;
function nextScripted(): string {
  scriptedLines ??= readFileSync(0, 'utf8').split(/\r?\n/);
  return scriptedLines.shift() ?? '';
}

export function requireTty(): void {
  if (scripted) return;
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('This command must be run in an interactive terminal (no piped input).');
    process.exit(1);
  }
}

export function ask(question: string): Promise<string> {
  if (scripted) return Promise.resolve(nextScripted().trim());
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(question, (a) => { rl.close(); resolve(a.trim()); }));
}

/** Reads a line without echoing it (shows nothing, not even asterisks, so length is not leaked). */
export function askHidden(question: string): Promise<string> {
  if (scripted) return Promise.resolve(nextScripted());
  return new Promise((resolve) => {
    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          // An empty Enter is ignored: some Windows terminals send CR and LF as two keypresses, and the
          // leftover one must not submit the next prompt. A password is never empty anyway.
          if (value.length === 0) continue;
          stdin.setRawMode(false);
          stdin.pause();
          stdin.removeListener('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (ch === '\u0003') process.exit(130); // Ctrl+C
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) process.stdout.write('\b \b');
          value = value.slice(0, -1);
        } else {
          value += ch;
          process.stdout.write('*');
        }
      }
    };
    stdin.on('data', onData);
  });
}

export function dbHost(url: string | undefined): string {
  try {
    return new URL(url ?? '').host;
  } catch {
    return '(DATABASE_URL not set)';
  }
}
