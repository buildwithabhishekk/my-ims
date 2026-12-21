import type { EmailMessage, EmailProvider, EmailReceipt } from './email-provider.js';

/**
 * Non-network email provider selected via `EMAIL_PROVIDER=noop`.
 * Lets load tests (e.g. k6 at 200 req/s) and offline local development exercise the full
 * PostgreSQL + Outbox + BullMQ + Notification worker pipeline without calling external APIs.
 * Never persists recipient addresses or message bodies in the returned receipt.
 */
export function createNoopEmailProvider(): EmailProvider {
  return {
    async send(message: EmailMessage): Promise<EmailReceipt> {
      return { provider: 'noop', accepted: message.to.length };
    },
  };
}
