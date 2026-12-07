/**
 * The API runs on a plan that sleeps when idle and takes up to a minute to wake.
 *
 * - Reads (GET/HEAD) are retried when the server cannot be reached.
 * - Writes are sent exactly once and are never retried here, so an order, payment or form can never
 *   be submitted twice by this code.
 */
export const UNAVAILABLE_MESSAGE =
  'We could not reach our server just now. It may be waking up. Please try again in a minute.';

export class ApiUnavailableError extends Error {
  constructor() {
    super(UNAVAILABLE_MESSAGE);
    this.name = 'ApiUnavailableError';
  }
}

const GATEWAY_ERRORS = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [2_000, 5_000, 12_000];
const BROWSER_TIMEOUT_MS = 45_000;
/** Server rendering must give up before the hosting function or the build step does. */
const SERVER_TIMEOUT_MS = 20_000;
const BUILD_TIMEOUT_MS = 8_000;
const SLOW_AFTER_MS = 4_000;

// ───── "still waiting" signal for the on-screen notice (browser only) ─────
let slow = 0;
const listeners = new Set<() => void>();
const setSlow = (delta: number) => {
  slow += delta;
  listeners.forEach((fn) => fn());
};
export const isApiSlow = () => slow > 0;
export const onApiSlowChange = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function resilientFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const browser = typeof window !== 'undefined';
  const read = ['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase());
  const delays = browser && read ? RETRY_DELAYS_MS : [];
  const timeout = browser
    ? BROWSER_TIMEOUT_MS
    : process.env.NEXT_PHASE === 'phase-production-build'
      ? BUILD_TIMEOUT_MS
      : SERVER_TIMEOUT_MS;

  let marked = false;
  const timer = browser
    ? setTimeout(() => {
        marked = true;
        setSlow(1);
      }, SLOW_AFTER_MS)
    : undefined;

  try {
    for (let attempt = 0; ; attempt++) {
      const last = attempt >= delays.length;
      try {
        // Writes carry no time limit: aborting one would leave its outcome unknown.
        const signal = init.signal ?? (read ? AbortSignal.timeout(timeout) : undefined);
        const res = await fetch(url, { ...init, signal });
        if (!GATEWAY_ERRORS.has(res.status)) return res;
        if (last) throw new ApiUnavailableError();
      } catch (err) {
        // A caller cancelling its own request (typing in search) is not an outage.
        if (init.signal?.aborted) throw err;
        if (last) throw new ApiUnavailableError();
      }
      await sleep(delays[attempt]!);
    }
  } finally {
    clearTimeout(timer);
    if (marked) setSlow(-1);
  }
}
