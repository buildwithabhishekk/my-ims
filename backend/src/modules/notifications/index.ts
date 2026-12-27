export {
  enqueueNotification,
  type EnqueueNotificationInput,
  type EnqueueNotificationResult,
} from './enqueue-notification.js';
export { NotificationContractError } from './record-notification.js';
export { deriveIdempotencyKey } from './idempotency-key.js';
export { NOTIFICATION_CATALOG, type NotificationEventType } from './catalog.js';
export { createNotificationProcessor, type DeliveryDeps } from './delivery.processor.js';
export {
  createOutOfBandAdminNotifier,
  createRedisEmailCircuitBreaker,
  readEmailCircuitSnapshot,
  type EmailCircuitAlertSink,
  type EmailCircuitBreaker,
  type EmailCircuitConfig,
  type EmailCircuitGateResult,
  type EmailCircuitSnapshot,
  type EmailCircuitStatus,
  type EmailCircuitTransitionEvent,
} from './circuit-breaker.js';
export {
  EmailProviderError,
  type EmailMessage,
  type EmailProvider,
  type EmailReceipt,
} from './email-provider.js';
export { FakeEmailProvider } from './fake-email-provider.js';
export { createNoopEmailProvider } from './noop-email-provider.js';
export { createResendEmailProvider, type ResendConfig } from './resend-email-provider.js';
export {
  EMAIL_CIRCUIT_BREAKER,
  EMAIL_PROVIDERS,
  type EmailProviderName,
} from './notifications.constants.js';
