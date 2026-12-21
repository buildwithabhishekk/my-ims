-- Restores the non-unique Alert lookup indexes accidentally dropped in
-- 20261214194455_add_alert_grouped_audit_event while they were commented out in schema.prisma.
CREATE INDEX IF NOT EXISTS "idx_alert_sourceId_sourceEventId"
  ON "Alert" ("alertSourceId", "sourceEventId");
CREATE INDEX IF NOT EXISTS "idx_alert_sourceId_fingerprint"
  ON "Alert" ("alertSourceId", "sourceFingerprint");
