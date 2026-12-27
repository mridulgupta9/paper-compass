import * as cheerio from "cheerio";
import { NextResponse } from "next/server";
import { explainExcerptWithGemini } from "@/lib/gemini";
import { addAIHistoryEntry, getResolvedGeminiKey, readDatabase } from "@/lib/store";

export const maxDuration = 60;

function stripHtmlTable(html?: string): string {
  if (!html) return "";
  const $ = cheerio.load(html);
  const rows: string[] = [];
  $("tr").each((_, tr) => {
    const cells = $(tr)
      .find("th, td")
      .map((__, c) => $(c).text().replace(/\s+/g, " ").trim())
      .get()
      .filter(Boolean);
    if (cells.length > 0) rows.push(cells.join(" | "));
  });
  return rows.slice(0, 35).join("\n");
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      topicId?: string;
      paperId?: string;
      paperTitle?: string;
      kind?: "figure" | "table" | "excerpt" | "equation" | "note";
      title?: string;
      sectionLabel?: string;
      sectionId?: string;
      paragraphId?: string;
      excerpt?: string;
      tableHtml?: string;
      question?: string;
      image?: { mimeType: string; data: string } | null;
    };

    const tableText = stripHtmlTable(body.tableHtml);
    const combinedExcerpt = [body.excerpt?.trim(), tableText ? `TABLE DATA:\n${tableText}` : ""]
      .filter(Boolean)
      .join("\n\n");

    if (!combinedExcerpt && !body.image) {
      return NextResponse.json({ error: "Missing excerpt or figure image" }, { status: 400 });
    }

    const { key, model } = await getResolvedGeminiKey();
    if (!key) {
      return NextResponse.json(
        { error: "Save your free Google AI Studio key in Settings to use Explain." },
        { status: 400 }
      );
    }

    const db = await readDatabase();
    const paper = db.papers.find((p) => p.id === body.paperId);
    const paperTitle = body.paperTitle || paper?.title || "Research Paper";
    const topicId = body.topicId || paper?.topicId || db.topics[0]?.id || "topic-ow-weather-tta";
    const sectionLabel = body.sectionLabel || body.title || "Excerpt";

    const { answer, usedModel } = await explainExcerptWithGemini(
      paperTitle,
      sectionLabel,
      combinedExcerpt,
      body.question || "",
      key,
      model,
      body.image || null,
      paper?.abstract,
      paper?.readingDigest?.symbols
    );

    const entry = await addAIHistoryEntry({
      topicId,
      kind: "explain",
      question: body.question?.trim() || `Explain ${sectionLabel}`,
      lensLabel: body.image ? "Figure / Plot Explain" : body.tableHtml ? "Table Explain" : "Excerpt Explain",
      modelUsed: usedModel,
      answer,
      items: [
        {
          paperId: body.paperId || "note-only",
          paperTitle,
          kind: body.kind || "excerpt",
          title: body.title || sectionLabel,
          sectionId: body.sectionId,
          paragraphId: body.paragraphId,
          sectionLabel,
        },
      ],
      starred: false,
    });

    return NextResponse.json({ explanation: answer, model: usedModel, entry });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to explain";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
