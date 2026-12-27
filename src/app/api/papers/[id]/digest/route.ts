import { NextResponse } from "next/server";
import { generateReadingDigestWithGemini } from "@/lib/gemini";
import { getResolvedGeminiKey, readDatabase, upsertPaper } from "@/lib/store";

export const maxDuration = 60;

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { key: apiKey, model } = await getResolvedGeminiKey();
    if (!apiKey) {
      return NextResponse.json(
        {
          error:
            "No Gemini API key saved yet. Add your free Google AI Studio key in Settings (top-right) to generate AI Reading Guides & Variable Cheat Sheets.",
        },
        { status: 400 }
      );
    }

    const db = await readDatabase();
    const paper = db.papers.find((p) => p.id === id);
    if (!paper) {
      return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    }

    const digest = await generateReadingDigestWithGemini(
      paper,
      apiKey,
      model || "gemini-3.5-flash-lite"
    );

    const updated = { ...paper, readingDigest: digest };
    await upsertPaper(updated);

    return NextResponse.json({ paper: updated, digest });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to generate reading digest";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
