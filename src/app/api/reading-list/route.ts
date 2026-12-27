import { NextResponse } from "next/server";
import { normalizeArxivId } from "@/lib/arxiv";
import { lookupSingleCitation } from "@/lib/citations";
import {
  addReadingListItem,
  readDatabase,
  removeReadingListItem,
  updateReadingListItem,
} from "@/lib/store";

export async function POST(req: Request) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (await req.json()) as any;
    const action = body?.action || "add";

    if (action === "checkArxiv") {
      const id = body.id as string;
      const db = await readDatabase();
      const item = (db.readingList || []).find((x) => x.id === id);
      if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });

      const enriched = await lookupSingleCitation({
        key: item.id,
        number: "0",
        rawText: item.title,
        title: item.title,
        authors: item.authors,
        year: item.year,
        venue: item.venue,
        arxivId: item.arxivId,
        url: item.url,
        source: "paper",
      });

      const updated = await updateReadingListItem(item.id, {
        arxivId: enriched.arxivId || item.arxivId,
        url: enriched.url || item.url,
        venue: enriched.venue || item.venue,
        year: enriched.year ?? item.year,
        citationCount: enriched.citationCount ?? item.citationCount,
      });
      return NextResponse.json({ item: updated, foundArxiv: Boolean(updated?.arxivId) });
    }

    const db = await readDatabase();
    const topicId = body.topicId || db.topics[0]?.id || "topic-ow-weather-tta";
    const rawTitle = String(body.title || "").trim();
    if (!rawTitle) {
      return NextResponse.json({ error: "Title or arXiv ID required" }, { status: 400 });
    }

    // Detect if user manually pasted an arXiv URL or bare arXiv ID into the Reading List box
    let arxivId: string | undefined = body.arxivId || normalizeArxivId(rawTitle) || undefined;
    let title = rawTitle;
    let authors: string | undefined = body.authors;
    let year: number | undefined = body.year;
    let venue: string | undefined = body.venue;
    let citationCount: number | undefined = body.citationCount;
    let url: string | undefined = body.url;

    // Quick arXiv/Crossref check so the arXiv badge shows up automatically if available!
    if (!arxivId || title === rawTitle && normalizeArxivId(rawTitle)) {
      const enriched = await lookupSingleCitation({
        key: "rl-temp",
        number: "0",
        rawText: rawTitle,
        title: rawTitle,
        arxivId,
        source: "paper",
      });
      arxivId = arxivId || enriched.arxivId;
      if (normalizeArxivId(rawTitle) && enriched.title && enriched.title !== rawTitle) {
        title = enriched.title;
      }
      authors = authors || enriched.authors;
      year = year ?? enriched.year;
      venue = venue || enriched.venue;
      citationCount = citationCount ?? enriched.citationCount;
      url = url || enriched.url;
    }

    const item = await addReadingListItem({
      topicId,
      title,
      authors,
      year,
      venue,
      citationCount,
      arxivId,
      url: url || (arxivId ? `https://arxiv.org/abs/${arxivId}` : undefined),
      sourceNote: body.sourceNote,
      note: body.note,
    });

    return NextResponse.json({ item });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save reading list item";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as {
      id?: string;
      status?: "to-read" | "done";
      note?: string;
    };
    if (!body.id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    const item = await updateReadingListItem(body.id, {
      ...(body.status ? { status: body.status } : {}),
      ...(body.note !== undefined ? { note: body.note } : {}),
    });
    if (!item) return NextResponse.json({ error: "Item not found" }, { status: 404 });
    return NextResponse.json({ item });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update reading list item";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });
    await removeReadingListItem(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to remove reading list item";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
