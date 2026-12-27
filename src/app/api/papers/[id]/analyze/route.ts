import { NextResponse } from "next/server";
import { analyzePaperWithGemini } from "@/lib/gemini";
import { getResolvedGeminiKey, readDatabase, upsertPaper } from "@/lib/store";

export const maxDuration = 60;

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await readDatabase();
    const paper = db.papers.find((p) => p.id === id);
    if (!paper) {
      return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    }

    const { key, model } = await getResolvedGeminiKey();
    if (!key) {
      return NextResponse.json(
        {
          error:
            "No Gemini API key saved yet. Open Settings to save your free Google AI Studio key once (the full paper, citation cards, figures, and pinboard already work without a key).",
        },
        { status: 400 }
      );
    }

    const aiAnalysis = await analyzePaperWithGemini(paper, key, model);
    const updated = { ...paper, aiAnalysis };
    await upsertPaper(updated);
    return NextResponse.json({ paper: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "AI analysis failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
