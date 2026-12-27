import { NextResponse } from "next/server";
import { ingestArxivPaper, normalizeArxivId } from "@/lib/arxiv";
import { hydrateTopReferences } from "@/lib/citations";
import { ingestPdfFromUrl } from "@/lib/pdf";
import { readDatabase, upsertPaper } from "@/lib/store";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      arxivInput?: string;
      topicId?: string;
      hydrate?: boolean;
    };
    const arxivInput = body.arxivInput?.trim();
    if (!arxivInput) {
      return NextResponse.json({ error: "Missing arXiv ID or URL" }, { status: 400 });
    }

    const db = await readDatabase();
    const topicId =
      body.topicId && db.topics.some((t) => t.id === body.topicId)
        ? body.topicId
        : db.topics[0].id;

    const arxivId = normalizeArxivId(arxivInput);
    const paper = arxivId
      ? await ingestArxivPaper(arxivId, topicId)
      : /^https?:\/\//i.test(arxivInput)
      ? await ingestPdfFromUrl(arxivInput, topicId)
      : await ingestArxivPaper(arxivInput, topicId);

    // Prioritize hydrating citations that appear inside Related Work or Introduction
    if (body.hydrate !== false && Object.keys(paper.references).length > 0) {
      const priorityCounts = new Map<string, number>();
      for (const sec of paper.sections) {
        const boost = sec.isRelatedWork ? 3 : 1;
        for (const p of sec.paragraphs) {
          for (const key of p.citations) {
            priorityCounts.set(key, (priorityCounts.get(key) || 0) + boost);
          }
        }
      }
      const priorityKeys = Array.from(priorityCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([k]) => k);

      paper.references = await hydrateTopReferences(paper.references, priorityKeys, 5);
    }

    const saved = await upsertPaper(paper);
    return NextResponse.json({ paper: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to ingest paper";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
