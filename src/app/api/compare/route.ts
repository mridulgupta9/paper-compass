import * as cheerio from "cheerio";
import { NextResponse } from "next/server";
import { compareItemsWithGemini, type MultimodalCompareInputItem } from "@/lib/gemini";
import { addAIHistoryEntry, getResolvedGeminiKey, readDatabase } from "@/lib/store";
import type { AIHistorySourceRef } from "@/lib/types";

export const maxDuration = 60;

interface IncomingCompareItem {
  paperId: string;
  paperTitle: string;
  kind: "figure" | "table" | "excerpt" | "equation" | "note";
  title: string;
  content: string;
  tableHtml?: string;
  sectionId?: string;
  paragraphId?: string;
  sectionLabel?: string;
  image?: { mimeType: string; data: string } | null;
}

function htmlTableToCompactText(html?: string): string | undefined {
  if (!html) return undefined;
  const $ = cheerio.load(html);
  const rows: string[] = [];
  $("tr").each((_, tr) => {
    const cells = $(tr)
      .find("th, td")
      .map((__, cell) => $(cell).text().replace(/\s+/g, " ").trim())
      .get()
      .filter(Boolean);
    if (cells.length > 0) rows.push(cells.join(" | "));
  });
  return rows.slice(0, 40).join("\n");
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      topicId?: string;
      question?: string;
      lensLabel?: string;
      items?: IncomingCompareItem[];
    };

    if (!Array.isArray(body.items) || body.items.length === 0) {
      return NextResponse.json({ error: "Add at least 1 item to AI Compare first." }, { status: 400 });
    }

    const { key, model } = await getResolvedGeminiKey();
    if (!key) {
      return NextResponse.json(
        { error: "Save your free Google AI Studio key in Settings to run AI Compare." },
        { status: 400 }
      );
    }

    const db = await readDatabase();
    const topicId = body.topicId || db.topics[0]?.id || "topic-ow-weather-tta";

    const compareInputs: MultimodalCompareInputItem[] = body.items.slice(0, 8).map((item) => ({
      paperTitle: item.paperTitle,
      kind: item.kind,
      title: item.title,
      content: item.content || "",
      tableText: htmlTableToCompactText(item.tableHtml),
      image: item.image || null,
    }));

    const question =
      body.question?.trim() ||
      "Compare key differences, tradeoffs, hidden assumptions, and failure modes across these items.";

    const { answer, usedModel } = await compareItemsWithGemini(compareInputs, question, key, model);

    const sourceRefs: AIHistorySourceRef[] = body.items.slice(0, 8).map((it) => ({
      paperId: it.paperId,
      paperTitle: it.paperTitle,
      kind: it.kind,
      title: it.title,
      sectionId: it.sectionId,
      paragraphId: it.paragraphId,
      sectionLabel: it.sectionLabel,
    }));

    const entry = await addAIHistoryEntry({
      topicId,
      kind: "compare",
      question,
      lensLabel: body.lensLabel,
      modelUsed: usedModel,
      answer,
      items: sourceRefs,
      starred: false,
    });

    return NextResponse.json({ entry });
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI Compare failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
