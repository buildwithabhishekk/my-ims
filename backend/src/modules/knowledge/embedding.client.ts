import { GoogleGenAI } from "@google/genai";

const EMBEDDING_MODEL = process.env.GEMINI_EMBEDDING_MODEL ?? "gemini-embedding-001";
const EMBEDDING_DIM = Number(process.env.GEMINI_EMBEDDING_DIM ?? 768);
const BATCH_SIZE = 20;
const MAX_RETRIES = 4;

let genaiClient: GoogleGenAI | null = null;

/**
 * Lazily initializes and returns the shared GoogleGenAI SDK client.
 * - Defers reading `GEMINI_API_KEY` until first use so non-AI scripts and tests can import modules cleanly.
 * - Side effects: Caches the SDK client instance in module memory.
 */
function getGenAiClient(): GoogleGenAI {
    if (!genaiClient) {
        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) throw new Error("GEMINI_API_KEY is not configured");
        genaiClient = new GoogleGenAI({ apiKey });
    }
    return genaiClient;
}

/**
 * Normalizes a numeric embedding vector to unit L2 length (`||v|| = 1`).
 * - Critical for `gemini-embedding-001` at 768 dimensions: Gemini pre-normalizes only at 3072 dims,
 *   so manual L2 normalization keeps pgvector cosine similarity distances accurate.
 * - Side effects: None (returns a new normalized array).
 */
export function l2Normalize(values: number[]): number[] {
    let sumSq = 0;
    for (let i = 0; i < values.length; i++) {
        sumSq += values[i]! * values[i]!;
    }
    const norm = Math.sqrt(sumSq);
    if (norm === 0) return values;
    return values.map((v) => v / norm);
}

/**
 * Formats a float array into PostgreSQL `pgvector` literal syntax (`[0.12,-0.34,...]`).
 * - Used when inserting or querying `vector(768)` columns via Prisma `$executeRaw` / `$queryRaw`.
 * - Side effects: None.
 */
export function toPgVectorLiteral(values: number[]): string {
    return `[${values.join(",")}]`;
}

/**
 * Retries transient Gemini API errors (`429` rate limits and `5xx` server errors) with jittered exponential backoff.
 * - Prevents bulk document syncs or alert bursts from failing permanently on brief provider throttling.
 * - Side effects: Sleeps between retry attempts.
 */
async function withBackoff<T>(fn: () => Promise<T>): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
            return await fn();
        } catch (err: unknown) {
            lastErr = err;
            const status = (err as { status?: number })?.status;
            const retryable = status === 429 || (status !== undefined && status >= 500);
            if (!retryable || attempt === MAX_RETRIES - 1) throw err;
            const delayMs = 400 * 2 ** attempt + Math.floor(Math.random() * 250);
            await new Promise((r) => setTimeout(r, delayMs));
        }
    }
    throw lastErr;
}

/**
 * Generates L2-normalized 768-dim embeddings for an array of document chunks in batches of 20.
 * - Uses `taskType: "RETRIEVAL_DOCUMENT"` to optimize vector geometry for indexed storage chunks.
 * - Side effects: Makes external HTTP requests to the Gemini Embedding API (billable tokens).
 */
export async function embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const ai = getGenAiClient();
    const vectors: number[][] = [];

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE);
        const response = await withBackoff(() =>
            ai.models.embedContent({
                model: EMBEDDING_MODEL,
                contents: batch,
                config: {
                    taskType: "RETRIEVAL_DOCUMENT",
                    outputDimensionality: EMBEDDING_DIM,
                },
            }),
        );

        const embeddings = response.embeddings ?? [];
        if (embeddings.length !== batch.length) {
            throw new Error(
                `Embedding count mismatch: expected ${batch.length}, received ${embeddings.length}`,
            );
        }

        for (const emb of embeddings) {
            if (!emb.values || emb.values.length !== EMBEDDING_DIM) {
                throw new Error(`Invalid embedding dimension: expected ${EMBEDDING_DIM}`);
            }
            vectors.push(l2Normalize(emb.values));
        }
    }

    return vectors;
}

/**
 * Generates a single L2-normalized 768-dim embedding for an online search query string.
 * - Uses `taskType: "RETRIEVAL_QUERY"` to match asymmetric query-to-document retrieval scoring.
 * - Side effects: Makes one external HTTP request to the Gemini Embedding API (cached in Redis by Phase 2).
 */
export async function embedQuery(query: string): Promise<number[]> {
    const ai = getGenAiClient();
    const response = await withBackoff(() =>
        ai.models.embedContent({
            model: EMBEDDING_MODEL,
            contents: query,
            config: {
                taskType: "RETRIEVAL_QUERY",
                outputDimensionality: EMBEDDING_DIM,
            },
        }),
    );

    const values = response.embeddings?.[0]?.values;
    if (!values || values.length !== EMBEDDING_DIM) {
        throw new Error(`Invalid query embedding dimension: expected ${EMBEDDING_DIM}`);
    }
    return l2Normalize(values);
}