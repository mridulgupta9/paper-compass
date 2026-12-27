import { NextResponse } from "next/server";
import { hydrateTopReferences } from "@/lib/citations";
import { extractPdfPaperRecord } from "@/lib/pdf";
import { readDatabase, upsertPaper } from "@/lib/store";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get("file");
    const topicIdRaw = formData.get("topicId");
    const titleOverride = formData.get("title");

    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Please select a PDF file to upload." }, { status: 400 });
    }
    if (file.size > 40 * 1024 * 1024) {
      return NextResponse.json({ error: "PDF file exceeds 40 MB limit." }, { status: 400 });
    }

    const db = await readDatabase();
    const topicId =
      typeof topicIdRaw === "string" && db.topics.some((t) => t.id === topicIdRaw)
        ? topicIdRaw
        : db.topics[0].id;

    const bytes = new Uint8Array(await file.arrayBuffer());
    const paper = await extractPdfPaperRecord({
      bytes,
      fileName: file.name || "paper.pdf",
      topicId,
      titleOverride: typeof titleOverride === "string" ? titleOverride : undefined,
    });

    // Hydrate top cited references via Crossref/arXiv cleanly (up to 10)
    if (Object.keys(paper.references).length > 0) {
      const priorityKeys = Object.keys(paper.references).slice(0, 10);
      paper.references = await hydrateTopReferences(paper.references, priorityKeys, 8);
    }

    const saved = await upsertPaper(paper);
    return NextResponse.json({ paper: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to parse PDF";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
