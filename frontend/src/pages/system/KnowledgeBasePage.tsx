import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  BookOpen,
  Download,
  FileText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useServices } from "../../features/services.api";
import {
  downloadKnowledgeDocumentFile,
  EDITABLE_DOC_EXTS,
  KNOWLEDGE_SLUG_PATTERN,
  MAX_KNOWLEDGE_DOC_BYTES,
  MIN_KNOWLEDGE_CONTENT_CHARS,
  parseDocumentKeyRef,
  parseUploadFilename,
  SUPPORTED_UPLOAD_EXTS,
  uploadFileToPresignedPost,
  useDeleteKnowledgeDocument,
  useKnowledgeDocumentContent,
  useKnowledgeDocuments,
  usePresignKnowledgeUpload,
  useReconcileKnowledgeDocuments,
  useSaveTextKnowledgeDocument,
  useSyncKnowledgeDocument,
  type EditableDocExt,
  type KnowledgeDocumentDto,
  type KnowledgeScope,
  type KnowledgeSourceType,
  type KnowledgeStorageSourceType,
  type KnowledgeSyncStatus,
  type SupportedDocExt,
} from "../../features/knowledge.api";
import {
  EmptyState,
  ErrorBanner,
  ModalShell,
} from "../../components/ui/Primitives";

const SOURCE_TYPE_OPTIONS: readonly KnowledgeSourceType[] = [
  "RUNBOOK",
  "SOP",
  "ARCHITECTURE_DOC",
  "POSTMORTEM",
];

const SYNC_STATUS_OPTIONS: readonly KnowledgeSyncStatus[] = [
  "INDEXED",
  "PENDING",
  "FAILED",
  "DELETED",
];

const STORAGE_TYPE_CLASSES: Record<KnowledgeSourceType, string> = {
  RUNBOOK:
    "border-sky-300 bg-sky-100 text-sky-800 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300",
  SOP: "border-emerald-300 bg-emerald-100 text-emerald-800 dark:border-emerald-500/40 dark:bg-emerald-500/15 dark:text-emerald-300",
  ARCHITECTURE_DOC:
    "border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-300",
  POSTMORTEM:
    "border-gray-300 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300",
};

const SYNC_STATUS_CLASSES: Record<string, string> = {
  INDEXED:
    "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  PENDING:
    "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300",
  FAILED: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-300",
  DELETED: "bg-gray-200 text-gray-700 dark:bg-gray-800 dark:text-gray-400",
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function UploadDocumentModal({
  services,
  onClose,
  onSuccess,
}: {
  services: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const presignMutation = usePresignKnowledgeUpload();
  const syncMutation = useSyncKnowledgeDocument();
  const saveTextMutation = useSaveTextKnowledgeDocument();

  const [scope, setScope] = useState<KnowledgeScope>("SERVICE");
  const [serviceId, setServiceId] = useState<string>(services[0]?.id ?? "");
  const [sourceType, setSourceType] =
    useState<KnowledgeStorageSourceType>("RUNBOOK");
  const [slug, setSlug] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [ext, setExt] = useState<SupportedDocExt | null>(null);
  const [uploading, setUploading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const availableTypes: readonly KnowledgeStorageSourceType[] =
    scope === "SHARED"
      ? ["SOP", "ARCHITECTURE_DOC"]
      : ["RUNBOOK", "SOP", "ARCHITECTURE_DOC"];

  const handleScopeChange = (next: KnowledgeScope) => {
    setScope(next);
    if (next === "SHARED" && sourceType === "RUNBOOK") {
      setSourceType("SOP");
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setLocalError(null);
    const chosen = e.target.files?.[0] ?? null;
    if (!chosen) {
      setFile(null);
      setExt(null);
      return;
    }
    if (chosen.size === 0) {
      setLocalError("Selected file is empty.");
      setFile(null);
      setExt(null);
      return;
    }
    if (chosen.size > MAX_KNOWLEDGE_DOC_BYTES) {
      setLocalError(
        `File exceeds the 10 MB limit (${formatFileSize(chosen.size)}).`,
      );
      setFile(null);
      setExt(null);
      return;
    }
    const parsed = parseUploadFilename(chosen.name);
    if (!parsed.ext) {
      setLocalError(
        `Unsupported file extension. Allowed: ${SUPPORTED_UPLOAD_EXTS.join(", ")}`,
      );
      setFile(null);
      setExt(null);
      return;
    }
    setFile(chosen);
    setExt(parsed.ext);
    setSlug(parsed.slug);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!file || !ext) {
      setLocalError("Choose a valid .md, .txt, .pdf, or .docx file.");
      return;
    }
    if (scope === "SERVICE" && !serviceId) {
      setLocalError("Select a service for service-scoped documents.");
      return;
    }
    const trimmedSlug = slug.trim();
    if (!KNOWLEDGE_SLUG_PATTERN.test(trimmedSlug) || trimmedSlug.length > 120) {
      setLocalError(
        'Slug must start with a letter or digit and use only letters, digits, ".", "_", or "-".',
      );
      return;
    }

    setUploading(true);
    try {
      const presigned = await presignMutation.mutateAsync({
        scope,
        ...(scope === "SERVICE" ? { serviceId } : {}),
        sourceType,
        slug: trimmedSlug,
        ext,
      });

      if (presigned.mode === "s3_presigned_post") {
        await uploadFileToPresignedPost(presigned, file);
        await syncMutation.mutateAsync(presigned.key);
        onSuccess(
          `Uploaded ${presigned.key} directly to S3 and queued RAG indexing.`,
        );
        return;
      }

      if (ext === ".md" || ext === ".txt") {
        const text = await file.text();
        if (text.trim().length < MIN_KNOWLEDGE_CONTENT_CHARS) {
          setLocalError(
            `Document must contain at least ${MIN_KNOWLEDGE_CONTENT_CHARS} characters for RAG indexing.`,
          );
          return;
        }
        await saveTextMutation.mutateAsync({
          scope,
          ...(scope === "SERVICE" ? { serviceId } : {}),
          sourceType,
          slug: trimmedSlug,
          ext,
          content: text,
        });
        onSuccess(
          `Saved ${presigned.key} via local storage mode and queued RAG indexing.`,
        );
        return;
      }

      setLocalError(
        "Direct binary uploads (.pdf/.docx) require S3 mode (KNOWLEDGE_STORAGE_DRIVER=s3) on the backend.",
      );
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Failed to upload document.",
      );
    } finally {
      setUploading(false);
    }
  };

  const isBusy =
    uploading ||
    presignMutation.isPending ||
    syncMutation.isPending ||
    saveTextMutation.isPending;

  return (
    <ModalShell
      title="Upload Knowledge Document"
      subtitle="Uploads go directly to S3 via short-lived Presigned POST policies (max 10 MB)."
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {localError && (
          <div
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200"
          >
            {localError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label
            htmlFor="kb-upload-scope"
            className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
          >
            <span>Scope</span>
            <select
              id="kb-upload-scope"
              name="scope"
              value={scope}
              onChange={(e) =>
                handleScopeChange(e.target.value as KnowledgeScope)
              }
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
            >
              <option value="SERVICE">Service-scoped</option>
              <option value="SHARED">Shared (org-wide)</option>
            </select>
          </label>

          <label
            htmlFor="kb-upload-source-type"
            className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
          >
            <span>Document Type</span>
            <select
              id="kb-upload-source-type"
              name="sourceType"
              value={sourceType}
              onChange={(e) =>
                setSourceType(e.target.value as KnowledgeStorageSourceType)
              }
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
            >
              {availableTypes.map((t) => (
                <option key={t} value={t}>
                  {t.replaceAll("_", " ")}
                </option>
              ))}
            </select>
          </label>
        </div>

        {scope === "SERVICE" && (
          <label
            htmlFor="kb-upload-service"
            className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
          >
            <span>Service</span>
            <select
              id="kb-upload-service"
              name="serviceId"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs dark:border-gray-700 dark:bg-gray-950"
            >
              <option value="">Select a service…</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label
          htmlFor="kb-upload-file"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>File (.md, .txt, .pdf, .docx — up to 10 MB)</span>
          <input
            id="kb-upload-file"
            name="file"
            type="file"
            accept=".md,.txt,.pdf,.docx"
            onChange={handleFileChange}
            className="block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs file:mr-3 file:rounded-md file:border-0 file:bg-emerald-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-emerald-700 hover:file:bg-emerald-100 dark:border-gray-700 dark:bg-gray-950 dark:file:bg-emerald-500/20 dark:file:text-emerald-300"
          />
          {file && ext && (
            <span className="block text-[11px] text-gray-500 dark:text-gray-400">
              Selected: <code className="font-mono">{file.name}</code> (
              {formatFileSize(file.size)})
            </span>
          )}
        </label>

        <label
          htmlFor="kb-upload-slug"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>Document Slug (filename without extension)</span>
          <input
            id="kb-upload-slug"
            name="slug"
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="e.g. db-connection-pool"
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs dark:border-gray-700 dark:bg-gray-950"
          />
        </label>

        <div className="flex justify-end gap-2 border-t border-gray-200 pt-3 dark:border-gray-800">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isBusy || !file}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
          >
            <Upload className="h-3.5 w-3.5" />
            {isBusy ? "Uploading…" : "Upload & Index"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function TextEditorForm({
  services,
  initialScope,
  initialServiceId,
  initialSourceType,
  initialSlug,
  initialExt,
  initialContent,
  isEditing,
  onClose,
  onSuccess,
}: {
  services: Array<{ id: string; name: string }>;
  initialScope: KnowledgeScope;
  initialServiceId: string;
  initialSourceType: KnowledgeStorageSourceType;
  initialSlug: string;
  initialExt: EditableDocExt;
  initialContent: string;
  isEditing: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const saveMutation = useSaveTextKnowledgeDocument();
  const [scope, setScope] = useState<KnowledgeScope>(initialScope);
  const [serviceId, setServiceId] = useState(initialServiceId);
  const [sourceType, setSourceType] =
    useState<KnowledgeStorageSourceType>(initialSourceType);
  const [slug, setSlug] = useState(initialSlug);
  const [ext, setExt] = useState<EditableDocExt>(initialExt);
  const [content, setContent] = useState(initialContent);
  const [localError, setLocalError] = useState<string | null>(null);

  const availableTypes: readonly KnowledgeStorageSourceType[] =
    scope === "SHARED"
      ? ["SOP", "ARCHITECTURE_DOC"]
      : ["RUNBOOK", "SOP", "ARCHITECTURE_DOC"];

  const trimmedLen = content.trim().length;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (scope === "SERVICE" && !serviceId) {
      setLocalError("Select a service for service-scoped documents.");
      return;
    }
    const trimmedSlug = slug.trim();
    if (!KNOWLEDGE_SLUG_PATTERN.test(trimmedSlug) || trimmedSlug.length > 120) {
      setLocalError(
        'Slug must start with a letter or digit and use only letters, digits, ".", "_", or "-".',
      );
      return;
    }
    if (trimmedLen < MIN_KNOWLEDGE_CONTENT_CHARS) {
      setLocalError(
        `Content must be at least ${MIN_KNOWLEDGE_CONTENT_CHARS} characters for reliable RAG indexing.`,
      );
      return;
    }

    try {
      const result = await saveMutation.mutateAsync({
        scope,
        ...(scope === "SERVICE" ? { serviceId } : {}),
        sourceType,
        slug: trimmedSlug,
        ext,
        content,
      });
      onSuccess(
        `${isEditing ? "Updated" : "Created"} ${result.key} and queued RAG indexing.`,
      );
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : "Failed to save document.",
      );
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {localError && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200"
        >
          {localError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label
          htmlFor="kb-editor-scope"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>Scope</span>
          <select
            id="kb-editor-scope"
            name="scope"
            disabled={isEditing}
            value={scope}
            onChange={(e) => {
              const next = e.target.value as KnowledgeScope;
              setScope(next);
              if (next === "SHARED" && sourceType === "RUNBOOK") {
                setSourceType("SOP");
              }
            }}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950"
          >
            <option value="SERVICE">Service-scoped</option>
            <option value="SHARED">Shared (org-wide)</option>
          </select>
        </label>

        <label
          htmlFor="kb-editor-source-type"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>Type</span>
          <select
            id="kb-editor-source-type"
            name="sourceType"
            disabled={isEditing}
            value={sourceType}
            onChange={(e) =>
              setSourceType(e.target.value as KnowledgeStorageSourceType)
            }
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950"
          >
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>

        <label
          htmlFor="kb-editor-ext"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>Format</span>
          <select
            id="kb-editor-ext"
            name="ext"
            disabled={isEditing}
            value={ext}
            onChange={(e) => setExt(e.target.value as EditableDocExt)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950"
          >
            {EDITABLE_DOC_EXTS.map((opt) => (
              <option key={opt} value={opt}>
                {opt}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {scope === "SERVICE" && (
          <label
            htmlFor="kb-editor-service"
            className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
          >
            <span>Service</span>
            <select
              id="kb-editor-service"
              name="serviceId"
              disabled={isEditing}
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950"
            >
              <option value="">Select a service…</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label
          htmlFor="kb-editor-slug"
          className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
        >
          <span>Slug</span>
          <input
            id="kb-editor-slug"
            name="slug"
            disabled={isEditing}
            type="text"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="e.g. redis-failover"
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs disabled:opacity-60 dark:border-gray-700 dark:bg-gray-950"
          />
        </label>
      </div>

      <label
        htmlFor="kb-editor-content"
        className="block space-y-1 text-xs font-medium text-gray-700 dark:text-gray-300"
      >
        <div className="flex items-center justify-between">
          <span>Content ({ext === ".md" ? "Markdown" : "Plain Text"})</span>
          <span
            className={`font-mono text-[11px] ${
              trimmedLen >= MIN_KNOWLEDGE_CONTENT_CHARS
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-amber-600 dark:text-amber-400"
            }`}
          >
            {trimmedLen} / {MIN_KNOWLEDGE_CONTENT_CHARS}+ chars
          </span>
        </div>
        <textarea
          id="kb-editor-content"
          name="content"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={14}
          placeholder={`# Runbook Title

## Symptoms
Describe alert conditions...

## Mitigation Steps
1. Check...
`}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-xs leading-relaxed dark:border-gray-700 dark:bg-gray-950"
        />
      </label>

      <div className="flex justify-end gap-2 border-t border-gray-200 pt-3 dark:border-gray-800">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={saveMutation.isPending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950"
        >
          <FileText className="h-3.5 w-3.5" />
          {saveMutation.isPending
            ? "Saving…"
            : isEditing
              ? "Save New Version & Index"
              : "Create & Index"}
        </button>
      </div>
    </form>
  );
}

function EditDocumentModal({
  doc,
  services,
  onClose,
  onSuccess,
}: {
  doc: KnowledgeDocumentDto;
  services: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const contentQuery = useKnowledgeDocumentContent(doc.id, true);
  const parsed = parseDocumentKeyRef(doc.sourceKey);

  return (
    <ModalShell
      title={`Edit: ${doc.title}`}
      subtitle={doc.sourceKey}
      onClose={onClose}
      maxWidth="max-w-3xl"
    >
      {!parsed || (parsed.ext !== ".md" && parsed.ext !== ".txt") ? (
        <p className="text-xs text-red-600 dark:text-red-400">
          This document format cannot be edited inline. Upload a replacement
          file instead.
        </p>
      ) : contentQuery.isPending ? (
        <p className="py-8 text-center text-xs text-gray-500 dark:text-gray-400">
          Loading document content…
        </p>
      ) : contentQuery.isError ? (
        <ErrorBanner
          error={contentQuery.error}
          title="Failed to load document content"
          onRetry={() => contentQuery.refetch()}
        />
      ) : (
        <TextEditorForm
          key={doc.id}
          services={services}
          initialScope={parsed.scope}
          initialServiceId={parsed.serviceId ?? ""}
          initialSourceType={parsed.sourceType}
          initialSlug={parsed.slug}
          initialExt={parsed.ext}
          initialContent={contentQuery.data.content ?? ""}
          isEditing
          onClose={onClose}
          onSuccess={onSuccess}
        />
      )}
    </ModalShell>
  );
}

const KnowledgeBasePage = () => {
  const [serviceFilter, setServiceFilter] = useState("");
  const [sourceTypeFilter, setSourceTypeFilter] = useState<
    KnowledgeSourceType | "ALL"
  >("ALL");
  const [syncStatusFilter, setSyncStatusFilter] = useState<
    KnowledgeSyncStatus | "ALL"
  >("ALL");
  const [includePostmortems, setIncludePostmortems] = useState(false);

  const [openModal, setOpenModal] = useState<"upload" | "create" | null>(null);
  const [editingDoc, setEditingDoc] = useState<KnowledgeDocumentDto | null>(
    null,
  );
  const [deletingDoc, setDeletingDoc] = useState<KnowledgeDocumentDto | null>(
    null,
  );
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const servicesQuery = useServices({ limit: 50 });
  const services = (servicesQuery.data?.data ?? []).map((s) => ({
    id: s.id,
    name: s.name,
  }));

  const docsQuery = useKnowledgeDocuments({
    ...(serviceFilter ? { serviceId: serviceFilter } : {}),
    ...(sourceTypeFilter !== "ALL" ? { sourceType: sourceTypeFilter } : {}),
    ...(syncStatusFilter !== "ALL" ? { syncStatus: syncStatusFilter } : {}),
    includePostmortems,
    limit: 50,
  });

  const syncMutation = useSyncKnowledgeDocument();
  const deleteMutation = useDeleteKnowledgeDocument();
  const reconcileMutation = useReconcileKnowledgeDocuments();

  const docs = docsQuery.data ?? [];

  const handleFeedback = (msg: string) => {
    setActionError(null);
    setFeedback(msg);
    setOpenModal(null);
    setEditingDoc(null);
    setDeletingDoc(null);
  };

  const handleReconcile = async () => {
    setActionError(null);
    try {
      const res = await reconcileMutation.mutateAsync();
      setFeedback(
        `Queued S3 reconciliation: ${res.queuedUpserts} upsert(s), ${res.queuedDeletes} delete(s).`,
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to queue reconciliation.",
      );
    }
  };

  const handleDownload = async (doc: KnowledgeDocumentDto) => {
    setActionError(null);
    try {
      const filename =
        doc.sourceKey.split("/").pop() ?? `${doc.title}${doc.ext ?? ""}`;
      await downloadKnowledgeDocumentFile(doc.id, filename);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to download document.",
      );
    }
  };

  const handleResync = async (doc: KnowledgeDocumentDto) => {
    setActionError(null);
    try {
      await syncMutation.mutateAsync(doc.sourceKey);
      setFeedback(`Queued re-indexing for ${doc.sourceKey}.`);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to re-sync document.",
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingDoc) return;
    setActionError(null);
    try {
      await deleteMutation.mutateAsync(deletingDoc.id);
      handleFeedback(
        `Deleted ${deletingDoc.sourceKey} from storage and queued vector cleanup.`,
      );
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Failed to delete document.",
      );
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-50">
              Knowledge Base &amp; Runbooks
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Manage S3-backed runbooks, SOPs, and architecture docs indexed into{" "}
            <code className="font-mono">pgvector</code> + FTS for Hybrid RAG
            investigations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={reconcileMutation.isPending}
            onClick={handleReconcile}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {reconcileMutation.isPending ? "Reconciling…" : "Reconcile S3"}
          </button>
          <button
            type="button"
            onClick={() => setOpenModal("upload")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-300"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload File
          </button>
          <button
            type="button"
            onClick={() => setOpenModal("create")}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-gray-950"
          >
            <Plus className="h-3.5 w-3.5" />
            New Runbook
          </button>
          <button
            type="button"
            onClick={() => docsQuery.refetch()}
            aria-label="Refresh knowledge documents"
            className="inline-flex items-center rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3.5 text-xs dark:border-gray-800 dark:bg-gray-900">
        <select
          id="kb-filter-service"
          name="serviceFilter"
          aria-label="Filter by service"
          value={serviceFilter}
          onChange={(e) => setServiceFilter(e.target.value)}
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="">All Services &amp; Shared</option>
          {services.map((svc) => (
            <option key={svc.id} value={svc.id}>
              {svc.name}
            </option>
          ))}
        </select>

        <select
          id="kb-filter-source-type"
          name="sourceTypeFilter"
          aria-label="Filter by source type"
          value={sourceTypeFilter}
          onChange={(e) =>
            setSourceTypeFilter(e.target.value as KnowledgeSourceType | "ALL")
          }
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="ALL">All Types</option>
          {SOURCE_TYPE_OPTIONS.map((t) => (
            <option key={t} value={t}>
              {t.replaceAll("_", " ")}
            </option>
          ))}
        </select>

        <select
          id="kb-filter-sync-status"
          name="syncStatusFilter"
          aria-label="Filter by sync status"
          value={syncStatusFilter}
          onChange={(e) =>
            setSyncStatusFilter(e.target.value as KnowledgeSyncStatus | "ALL")
          }
          className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-950"
        >
          <option value="ALL">All Statuses</option>
          {SYNC_STATUS_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <label
          htmlFor="kb-filter-postmortems"
          className="ml-auto inline-flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300"
        >
          <input
            id="kb-filter-postmortems"
            name="includePostmortems"
            type="checkbox"
            checked={includePostmortems}
            onChange={(e) => setIncludePostmortems(e.target.checked)}
            className="h-3.5 w-3.5 rounded border-gray-300"
          />
          Include reviewed postmortems
        </label>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 dark:border-emerald-500/35 dark:bg-emerald-950/30 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-800 dark:border-red-500/35 dark:bg-red-950/40 dark:text-red-200"
        >
          {actionError}
        </div>
      )}

      {docsQuery.isError && (
        <ErrorBanner
          error={docsQuery.error}
          title="Failed to load knowledge documents"
          onRetry={() => docsQuery.refetch()}
        />
      )}

      {docsQuery.isPending ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-14 animate-pulse rounded-xl border border-gray-200 bg-gray-100 dark:border-gray-800 dark:bg-gray-900"
            />
          ))}
        </div>
      ) : !docsQuery.isError && docs.length === 0 ? (
        <EmptyState
          title="No knowledge documents found"
          description="Upload a runbook/SOP (.md, .txt, .pdf, .docx) or author a Markdown runbook inline to ground AI investigations."
          action={
            <button
              type="button"
              onClick={() => setOpenModal("create")}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <Plus className="h-3.5 w-3.5" />
              New Runbook
            </button>
          }
        />
      ) : (
        !docsQuery.isError && (
          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white shadow-xs dark:border-gray-800 dark:bg-gray-900">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500 dark:border-gray-800">
                  <th className="px-4 py-3 font-semibold">Document</th>
                  <th className="px-3 py-3 font-semibold">Scope</th>
                  <th className="px-3 py-3 font-semibold">Type</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-3 py-3 font-semibold">Index</th>
                  <th className="px-3 py-3 font-semibold">Last Synced</th>
                  <th className="px-4 py-3 text-right font-semibold">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {docs.map((doc) => {
                  const isPostmortem = doc.sourceType === "POSTMORTEM";
                  return (
                    <tr key={doc.id} className="align-top">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-gray-900 dark:text-gray-100">
                          {doc.title}
                        </p>
                        <p className="mt-0.5 max-w-xs truncate font-mono text-[10px] text-gray-400">
                          {doc.sourceKey}
                        </p>
                        {doc.lastError && (
                          <p className="mt-1 text-[11px] text-red-600 dark:text-red-400">
                            {doc.lastError}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 text-gray-700 dark:text-gray-300">
                        {doc.serviceName ?? (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                            Shared
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                            STORAGE_TYPE_CLASSES[doc.sourceType]
                          }`}
                        >
                          {doc.sourceType.replaceAll("_", " ")}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            SYNC_STATUS_CLASSES[doc.syncStatus] ??
                            SYNC_STATUS_CLASSES.PENDING
                          }`}
                        >
                          {doc.syncStatus}
                        </span>
                      </td>
                      <td className="px-3 py-3 font-mono text-[11px] text-gray-600 dark:text-gray-400">
                        v{doc.version} · {doc.chunkCount} chunks
                      </td>
                      <td className="px-3 py-3 font-mono text-[10px] text-gray-500 dark:text-gray-400">
                        {doc.lastSyncedAt
                          ? new Date(doc.lastSyncedAt).toLocaleString()
                          : "—"}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {isPostmortem ? (
                          <span className="text-[11px] text-gray-400">
                            Managed via incident
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {doc.editable && doc.syncStatus !== "DELETED" && (
                              <button
                                type="button"
                                title="Edit document"
                                onClick={() => setEditingDoc(doc)}
                                className="rounded border border-gray-300 p-1.5 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {doc.syncStatus !== "DELETED" && (
                              <>
                                <button
                                  type="button"
                                  title="Download document"
                                  onClick={() => handleDownload(doc)}
                                  className="rounded border border-gray-300 p-1.5 text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Re-sync & embed"
                                  disabled={syncMutation.isPending}
                                  onClick={() => handleResync(doc)}
                                  className="rounded border border-gray-300 p-1.5 text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete document"
                                  onClick={() => setDeletingDoc(doc)}
                                  className="rounded border border-red-300 p-1.5 text-red-700 hover:bg-red-50 dark:border-red-500/40 dark:text-red-300 dark:hover:bg-red-950/40"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {openModal === "upload" && (
        <UploadDocumentModal
          services={services}
          onClose={() => setOpenModal(null)}
          onSuccess={handleFeedback}
        />
      )}

      {openModal === "create" && (
        <ModalShell
          title="Create Markdown / Text Runbook"
          subtitle="Saved directly to storage and queued for incremental pgvector + FTS indexing."
          onClose={() => setOpenModal(null)}
          maxWidth="max-w-3xl"
        >
          <TextEditorForm
            services={services}
            initialScope="SERVICE"
            initialServiceId={services[0]?.id ?? ""}
            initialSourceType="RUNBOOK"
            initialSlug=""
            initialExt=".md"
            initialContent=""
            isEditing={false}
            onClose={() => setOpenModal(null)}
            onSuccess={handleFeedback}
          />
        </ModalShell>
      )}

      {editingDoc && (
        <EditDocumentModal
          doc={editingDoc}
          services={services}
          onClose={() => setEditingDoc(null)}
          onSuccess={handleFeedback}
        />
      )}

      {deletingDoc && (
        <ModalShell
          title="Delete Knowledge Document"
          subtitle="This deletes the object from storage and queues removal of its indexed chunks."
          onClose={() => setDeletingDoc(null)}
        >
          <div className="space-y-4">
            <p className="text-xs text-gray-700 dark:text-gray-300">
              Delete{" "}
              <strong className="text-gray-900 dark:text-gray-100">
                {deletingDoc.title}
              </strong>{" "}
              (<code className="font-mono">{deletingDoc.sourceKey}</code>)?
              Historical investigation citations remain auditable, but future
              RAG searches will no longer retrieve this document.
            </p>
            <div className="flex justify-end gap-2 border-t border-gray-200 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setDeletingDoc(null)}
                className="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteMutation.isPending}
                onClick={handleConfirmDelete}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleteMutation.isPending ? "Deleting…" : "Delete Document"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
};

export default KnowledgeBasePage;
