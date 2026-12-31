/**
 * Which models are down right now, so that calls with a fallback do not each
 * wait out the same failing retries before they switch.
 *
 * Two calls in a row that had to switch take a model out of use. Then one call
 * a minute asks it again (without retries) while the others go straight to the
 * fallback, and its first answer brings it back. Kept per server process, by
 * `provider:model`: an outage is the model's, not one user's. An exhausted
 * quota is not reported here, it is the key's and is refused at once.
 */
const SWITCHES_TO_SKIP = 2;
const RECHECK_MS = 60_000;

interface Outage {
  /** Calls in a row that switched to the fallback. */
  switches: number;
  /** When the next call may ask the model again. */
  recheckAt: number;
}

// On globalThis: the server bundles this module once per route.
const store = globalThis as { __modelOutages?: Map<string, Outage> };
const outages = (store.__modelOutages ??= new Map<string, Outage>());

/** The name a model's outage is kept under; undefined for a bare string id. */
export function outageKey(model: unknown): string | undefined {
  if (typeof model !== 'object' || model === null) return undefined;
  const { provider, modelId } = model as { provider?: unknown; modelId?: unknown };
  return `${String(provider)}:${String(modelId)}`;
}

/** `down`: use the fallback. `recheck`: this call finds out if it is back. */
export function modelState(key: string | undefined): 'up' | 'down' | 'recheck' {
  const outage = key === undefined ? undefined : outages.get(key);
  if (!outage || outage.switches < SWITCHES_TO_SKIP) return 'up';
  if (Date.now() < outage.recheckAt) return 'down';
  outage.recheckAt = Date.now() + RECHECK_MS;
  return 'recheck';
}

/** The model failed and the call switched to its fallback. */
export function reportModelDown(key: string | undefined): void {
  if (key === undefined) return;
  const switches = (outages.get(key)?.switches ?? 0) + 1;
  outages.set(key, { switches, recheckAt: Date.now() + RECHECK_MS });
}

/** The model answered. */
export function reportModelUp(key: string | undefined): void {
  if (key !== undefined) outages.delete(key);
}

/** For tests. */
export function forgetModelOutages(): void {
  outages.clear();
}
