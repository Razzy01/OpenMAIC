/**
 * The Pesepay client, against what https://developers.pesepay.com documents:
 * AES-256-CBC payloads (IV = the key's first 16 characters), the integration
 * key in `authorization`, which statuses mean paid, and that the callback is
 * only trusted with the integration key.
 */
import { createCipheriv, createDecipheriv } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import {
  PESEPAY_LIVE_BASE,
  PESEPAY_SANDBOX_BASE,
  PesepayError,
  checkPesepayPayment,
  decryptPayload,
  encryptPayload,
  initiatePesepayPayment,
  isPesepayCallback,
  pesepayConfig,
  pesepayOutcome,
  type PesepayConfig,
} from '@/lib/server/payments/pesepay';

const KEY = '0123456789abcdefFEDCBA9876543210';
const CONFIG: PesepayConfig = {
  integrationKey: 'integration-key-1',
  encryptionKey: KEY,
  live: false,
  baseUrl: PESEPAY_SANDBOX_BASE,
};

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** An environment with only these variables. */
function env(values: Record<string, string>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

describe('pesepayConfig', () => {
  it('needs both keys, the encryption key being 32 characters', () => {
    expect(pesepayConfig(env({}))).toBeUndefined();
    expect(
      pesepayConfig(env({ PESEPAY_INTEGRATION_KEY: 'x', PESEPAY_ENCRYPTION_KEY: 'short' })),
    ).toBeUndefined();
    expect(
      pesepayConfig(env({ PESEPAY_INTEGRATION_KEY: 'x', PESEPAY_ENCRYPTION_KEY: KEY })),
    ).toMatchObject({ live: false, baseUrl: PESEPAY_SANDBOX_BASE });
  });

  it('uses production only when asked to', () => {
    expect(
      pesepayConfig(
        env({ PESEPAY_INTEGRATION_KEY: 'x', PESEPAY_ENCRYPTION_KEY: KEY, PESEPAY_MODE: 'live' }),
      ),
    ).toMatchObject({ live: true, baseUrl: PESEPAY_LIVE_BASE });
  });
});

describe('payload encryption', () => {
  it('is AES-256-CBC with the key as UTF-8 and its first 16 characters as the IV', () => {
    const data = { amountDetails: { amount: 4.99, currencyCode: 'USD' }, reason: 'Studyzi' };
    const payload = encryptPayload(data, KEY);
    const decipher = createDecipheriv(
      'aes-256-cbc',
      Buffer.from(KEY, 'utf8'),
      Buffer.from(KEY.substring(0, 16), 'utf8'),
    );
    const text = decipher.update(payload, 'base64', 'utf8') + decipher.final('utf8');
    expect(JSON.parse(text)).toEqual(data);
  });

  it('reads what Pesepay encrypts the same way', () => {
    const cipher = createCipheriv(
      'aes-256-cbc',
      Buffer.from(KEY, 'utf8'),
      Buffer.from(KEY.substring(0, 16), 'utf8'),
    );
    const payload =
      cipher.update(JSON.stringify({ referenceNumber: 'R-1' }), 'utf8', 'base64') +
      cipher.final('base64');
    expect(decryptPayload(payload, KEY)).toEqual({ referenceNumber: 'R-1' });
  });
});

describe('pesepayOutcome', () => {
  it('counts only SUCCESS as paid', () => {
    expect(pesepayOutcome('SUCCESS')).toBe('paid');
    expect(pesepayOutcome('success')).toBe('paid');
  });

  it('keeps in-progress and unknown statuses pending, to check again', () => {
    for (const status of ['INITIATED', 'PROCESSING', 'PENDING', 'PARTIALLY_PAID', '', 'NEW']) {
      expect(pesepayOutcome(status)).toBe('pending');
    }
    expect(pesepayOutcome(null)).toBe('pending');
  });

  it('treats every documented final status other than SUCCESS as unpaid', () => {
    for (const status of [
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
    ]) {
      expect(pesepayOutcome(status)).toBe('failed');
    }
  });
});

describe('initiatePesepayPayment', () => {
  const input = {
    amount: { amount: 4.99, currencyCode: 'USD' },
    reasonForPayment: 'Studyzi: Student',
    merchantReference: 'pay_abc',
    resultUrl: 'https://studyzi.test/api/payments/pesepay/result',
    returnUrl: 'https://studyzi.test/workspace?view=credits&payment=pay_abc',
  };

  it('sends the encrypted order with the integration key and reads the checkout address', async () => {
    const fetchImpl = vi.fn(async () =>
      reply({
        payload: encryptPayload(
          {
            referenceNumber: 'PSP-1',
            redirectUrl: 'https://pay.pesepay.com/checkout/PSP-1',
            pollUrl: 'https://api.pesepay.com/poll/PSP-1',
          },
          KEY,
        ),
      }),
    );
    const answer = await initiatePesepayPayment(CONFIG, input, fetchImpl as typeof fetch);
    expect(answer).toEqual({
      referenceNumber: 'PSP-1',
      redirectUrl: 'https://pay.pesepay.com/checkout/PSP-1',
      pollUrl: 'https://api.pesepay.com/poll/PSP-1',
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${PESEPAY_SANDBOX_BASE}/v1/payments/initiate`);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ authorization: 'integration-key-1' });
    const sent = JSON.parse(init.body as string) as { payload: string };
    expect(decryptPayload(sent.payload, KEY)).toEqual({
      amountDetails: input.amount,
      reasonForPayment: input.reasonForPayment,
      merchantReference: input.merchantReference,
      resultUrl: input.resultUrl,
      returnUrl: input.returnUrl,
    });
  });

  it('refuses a checkout address that is not https', async () => {
    const fetchImpl = vi.fn(async () =>
      reply({
        payload: encryptPayload({ referenceNumber: 'PSP-1', redirectUrl: 'http://x' }, KEY),
      }),
    );
    await expect(
      initiatePesepayPayment(CONFIG, input, fetchImpl as typeof fetch),
    ).rejects.toBeInstanceOf(PesepayError);
  });

  it('reports a refusal with Pesepay’s message', async () => {
    const fetchImpl = vi.fn(async () => reply({ message: 'Invalid amount' }, 400));
    await expect(initiatePesepayPayment(CONFIG, input, fetchImpl as typeof fetch)).rejects.toThrow(
      /Invalid amount/,
    );
  });
});

describe('checkPesepayPayment', () => {
  it('reads the status by reference number', async () => {
    const fetchImpl = vi.fn(async () =>
      reply({
        payload: encryptPayload(
          {
            referenceNumber: 'PSP-1',
            transactionStatus: 'SUCCESS',
            transactionStatusDescription: 'Paid',
            amountDetails: { amount: 4.99, currencyCode: 'USD' },
          },
          KEY,
        ),
      }),
    );
    const status = await checkPesepayPayment(CONFIG, 'PSP 1', fetchImpl as typeof fetch);
    expect(status).toEqual({
      referenceNumber: 'PSP-1',
      transactionStatus: 'SUCCESS',
      transactionStatusDescription: 'Paid',
      amountDetails: { amount: 4.99, currencyCode: 'USD' },
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${PESEPAY_SANDBOX_BASE}/v1/payments/check-payment?referenceNumber=PSP%201`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });

  it('fails when the answer cannot be read', async () => {
    const fetchImpl = vi.fn(async () => reply({ payload: 'not encrypted' }));
    await expect(
      checkPesepayPayment(CONFIG, 'PSP-1', fetchImpl as typeof fetch),
    ).rejects.toBeInstanceOf(PesepayError);
  });
});

describe('isPesepayCallback', () => {
  it('accepts only the integration key', () => {
    expect(isPesepayCallback('integration-key-1', CONFIG)).toBe(true);
    expect(isPesepayCallback(' integration-key-1 ', CONFIG)).toBe(true);
    expect(isPesepayCallback('integration-key-2', CONFIG)).toBe(false);
    expect(isPesepayCallback('integration', CONFIG)).toBe(false);
    expect(isPesepayCallback(null, CONFIG)).toBe(false);
  });
});
