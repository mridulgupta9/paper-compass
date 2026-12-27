import { NextResponse } from "next/server";
import { lookupSingleCitation } from "@/lib/citations";
import { readDatabase, upsertPaper } from "@/lib/store";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { refKey } = (await req.json()) as { refKey?: string };
    if (!refKey) {
      return NextResponse.json({ error: "Missing refKey" }, { status: 400 });
    }
    const db = await readDatabase();
    const paper = db.papers.find((p) => p.id === id);
    if (!paper || !paper.references[refKey]) {
      return NextResponse.json({ error: "Citation not found" }, { status: 404 });
    }

    const enriched = await lookupSingleCitation(paper.references[refKey]);
    paper.references[refKey] = enriched;
    await upsertPaper(paper);
    return NextResponse.json({ citation: enriched });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Citation lookup failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
