import crypto from "node:crypto";
import { getEncoding } from "js-tiktoken";
import type { ChunkDraft, ParsedDocument } from "./knowledge.types.js"

const encoder = getEncoding("cl100k_base");

const TARGET_MIN_TOKENS = 400;
const TARGET_MAX_TOKENS = 450;
const OVERLAP_TOKENS = 50;
const MAX_ATOMIC_BLOCK_TOKENS = 650; // Keeps CLI/SQL mitigation snippets intact
const MAX_CHUNKS_PER_DOC = 150;

// Contextual metadata prepended to every chunk so isolated vectors retain service and source identity.
export interface ChunkHeaderMeta {
    serviceName: string; // e.g. "kridha-checkout" or "Shared"
    sourceType: string;  // "RUNBOOK" | "SOP" | "ARCHITECTURE_DOC" | "POSTMORTEM"
    title: string;
}

/**
 * Counts tokens locally using a singleton `js-tiktoken` (`cl100k_base`) encoder.
 * - Gives fast, deterministic chunk sizing with zero remote API calls or credit usage during ingestion.
 * - Side effects: None.
 */
export function estimateTokens(text: string): number {
    return encoder.encode(text).length;
}

/**
 * Computes a deterministic SHA-256 hex digest of a chunk's final content (including its context header).
 * - Powers per-chunk diff re-embedding: editing one paragraph in a long runbook only changes that chunk's hash.
 * - Side effects: None.
 */
export function computeContentHash(content: string): string {
    return crypto.createHash("sha256").update(content).digest("hex");
}

/**
 * Breaks a section body into blank-line-separated paragraphs while keeping fenced code blocks as single atomic units.
 * - Prevents multi-line `kubectl`, SQL, or bash troubleshooting commands from getting split across two chunks.
 * - Side effects: None.
 */
function splitAtomicBlocks(body: string): string[] {
    const blocks: string[] = [];
    const lines = body.split("\n");
    let current: string[] = [];
    let inFence = false;

    const flush = () => {
        const text = current.join("\n").trim();
        if (text) blocks.push(text);
        current = [];
    };

    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("```")) {
            if (!inFence) {
                flush();
                inFence = true;
                current.push(line);
            } else {
                current.push(line);
                inFence = false;
                flush();
            }
            continue;
        }

        if (!inFence && trimmed === "") {
            flush();
            continue;
        }

        current.push(line);
    }

    flush();
    return blocks;
}

/**
 * Splits a single plain-text paragraph that exceeds `maxTokens` along sentence boundaries (with a hard token fallback).
 * - Guarantees no runaway wall-of-text paragraph violates the 450-token target ceiling.
 * - Side effects: None.
 */
function splitOversizedText(text: string, maxTokens: number): string[] {
    const sentences = text.split(/(?<=[.!?])\s+/);
    const parts: string[] = [];
    let acc = "";

    for (const sentence of sentences) {
        const candidate = acc ? `${acc} ${sentence}` : sentence;
        if (estimateTokens(candidate) <= maxTokens) {
            acc = candidate;
        } else {
            if (acc) parts.push(acc);
            if (estimateTokens(sentence) <= maxTokens) {
                acc = sentence;
            } else {
                const tokens = encoder.encode(sentence);
                for (let i = 0; i < tokens.length; i += maxTokens) {
                    parts.push(encoder.decode(tokens.slice(i, i + maxTokens)));
                }
                acc = "";
            }
        }
    }
    if (acc) parts.push(acc);
    return parts;
}

/**
 * Extracts the last `overlapTokens` tokens of a chunk to prepend to the next chunk in the same section.
 * - Preserves continuity across chunk boundaries (~12% overlap) so explanations straddling a split stay retrievable.
 * - Side effects: None.
 */
function getOverlapTail(text: string, overlapTokens: number): string {
    const tokens = encoder.encode(text);
    if (tokens.length <= overlapTokens) return text;
    return encoder.decode(tokens.slice(tokens.length - overlapTokens)).trim();
}

/**
 * Packs a ParsedDocument into structure-aware 400–450 token ChunkDrafts with contextual headers.
 * - Prepends `[Service | Source | Doc | Section]` to every chunk to anchor dense embeddings to the right service.
 * - Keeps fenced code blocks atomic up to 650 tokens and enforces a 150-chunk hard cap to prevent cost explosions.
 * - Side effects: None (throws `MAX_CHUNKS_EXCEEDED` if a document exceeds 150 chunks).
 */
export function chunkDocument(doc: ParsedDocument, meta: ChunkHeaderMeta): ChunkDraft[] {
    const chunks: ChunkDraft[] = [];

    for (const section of doc.sections) {
        const header = `[Service: ${meta.serviceName} | Source: ${meta.sourceType} | Doc: ${meta.title} | Section: ${section.sectionTitle}]`;
        const headerTokens = estimateTokens(`${header}\n\n`);
        const bodyBudgetMax = Math.max(150, TARGET_MAX_TOKENS - headerTokens);
        const bodyBudgetMin = Math.max(100, TARGET_MIN_TOKENS - headerTokens);

        const rawBlocks = splitAtomicBlocks(section.body);
        const normalizedBlocks: string[] = [];

        for (const block of rawBlocks) {
            const isFence = block.startsWith("```") && block.endsWith("```");
            const tok = estimateTokens(block);
            if (isFence && tok <= MAX_ATOMIC_BLOCK_TOKENS) {
                normalizedBlocks.push(block);
            } else if (tok > bodyBudgetMax) {
                normalizedBlocks.push(...splitOversizedText(block, bodyBudgetMax));
            } else {
                normalizedBlocks.push(block);
            }
        }

        let acc = "";

        const emitChunk = (bodyText: string) => {
            const trimmed = bodyText.trim();
            if (!trimmed) return;
            if (chunks.length >= MAX_CHUNKS_PER_DOC) {
                throw new Error(`MAX_CHUNKS_EXCEEDED: Document exceeds ${MAX_CHUNKS_PER_DOC} chunk cap`);
            }
            const fullContent = `${header}\n\n${trimmed}`;
            chunks.push({
                chunkIndex: chunks.length,
                sectionTitle: section.sectionTitle,
                content: fullContent,
                contentHash: computeContentHash(fullContent),
                tokenCount: estimateTokens(fullContent),
            });
        };

        for (const block of normalizedBlocks) {
            if (!acc) {
                acc = block;
                continue;
            }

            const combined = `${acc}\n\n${block}`;
            const combinedTokens = estimateTokens(combined);

            if (combinedTokens <= bodyBudgetMax) {
                acc = combined;
            } else {
                emitChunk(acc);
                const overlap = getOverlapTail(acc, OVERLAP_TOKENS);
                const withOverlap = overlap ? `${overlap}\n\n${block}` : block;
                acc =
                    estimateTokens(withOverlap) <= MAX_ATOMIC_BLOCK_TOKENS
                        ? withOverlap
                        : block;
            }

            if (estimateTokens(acc) >= bodyBudgetMin && estimateTokens(acc) >= bodyBudgetMax) {
                emitChunk(acc);
                acc = "";
            }
        }

        if (acc) {
            emitChunk(acc);
        }
    }

    return chunks;
}