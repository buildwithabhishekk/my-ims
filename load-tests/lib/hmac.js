import crypto from 'k6/crypto';
import http from 'k6/http';
import { BASE_URL } from './config.js';

/**
 * Signs raw webhook body bytes with HMAC-SHA256 matching `backend/src/modules/alerts/signature.ts`:
 *   X-Signature: sha256=<hex(HMAC(secret, "<unixSeconds>.<rawBody>"))>
 */
export function buildSignedWebhookRequest(alertSource, alerts, requestId) {
  const rawBody = JSON.stringify({ alerts });
  const timestamp = Math.floor(Date.now() / 1000);
  const signatureHex = crypto.hmac(
    'sha256',
    alertSource.signingSecret,
    `${timestamp}.${rawBody}`,
    'hex',
  );

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'X-Timestamp': String(timestamp),
    'X-Signature': `sha256=${signatureHex}`,
  };
  if (requestId) headers['X-Request-Id'] = requestId;

  return {
    url: `${BASE_URL}/webhooks/alerts/${alertSource.id}`,
    body: rawBody,
    headers,
  };
}

export function postSignedWebhook(alertSource, alerts, tags = {}, requestId = '') {
  const req = buildSignedWebhookRequest(alertSource, alerts, requestId);
  return http.post(req.url, req.body, {
    headers: req.headers,
    tags,
  });
}
