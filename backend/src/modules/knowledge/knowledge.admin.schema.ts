import { z } from 'zod';
import {
  KNOWLEDGE_ADMIN_LIST_DEFAULT_LIMIT,
  KNOWLEDGE_ADMIN_LIST_MAX_LIMIT,
} from './knowledge.constants.js';

const STORAGE_SOURCE_TYPES = ['RUNBOOK', 'SOP', 'ARCHITECTURE_DOC'] as const;
const ALL_SOURCE_TYPES = ['RUNBOOK', 'SOP', 'ARCHITECTURE_DOC', 'POSTMORTEM'] as const;
const SYNC_STATUSES = ['PENDING', 'INDEXED', 'FAILED', 'DELETED'] as const;
const SUPPORTED_EXTS = ['.md', '.txt', '.pdf', '.docx'] as const;
const TEXT_EXTS = ['.md', '.txt'] as const;

/** Safe URL/S3 filename slug: alphanumeric start, up to 120 chars, no slashes or traversal. */
const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, 'Slug may only contain letters, digits, ".", "_", and "-"');

export const documentIdParamsSchema = z.object({
  documentId: z.uuid(),
});

export const listDocumentsQuerySchema = z.object({
  serviceId: z.uuid().optional(),
  sourceType: z.enum(ALL_SOURCE_TYPES).optional(),
  syncStatus: z.enum(SYNC_STATUSES).optional(),
  includePostmortems: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(KNOWLEDGE_ADMIN_LIST_MAX_LIMIT)
    .default(KNOWLEDGE_ADMIN_LIST_DEFAULT_LIMIT),
});

const scopedDocumentRefSchema = z
  .object({
    scope: z.enum(['SERVICE', 'SHARED']),
    serviceId: z.uuid().optional(),
    sourceType: z.enum(STORAGE_SOURCE_TYPES),
    slug: slugSchema,
  })
  .superRefine((val, ctx) => {
    if (val.scope === 'SERVICE' && !val.serviceId) {
      ctx.addIssue({
        code: 'custom',
        path: ['serviceId'],
        message: 'serviceId is required when scope is SERVICE',
      });
    }
    if (val.scope === 'SHARED') {
      if (val.serviceId !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['serviceId'],
          message: 'serviceId must not be set when scope is SHARED',
        });
      }
      if (val.sourceType === 'RUNBOOK') {
        ctx.addIssue({
          code: 'custom',
          path: ['sourceType'],
          message: 'RUNBOOK documents must be scoped to a SERVICE (SHARED supports SOP or ARCHITECTURE_DOC)',
        });
      }
    }
  });

export const presignUploadBodySchema = scopedDocumentRefSchema.and(
  z.object({
    ext: z.enum(SUPPORTED_EXTS),
  }),
);

export const saveTextDocumentBodySchema = scopedDocumentRefSchema.and(
  z.object({
    ext: z.enum(TEXT_EXTS),
    content: z.string().trim().min(1, 'Document content must not be empty'),
  }),
);

export const syncDocumentBodySchema = z.object({
  key: z.string().trim().min(1).max(1024),
});

export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;
export type PresignUploadBody = z.infer<typeof presignUploadBodySchema>;
export type SaveTextDocumentBody = z.infer<typeof saveTextDocumentBodySchema>;
export type SyncDocumentBody = z.infer<typeof syncDocumentBodySchema>;
