-- -- DropIndex
-- DROP INDEX "idx_alert_sourceId_fingerprint";

-- -- DropIndex
-- DROP INDEX "idx_alert_sourceId_sourceEventId";

CREATE UNIQUE INDEX "idx_one_active_incident_per_service"
ON "Incident" ("teamId", "affectedServiceId")
WHERE "status" IN ('OPEN', 'ACKNOWLEDGED', 'MITIGATING');