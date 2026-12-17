export type ObjectHeadResult =
    | { deleted: true }
    | { deleted: false; etag: string; versionId?: string; contentLength: number };

export interface KnowledgeStorageAdapter {
    headObject(key: string): Promise<ObjectHeadResult>;
    downloadObject(key: string, versionId?: string): Promise<Buffer>;
    listKeys(prefix?: string): Promise<string[]>;
}