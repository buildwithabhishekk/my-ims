-- AlterEnum
ALTER TYPE "AuditEventType" ADD VALUE 'ALERT_GROUPED';

-- DropIndex
DROP INDEX "idx_alert_sourceId_fingerprint";

-- DropIndex
DROP INDEX "idx_alert_sourceId_sourceEventId";
