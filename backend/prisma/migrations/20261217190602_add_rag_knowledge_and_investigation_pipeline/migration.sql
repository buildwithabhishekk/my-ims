CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "KnowledgeSourceType" AS ENUM (
    'POSTMORTEM',
    'RUNBOOK',
    'SOP',
    'ARCHITECTURE_DOC'
);

-- CreateEnum
CREATE TYPE "KnowledgeSyncStatus" AS ENUM ('PENDING', 'INDEXED', 'FAILED', 'DELETED');

-- AlterTable
ALTER TABLE "Incident"
ADD COLUMN "searchVector" tsvector;

-- AlterTable
ALTER TABLE "Investigation"
ADD COLUMN "alertCountAtRun" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "cachedTokens" INTEGER,
ADD COLUMN "estimatedCostUsd" DOUBLE PRECISION,
ADD COLUMN "inputTokens" INTEGER,
ADD COLUMN "latencyMs" INTEGER,
ADD COLUMN "outputTokens" INTEGER,
ADD COLUMN "parentInvestigationId" UUID,
ADD COLUMN "signalHash" TEXT,
ADD COLUMN "toolTrace" JSONB;

-- CreateTable
CREATE TABLE
    "KnowledgeDocument" (
        "id" UUID NOT NULL,
        "sourceType" "KnowledgeSourceType" NOT NULL,
        "sourceKey" TEXT NOT NULL,
        "title" TEXT NOT NULL,
        "etag" TEXT,
        "s3VersionId" TEXT,
        "version" INTEGER NOT NULL DEFAULT 1,
        "syncStatus" "KnowledgeSyncStatus" NOT NULL DEFAULT 'PENDING',
        "chunkCount" INTEGER NOT NULL DEFAULT 0,
        "lastError" TEXT,
        "lastSyncedAt" TIMESTAMP(3),
        "serviceId" UUID,
        "postmortemId" UUID,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
    );

-- CreateTable
CREATE TABLE
    "KnowledgeChunk" (
        "id" UUID NOT NULL,
        "documentId" UUID NOT NULL,
        "serviceId" UUID,
        "sourceType" "KnowledgeSourceType" NOT NULL,
        "chunkIndex" INTEGER NOT NULL,
        "sectionTitle" TEXT,
        "content" TEXT NOT NULL,
        "contentHash" TEXT NOT NULL,
        "tokenCount" INTEGER NOT NULL,
        "metadata" JSONB,
        "embedding" vector (768),
        "searchVector" tsvector,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
    );

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDocument_postmortemId_key" ON "KnowledgeDocument" ("postmortemId");

-- CreateIndex
CREATE INDEX "idx_kdoc_service_status" ON "KnowledgeDocument" ("serviceId", "syncStatus");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeDocument_sourceType_sourceKey_key" ON "KnowledgeDocument" ("sourceType", "sourceKey");

-- CreateIndex
CREATE INDEX "idx_kchunk_tenant_scope" ON "KnowledgeChunk" ("serviceId", "sourceType");

-- CreateIndex
CREATE INDEX "idx_kchunk_content_hash" ON "KnowledgeChunk" ("contentHash");

-- CreateIndex
CREATE INDEX "idx_kchunk_search_gin" ON "KnowledgeChunk" USING GIN ("searchVector");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeChunk_documentId_chunkIndex_key" ON "KnowledgeChunk" ("documentId", "chunkIndex");

-- CreateIndex
CREATE INDEX "idx_incident_search_gin" ON "Incident" USING GIN ("searchVector");

-- CreateIndex
CREATE INDEX "idx_investigation_gate_lookup" ON "Investigation" ("incidentId", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "Investigation" ADD CONSTRAINT "Investigation_parentInvestigationId_fkey" FOREIGN KEY ("parentInvestigationId") REFERENCES "Investigation" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "AppService" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeDocument" ADD CONSTRAINT "KnowledgeDocument_postmortemId_fkey" FOREIGN KEY ("postmortemId") REFERENCES "Postmortem" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 01. Partial HNSW index for 768-dim cosine similarity on KnowledgeChunk
CREATE INDEX "idx_chunk_embedding_hnsw" ON "KnowledgeChunk" USING hnsw ("embedding" vector_cosine_ops)
WITH
    (m = 16, ef_construction = 64)
WHERE
    "embedding" IS NOT NULL;

-- 02. Trigger: Auto-maintain KnowledgeChunk.searchVector (Section=A, Content=B)
CREATE OR REPLACE FUNCTION update_knowledge_chunk_search_vector()
RETURNS trigger AS $$
BEGIN
    NEW."searchVector":=
        setweight(to_tsvector('english', coalesce(NEW."sectionTitle", '')), 'A') || setweight(to_tsvector('english', coalesce(NEW."content", '')), 'B');
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_kchunk_search_vector
  BEFORE INSERT OR UPDATE OF "sectionTitle", "content"
  ON "KnowledgeChunk"
  FOR EACH ROW
  EXECUTE FUNCTION update_knowledge_chunk_search_vector();

-- 03. Trigger: Auto-maintain Incident.searchVector (Title=A, Description/Resolution=B)
CREATE OR REPLACE FUNCTION update_incident_search_vector()
RETURNS trigger AS $$
BEGIN
  NEW."searchVector" :=
    setweight(to_tsvector('english', coalesce(NEW."title", '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW."description", '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW."resolutionSummary", '')), 'B');
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_incident_search_vector
  BEFORE INSERT OR UPDATE OF "title", "description", "resolutionSummary"
  ON "Incident"
  FOR EACH ROW
  EXECUTE FUNCTION update_incident_search_vector();

-- 4. Backfill searchVector for existing Incident rows
UPDATE "Incident"
SET "searchVector" =
  setweight(to_tsvector('english', coalesce("title", '')), 'A') ||
  setweight(to_tsvector('english', coalesce("description", '')), 'B') ||
  setweight(to_tsvector('english', coalesce("resolutionSummary", '')), 'B')
WHERE "searchVector" IS NULL;