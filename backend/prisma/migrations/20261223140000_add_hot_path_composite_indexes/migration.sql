-- Hot-path composite indexes for incident feed keyset pagination, alert detail hydration,
-- and incident timeline reads under sustained 200 req/s workloads.
CREATE INDEX IF NOT EXISTS "idx_incident_team_severity_id" ON "Incident"("teamId", "severity", "id");
CREATE INDEX IF NOT EXISTS "idx_incident_team_created_id" ON "Incident"("teamId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "idx_alert_incident_created_id" ON "Alert"("incidentId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "idx_auditEvent_incident_created_id" ON "AuditEvent"("incidentId", "createdAt", "id");
