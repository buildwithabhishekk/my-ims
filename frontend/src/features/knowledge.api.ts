import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type {
  KnowledgeDocumentContentDto,
  KnowledgeDocumentDto,
  ListKnowledgeDocumentsQuery,
  PresignUploadPayload,
  PresignUploadResponseDto,
  QueuedDocumentResponseDto,
  ReconcileKnowledgeResponseDto,
  SaveTextDocumentPayload,
} from "./knowledge.types";

export * from "./knowledge.types";

export const knowledgeKeys = {
  all: ["knowledge"] as const,
  list: (query: ListKnowledgeDocumentsQuery) =>
    [...knowledgeKeys.all, "list", query] as const,
  content: (documentId: string) =>
    [...knowledgeKeys.all, "content", documentId] as const,
};

/** Lists indexed knowledge documents (ADMIN only); polls every 5s while any doc is PENDING/DELETED. */
export function useKnowledgeDocuments(query: ListKnowledgeDocumentsQuery = {}) {
  const params: Record<string, string | number> = {
    limit: query.limit ?? 50,
    includePostmortems: query.includePostmortems ? "true" : "false",
  };
  if (query.serviceId) params.serviceId = query.serviceId;
  if (query.sourceType) params.sourceType = query.sourceType;
  if (query.syncStatus) params.syncStatus = query.syncStatus;

  return useQuery({
    queryKey: knowledgeKeys.list(query),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: KnowledgeDocumentDto[] }>(
        "/knowledge/documents",
        { params, signal },
      );
      return res.data.data;
    },
    refetchInterval: (q) => {
      const docs = q.state.data ?? [];
      const hasInFlight = docs.some(
        (d) => d.syncStatus === "PENDING" || d.syncStatus === "DELETED",
      );
      return hasInFlight ? 5_000 : false;
    },
    refetchIntervalInBackground: false,
  });
}

/** Loads inline text content (for .md/.txt) and a short-lived download URL (ADMIN only). */
export function useKnowledgeDocumentContent(
  documentId: string | undefined,
  enabled = true,
) {
  return useQuery({
    queryKey: knowledgeKeys.content(documentId ?? ""),
    queryFn: async ({ signal }) => {
      const res = await api.get<{ data: KnowledgeDocumentContentDto }>(
        `/knowledge/documents/${encodeURIComponent(documentId!)}/content`,
        { signal },
      );
      return res.data.data;
    },
    enabled: Boolean(documentId) && enabled,
    staleTime: 0,
  });
}

export function usePresignKnowledgeUpload() {
  return useMutation({
    mutationFn: async (payload: PresignUploadPayload) => {
      const res = await api.post<{ data: PresignUploadResponseDto }>(
        "/knowledge/documents/presign",
        payload,
      );
      return res.data.data;
    },
  });
}

export function useSaveTextKnowledgeDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: SaveTextDocumentPayload) => {
      const res = await api.put<{ data: QueuedDocumentResponseDto }>(
        "/knowledge/documents/text",
        payload,
      );
      return res.data.data;
    },
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: knowledgeKeys.all });
      qc.invalidateQueries({ queryKey: knowledgeKeys.content(result.id) });
    },
  });
}

export function useSyncKnowledgeDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => {
      const res = await api.post<{ data: QueuedDocumentResponseDto }>(
        "/knowledge/documents/sync",
        { key },
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: knowledgeKeys.all });
    },
  });
}

export function useDeleteKnowledgeDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (documentId: string) => {
      const res = await api.delete<{ data: QueuedDocumentResponseDto }>(
        `/knowledge/documents/${encodeURIComponent(documentId)}`,
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: knowledgeKeys.all });
    },
  });
}

export function useReconcileKnowledgeDocuments() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const res = await api.post<{ data: ReconcileKnowledgeResponseDto }>(
        "/knowledge/reconcile",
      );
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: knowledgeKeys.all });
    },
  });
}

/**
 * Uploads a file directly to Amazon S3 using a Presigned POST policy.
 * Appends all policy fields before `file` as required by S3 multipart POST, without Bearer headers.
 */
export async function uploadFileToPresignedPost(
  presigned: Extract<PresignUploadResponseDto, { mode: "s3_presigned_post" }>,
  file: File,
): Promise<void> {
  const formData = new FormData();
  for (const [k, v] of Object.entries(presigned.fields)) {
    formData.append(k, v);
  }
  formData.append("file", file);

  let response: Response;
  try {
    response = await fetch(presigned.url, {
      method: "POST",
      body: formData,
    });
  } catch {
    throw new Error(
      `Direct S3 upload blocked by network/CORS while posting to ${presigned.url}. Ensure the S3 bucket CORS rule allows POST from ${window.location.origin} and AWS_REGION matches the bucket region.`,
    );
  }

  if (!response.ok) {
    const rawBody = await response.text().catch(() => "");
    const codeMatch = rawBody.match(/<Code>([^<]+)<\/Code>/);
    const msgMatch = rawBody.match(/<Message>([^<]+)<\/Message>/);
    const detail = [codeMatch?.[1], msgMatch?.[1]].filter(Boolean).join(": ");
    throw new Error(
      detail
        ? `Direct S3 upload failed (HTTP ${response.status} — ${detail}).`
        : `Direct S3 upload failed (HTTP ${response.status}). Verify S3 bucket CORS, IAM s3:PutObject, and 10 MB policy limits.`,
    );
  }
}

/**
 * Downloads a knowledge document using a presigned S3 URL directly, or an authenticated Axios blob
 * request when the backend is using local filesystem storage.
 */
export async function downloadKnowledgeDocumentFile(
  documentId: string,
  filename: string,
): Promise<void> {
  const contentRes = await api.get<{ data: KnowledgeDocumentContentDto }>(
    `/knowledge/documents/${encodeURIComponent(documentId)}/content`,
  );
  const { downloadUrl } = contentRes.data.data;

  if (downloadUrl.startsWith("https://") || downloadUrl.startsWith("http://")) {
    window.open(downloadUrl, "_blank", "noopener,noreferrer");
    return;
  }

  const blobRes = await api.get<Blob>(
    `/knowledge/documents/${encodeURIComponent(documentId)}/download`,
    { responseType: "blob" },
  );
  const objectUrl = URL.createObjectURL(blobRes.data);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
