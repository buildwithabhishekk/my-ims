import { EmailProviderError } from './email-provider.js';
import { createNoopEmailProvider } from './noop-email-provider.js';
import { createResendEmailProvider } from './resend-email-provider.js';

const config = {
  apiKey: 're_secret_live_key_value',
  fromEmail: 'ims@example.com',
  requestTimeoutMs: 1000,
};

const message = {
  idempotencyKey: 'ASSIGNED:incident-1:audit-1',
  to: ['a@example.com', 'b@example.com'],
  subject: 'Subject',
  text: 'Body',
};

const respond = (
  status: number,
  body: unknown = { name: 'validation_error', message: 'a@example.com is bad' },
  headers: Record<string, string> = {},
) =>
  jest.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
  );

async function failure(fetchImpl: ReturnType<typeof respond>): Promise<EmailProviderError> {
  try {
    await createResendEmailProvider(config, fetchImpl).send(message);
  } catch (error) {
    return error as EmailProviderError;
  }
  throw new Error('expected a failure');
}

describe('Resend email provider', () => {
  it('sends one message with Idempotency-Key and returns a sanitized receipt', async () => {
    const fetchImpl = respond(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' });
    const receipt = await createResendEmailProvider(config, fetchImpl).send(message);

    expect(receipt).toEqual({
      provider: 'resend',
      statusCode: 200,
      messageId: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${config.apiKey}`);
    expect(headers['Idempotency-Key']).toBe(message.idempotencyKey);
    expect(JSON.parse(init.body as string)).toEqual({
      from: 'ims@example.com',
      to: ['a@example.com', 'b@example.com'],
      subject: 'Subject',
      text: 'Body',
    });
  });

  it('deterministically hashes Idempotency-Key values exceeding 256 characters', async () => {
    const fetchImpl = respond(200, { id: 'msg-long-key' });
    const longKey = 'k'.repeat(300);

    await createResendEmailProvider(config, fetchImpl).send({
      ...message,
      idempotencyKey: longKey,
    });

    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const sentKey = (init.headers as Record<string, string>)['Idempotency-Key'];
    expect(sentKey).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(sentKey.length).toBeLessThanOrEqual(256);
  });

  it('chunks recipient lists exceeding 50 into sequential batches with distinct idempotency keys', async () => {
    const recipients = Array.from({ length: 55 }, (_, i) => `user${i}@example.com`);
    const fetchImpl = jest
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'msg-b0' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 'msg-b1' }), { status: 200 }));

    const receipt = await createResendEmailProvider(config, fetchImpl).send({
      ...message,
      to: recipients,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(receipt).toEqual({
      provider: 'resend',
      statusCode: 200,
      batchCount: 2,
      messageIds: ['msg-b0', 'msg-b1'],
    });

    const firstInit = fetchImpl.mock.calls[0][1] as RequestInit;
    const secondInit = fetchImpl.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(firstInit.body as string).to).toHaveLength(50);
    expect(JSON.parse(secondInit.body as string).to).toHaveLength(5);
    expect((firstInit.headers as Record<string, string>)['Idempotency-Key']).toBe(
      `${message.idempotencyKey}:batch:0`,
    );
    expect((secondInit.headers as Record<string, string>)['Idempotency-Key']).toBe(
      `${message.idempotencyKey}:batch:1`,
    );
  });

  it.each([
    [429, true, 'RATE_LIMITED'],
    [500, true, 'SERVICE_UNAVAILABLE'],
    [503, true, 'SERVICE_UNAVAILABLE'],
    [408, true, 'SERVICE_UNAVAILABLE'],
    [401, false, 'CONFIGURATION'],
    [403, false, 'CONFIGURATION'],
    [400, false, 'REJECTED'],
    [422, false, 'REJECTED'],
  ])('classifies HTTP %i (retryable: %s) as %s', async (status, retryable, kind) => {
    const error = await failure(respond(status));
    expect(error).toBeInstanceOf(EmailProviderError);
    expect(error.retryable).toBe(retryable);
    expect(error.kind).toBe(kind);
    expect(error.receipt).toEqual({ provider: 'resend', statusCode: status });
  });

  it('classifies HTTP 409 concurrent_idempotent_requests as retryable and invalid_idempotent_request as non-retryable', async () => {
    const concurrentErr = await failure(
      respond(409, { name: 'concurrent_idempotent_requests', message: 'in progress' }),
    );
    expect(concurrentErr).toMatchObject({
      retryable: true,
      kind: 'SERVICE_UNAVAILABLE',
      receipt: { provider: 'resend', statusCode: 409 },
    });

    const conflictErr = await failure(
      respond(409, { name: 'invalid_idempotent_request', message: 'payload mismatch' }),
    );
    expect(conflictErr).toMatchObject({
      retryable: false,
      kind: 'REJECTED',
      receipt: { provider: 'resend', statusCode: 409 },
    });
  });

  it('honors Retry-After on 429 (bounded)', async () => {
    expect((await failure(respond(429, {}, { 'retry-after': '7' }))).retryAfterMs).toBe(7000);
    expect((await failure(respond(429, {}, { 'retry-after': '999999' }))).retryAfterMs).toBe(
      600_000,
    );
    expect((await failure(respond(429))).retryAfterMs).toBeUndefined();
  });

  it('treats a network error or timeout as retryable', async () => {
    const error = await failure(jest.fn(async () => Promise.reject(new TypeError('fetch failed'))));
    expect(error).toMatchObject({
      retryable: true,
      kind: 'NETWORK',
      receipt: { provider: 'resend', error: 'NETWORK' },
    });
  });

  it('never leaks the API key, addresses, or provider error bodies into errors or receipts', async () => {
    for (const status of [400, 401, 403, 409, 422, 429, 500]) {
      const error = await failure(
        respond(status, {
          name: 'validation_error',
          message: `Key ${config.apiKey} failed for a@example.com`,
        }),
      );
      const text = JSON.stringify({ m: error.message, r: error.receipt });
      expect(text).not.toContain(config.apiKey);
      expect(text).not.toContain('example.com');
      expect(text).not.toContain('failed for');
    }
  });
});

describe('Noop email provider', () => {
  it('accepts messages without network calls or storing addresses', async () => {
    const receipt = await createNoopEmailProvider().send(message);
    expect(receipt).toEqual({ provider: 'noop', accepted: 2 });
    expect(JSON.stringify(receipt)).not.toContain('example.com');
  });
});
