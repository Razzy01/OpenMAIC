/**
 * Pesepay, the Zimbabwean payment gateway (EcoCash, InnBucks, Omari,
 * Zimswitch, Visa, Mastercard), as documented at https://developers.pesepay.com:
 *
 * - Every call carries the application's integration key in `authorization`.
 * - Request and response bodies are `{ "payload": "<base64>" }`: the JSON,
 *   encrypted with AES-256-CBC under the application's 32-character
 *   encryption key, the IV being the key's first 16 characters (PKCS#7).
 * - `POST /v1/payments/initiate` answers where to send the payer
 *   (`redirectUrl`, Pesepay's own checkout page) and the `referenceNumber`.
 * - `GET /v1/payments/check-payment?referenceNumber=` answers the status.
 *   Only `SUCCESS` means paid; the docs list which statuses are final.
 * - The result callback (to `resultUrl`) is plain JSON with the integration
 *   key in `Authorization`; it is sent once and never retried, so it is only a
 *   hint: the status is always read back from Pesepay before acting on it.
 *
 * Keys come from the environment (`PESEPAY_INTEGRATION_KEY`,
 * `PESEPAY_ENCRYPTION_KEY`); `PESEPAY_MODE=live` uses production, anything
 * else the sandbox. Without both keys, buying is off.
 */
import { createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';

export const PESEPAY_SANDBOX_BASE = 'https://api.test.sandbox.pesepay.com/payments-engine';
export const PESEPAY_LIVE_BASE = 'https://api.pesepay.com/api/payments-engine';

const REQUEST_TIMEOUT_MS = 20_000;

export interface PesepayConfig {
  integrationKey: string;
  encryptionKey: string;
  live: boolean;
  baseUrl: string;
}

/** The configured keys, or undefined when buying is off. */
export function pesepayConfig(env: NodeJS.ProcessEnv = process.env): PesepayConfig | undefined {
  const integrationKey = env.PESEPAY_INTEGRATION_KEY?.trim() ?? '';
  const encryptionKey = env.PESEPAY_ENCRYPTION_KEY?.trim() ?? '';
  if (!integrationKey || encryptionKey.length !== 32) return undefined;
  const live = env.PESEPAY_MODE?.trim().toLowerCase() === 'live';
  return {
    integrationKey,
    encryptionKey,
    live,
    baseUrl: live ? PESEPAY_LIVE_BASE : PESEPAY_SANDBOX_BASE,
  };
}

// ---- Payload encryption ---------------------------------------------------------

function cipherParts(encryptionKey: string): { key: Buffer; iv: Buffer } {
  const key = Buffer.from(encryptionKey, 'utf8');
  if (key.length !== 32) throw new RangeError('The Pesepay encryption key is 32 characters');
  return { key, iv: Buffer.from(encryptionKey.substring(0, 16), 'utf8') };
}

export function encryptPayload(data: unknown, encryptionKey: string): string {
  const { key, iv } = cipherParts(encryptionKey);
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return cipher.update(JSON.stringify(data), 'utf8', 'base64') + cipher.final('base64');
}

export function decryptPayload<T = unknown>(payload: string, encryptionKey: string): T {
  const { key, iv } = cipherParts(encryptionKey);
  const decipher = createDecipheriv('aes-256-cbc', key, iv);
  const text = decipher.update(payload, 'base64', 'utf8') + decipher.final('utf8');
  return JSON.parse(text) as T;
}

// ---- Statuses -----------------------------------------------------------------

/** Statuses still in progress (no callback is sent for these). */
const IN_PROGRESS = new Set(['INITIATED', 'PROCESSING', 'PENDING', 'PARTIALLY_PAID']);

export type PesepayOutcome = 'paid' | 'failed' | 'pending';

/**
 * What a transaction status means for the order. `SUCCESS` alone is paid;
 * the in-progress statuses are pending; every other documented status
 * (FAILED, CANCELLED, TIME_OUT, DECLINED, REVERSED, ...) is final and unpaid.
 * An unknown status stays pending: it is checked again later rather than
 * failing a payment that may yet succeed.
 */
export function pesepayOutcome(status: string | null | undefined): PesepayOutcome {
  const value = (status ?? '').trim().toUpperCase();
  if (value === 'SUCCESS') return 'paid';
  if (!value || IN_PROGRESS.has(value)) return 'pending';
  if (KNOWN_FINAL.has(value)) return 'failed';
  return 'pending';
}

const KNOWN_FINAL = new Set([
  'FAILED',
  'TERMINATED',
  'TIME_OUT',
  'CLOSED',
  'CLOSED_PERIOD_ELAPSED',
  'INSUFFICIENT_FUNDS',
  'CANCELLED',
  'ERROR',
  'DECLINED',
  'AUTHORIZATION_FAILED',
  'SERVICE_UNAVAILABLE',
  'REVERSED',
]);

// ---- Calls --------------------------------------------------------------------

export interface PesepayAmount {
  amount: number;
  currencyCode: string;
}

export interface InitiateInput {
  amount: PesepayAmount;
  reasonForPayment: string;
  merchantReference: string;
  resultUrl: string;
  returnUrl: string;
}

export interface InitiateAnswer {
  referenceNumber: string;
  redirectUrl: string;
  pollUrl: string | null;
}

export interface PaymentStatus {
  referenceNumber: string;
  transactionStatus: string;
  transactionStatusDescription: string | null;
  amountDetails: PesepayAmount | null;
}

export class PesepayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'PesepayError';
  }
}

type Fetch = typeof fetch;

interface ResponseBody {
  payload?: unknown;
  message?: unknown;
}

function parseBody(raw: string): ResponseBody | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' ? (value as ResponseBody) : null;
  } catch {
    return null;
  }
}

async function call<T>(
  config: PesepayConfig,
  method: 'GET' | 'POST',
  path: string,
  body: unknown,
  fetchImpl: Fetch,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}${path}`, {
      method,
      headers: { authorization: config.integrationKey, 'content-type': 'application/json' },
      body:
        body === undefined
          ? undefined
          : JSON.stringify({ payload: encryptPayload(body, config.encryptionKey) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    throw new PesepayError(`Pesepay could not be reached: ${(error as Error).message}`);
  }
  const parsed = parseBody(await response.text().catch(() => ''));
  if (!response.ok) {
    const message =
      typeof parsed?.message === 'string' ? parsed.message : `HTTP ${response.status}`;
    throw new PesepayError(`Pesepay refused the request: ${message}`, response.status);
  }
  if (typeof parsed?.payload !== 'string') {
    throw new PesepayError('Pesepay answered without a payload', response.status);
  }
  try {
    return decryptPayload<T>(parsed.payload, config.encryptionKey);
  } catch {
    throw new PesepayError('Pesepay answered with a payload that could not be read');
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function amountOf(value: unknown): PesepayAmount | null {
  const details = value as { amount?: unknown; currencyCode?: unknown } | null | undefined;
  const amount = Number(details?.amount);
  const currencyCode = text(details?.currencyCode);
  return Number.isFinite(amount) && currencyCode ? { amount, currencyCode } : null;
}

/** Start a payment on Pesepay's checkout page. */
export async function initiatePesepayPayment(
  config: PesepayConfig,
  input: InitiateInput,
  fetchImpl: Fetch = fetch,
): Promise<InitiateAnswer> {
  const answer = await call<Record<string, unknown>>(
    config,
    'POST',
    '/v1/payments/initiate',
    {
      amountDetails: input.amount,
      reasonForPayment: input.reasonForPayment,
      merchantReference: input.merchantReference,
      resultUrl: input.resultUrl,
      returnUrl: input.returnUrl,
    },
    fetchImpl,
  );
  const referenceNumber = text(answer.referenceNumber);
  const redirectUrl = text(answer.redirectUrl);
  if (!referenceNumber || !redirectUrl || !/^https:\/\//i.test(redirectUrl)) {
    throw new PesepayError('Pesepay did not answer a checkout address');
  }
  return { referenceNumber, redirectUrl, pollUrl: text(answer.pollUrl) };
}

/** Read a payment's status back from Pesepay: the only status that is trusted. */
export async function checkPesepayPayment(
  config: PesepayConfig,
  referenceNumber: string,
  fetchImpl: Fetch = fetch,
): Promise<PaymentStatus> {
  const answer = await call<Record<string, unknown>>(
    config,
    'GET',
    `/v1/payments/check-payment?referenceNumber=${encodeURIComponent(referenceNumber)}`,
    undefined,
    fetchImpl,
  );
  return {
    referenceNumber: text(answer.referenceNumber) ?? referenceNumber,
    transactionStatus: text(answer.transactionStatus) ?? '',
    transactionStatusDescription: text(answer.transactionStatusDescription),
    amountDetails: amountOf(answer.amountDetails),
  };
}

/** Whether a callback carries this application's integration key. */
export function isPesepayCallback(authorization: string | null, config: PesepayConfig): boolean {
  if (!authorization) return false;
  const given = Buffer.from(authorization.trim(), 'utf8');
  const expected = Buffer.from(config.integrationKey, 'utf8');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
