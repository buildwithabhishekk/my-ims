import mammoth from "mammoth";
import * as pdfParsePkg from "pdf-parse";
import type { ParsedDocument, ParsedSection, SupportedDocExt } from "../knowledge.types.js";

const MIN_EXTRACTED_CHARS = 80;

// Subset of Prisma Postmortem + Incident fields needed to deterministically serialize a reviewed postmortem.
export interface PostmortemSerializeInput {
    id: string;
    summary: string | null;
    impact: string | null;
    rootCause: string | null;
    factors: string | null;
    resolution: string | null;
    correctiveActions: string | null;
    preventiveActions: string | null;
    MTTR: number | null;
    incident: {
        id: string;
        title: string;
        severity: string;
        resolutionSummary: string | null;
    };
}

/**
 * Strips recurring boilerplate noise (PDF page footers, page counters, confidentiality banners) and extra newlines.
 * - Prevents repetitive headers/footers from polluting embeddings and wasting chunk token budget.
 * - Side effects: None (pure string transformation).
 */
export function stripNoiseLines(raw: string): string {
    return raw
        .replace(/\r\n/g, "\n")
        .split("\n")
        .filter((line) => {
            const trimmed = line.trim();
            if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(trimmed)) return false;
            if (/^\d+\s*\/\s*\d+$/.test(trimmed)) return false;
            if (/^confidential\s*[|•-]?\s*internal/i.test(trimmed)) return false;
            return true;
        })
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

/**
 * Splits Markdown text into heading-scoped sections while respecting fenced code blocks.
 * - Tracks ` ``` ` state so `#` shell/SQL comments inside commands never trigger false section splits.
 * - Captures the first H1 heading as the document title, falling back to the filename slug if absent.
 * - Side effects: None.
 */
export function splitMarkdownToSections(markdown: string, fallbackTitle: string): ParsedDocument {
    const lines = markdown.split("\n");
    const sections: ParsedSection[] = [];

    let docTitle = fallbackTitle;
    let currentTitle = "Overview";
    let currentLines: string[] = [];
    let inCodeFence = false;

    const flush = () => {
        const body = currentLines.join("\n").trim();
        if (body.length > 0) {
            sections.push({ sectionTitle: currentTitle, body });
        }
        currentLines = [];
    };

    for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("```")) {
            inCodeFence = !inCodeFence;
            currentLines.push(line);
            continue;
        }

        if (!inCodeFence) {
            const headingMatch = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
            if (headingMatch) {
                const level = headingMatch[1]!.length;
                const headingText = headingMatch[2]!.trim();
                if (level === 1 && docTitle === fallbackTitle) {
                    docTitle = headingText;
                }
                flush();
                currentTitle = headingText;
                continue;
            }
        }

        currentLines.push(line);
    }

    flush();

    const totalChars = sections.reduce((sum, s) => sum + s.body.length, 0);
    return { title: docTitle, sections, totalChars };
}

/**
 * Converts HTML emitted by `mammoth` (.docx) into clean Markdown preserving headings and code blocks.
 * - Preserves `<h1>`-`<h3>` and `<pre><code>` structure so Word runbooks chunk identically to Markdown runbooks.
 * - Side effects: None.
 */
function htmlToSimpleMarkdown(html: string): string {
    return html
        .replace(/<h1[^>]*>(.*?)<\/h1>/gi, "\n# $1\n")
        .replace(/<h2[^>]*>(.*?)<\/h2>/gi, "\n## $1\n")
        .replace(/<h3[^>]*>(.*?)<\/h3>/gi, "\n### $1\n")
        .replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, "\n```\n$1\n```\n")
        .replace(/<code[^>]*>(.*?)<\/code>/gi, "`$1`")
        .replace(/<li[^>]*>(.*?)<\/li>/gi, "- $1\n")
        .replace(/<\/(p|div|tr|ul|ol)>/gi, "\n\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<[^>]+>/g, "")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'");
}

/**
 * Extracts raw text from a PDF buffer across both `pdf-parse` v1 and v2 package export shapes.
 * - Isolates CJS/ESM export quirks in one helper so upstream parsing stays clean and testable.
 * - Side effects: CPU-bound PDF text-layer decoding in memory.
 */
async function extractPdfText(buffer: Buffer): Promise<string> {
    const mod = pdfParsePkg as unknown as {
        default?: (buf: Buffer) => Promise<{ text: string }>;
        PDFParse?: new (opts: { data: Buffer }) => { getText(): Promise<{ text: string }> };
    };

    if (typeof mod.default === "function") {
        const parsed = await mod.default(buffer);
        return parsed.text ?? "";
    }
    if (typeof mod.PDFParse === "function") {
        const parser = new mod.PDFParse({ data: buffer });
        const parsed = await parser.getText();
        return parsed.text ?? "";
    }
    if (typeof pdfParsePkg === "function") {
        const parsed = await (pdfParsePkg as unknown as (b: Buffer) => Promise<{ text: string }>)(buffer);
        return parsed.text ?? "";
    }
    throw new Error("Unsupported pdf-parse export shape");
}

/**
 * Detects numbered or all-caps section headings in extracted PDF text and promotes them to Markdown `##` headings.
 * - Allows PDF runbooks to reuse the exact same heading-aware splitter and section headers as Markdown docs.
 * - Side effects: None.
 */
function promotePdfHeadings(text: string): string {
    return text
        .split("\n")
        .map((line) => {
            const t = line.trim();
            if (/^(\d+(\.\d+)*\.?\s+)[A-Z][A-Za-z0-9\s/&-]{3,70}$/.test(t)) {
                return `## ${t}`;
            }
            if (/^[A-Z][A-Z0-9\s/&-]{4,60}$/.test(t) && !t.includes("  ")) {
                return `## ${t}`;
            }
            return line;
        })
        .join("\n");
}

/**
 * Routes a downloaded document buffer to the format-specific extractor and applies discard guardrails.
 * - Rejects scanned image-only PDFs (`NO_TEXT_EXTRACTED`) and near-empty files (`DISCARDED_LOW_SIGNAL`) so junk never enters `KnowledgeChunk`.
 * - Side effects: None beyond in-memory parsing (throws on discarded/unparseable documents).
 */
export async function parseStorageBuffer(
    buffer: Buffer,
    ext: SupportedDocExt,
    fallbackTitle: string,
): Promise<ParsedDocument> {
    let markdown = "";

    switch (ext) {
        case ".md":
        case ".txt": {
            markdown = stripNoiseLines(buffer.toString("utf8"));
            break;
        }
        case ".docx": {
            const { value: html } = await mammoth.convertToHtml({ buffer });
            markdown = stripNoiseLines(htmlToSimpleMarkdown(html));
            break;
        }
        case ".pdf": {
            const rawText = await extractPdfText(buffer);
            const cleaned = stripNoiseLines(rawText);
            if (cleaned.replace(/\s+/g, "").length < MIN_EXTRACTED_CHARS) {
                throw new Error("NO_TEXT_EXTRACTED: PDF appears scanned or empty (OCR disabled)");
            }
            markdown = promotePdfHeadings(cleaned);
            break;
        }
    }

    const parsed = splitMarkdownToSections(markdown, fallbackTitle);
    if (parsed.totalChars < MIN_EXTRACTED_CHARS || parsed.sections.length === 0) {
        throw new Error(`DISCARDED_LOW_SIGNAL: Document has fewer than ${MIN_EXTRACTED_CHARS} usable characters`);
    }

    return parsed;
}

/**
 * Deterministically converts a REVIEWED PostgreSQL Postmortem row into structured ParsedSections.
 * - Produces stable field ordering so unchanged postmortems always hash to the exact same `etag` and `contentHash`.
 * - Omits null/empty fields to keep chunks dense with high-signal root causes and verified fixes.
 * - Side effects: None.
 */
export function serializeReviewedPostmortem(pm: PostmortemSerializeInput): ParsedDocument {
    const sections: ParsedSection[] = [];

    const pushIfPresent = (sectionTitle: string, parts: Array<string | null | undefined>) => {
        const body = parts
            .map((p) => p?.trim())
            .filter((p): p is string => Boolean(p && p.length > 0))
            .join("\n\n");
        if (body) sections.push({ sectionTitle, body });
    };

    const labeled = (label: string, value: string | null | undefined): string | null => {
        const trimmed = value?.trim();
        return trimmed ? `${label}: ${trimmed}` : null;
    };

    pushIfPresent('Summary & Impact', [
        `Incident Title: ${pm.incident.title} (Severity: ${pm.incident.severity}${pm.MTTR ? `, MTTR: ${pm.MTTR} min` : ''})`,
        pm.summary,
        labeled('Impact', pm.impact),
    ]);
    pushIfPresent('Root Cause & Contributing Factors', [
        labeled('Root Cause', pm.rootCause),
        labeled('Contributing Factors', pm.factors),
    ]);
    pushIfPresent('Resolution', [
        pm.resolution,
        labeled('Incident Resolution Summary', pm.incident.resolutionSummary),
    ]);
    pushIfPresent('Corrective & Preventive Actions', [
        labeled('Corrective Actions', pm.correctiveActions),
        labeled('Preventive Actions', pm.preventiveActions),
    ]);

    const totalChars = sections.reduce((sum, s) => sum + s.body.length, 0);
    return {
        title: pm.incident.title,
        sections,
        totalChars,
    };
}