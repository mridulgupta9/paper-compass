import { NextResponse } from "next/server";
import { getResolvedGeminiKey } from "@/lib/store";

export const dynamic = "force-dynamic";

interface GeminiModelEntry {
  name?: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

export async function GET() {
  const { key } = await getResolvedGeminiKey();
  if (!key) {
    return NextResponse.json({
      models: [
        { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Recommended · Fast)" },
        { id: "gemini-3.6-flash", label: "gemini-3.6-flash (Higher Reasoning)" },
      ],
      live: false,
    });
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`,
      { cache: "no-store" }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as { models?: GeminiModelEntry[] };
    const usable = (data.models || [])
      .filter(
        (m) =>
          m.name?.startsWith("models/gemini-") &&
          m.supportedGenerationMethods?.includes("generateContent") &&
          !/embedding|imagen|veo|tts|audio|robotics|computer-use/i.test(m.name)
      )
      .map((m) => {
        const id = m.name!.replace(/^models\//, "");
        return {
          id,
          label: m.displayName ? `${id} (${m.displayName})` : id,
        };
      })
      .sort((a, b) => {
        const score = (id: string) =>
          id === "gemini-3.5-flash-lite"
            ? 0
            : id.includes("3.6-flash")
            ? 1
            : id.includes("flash-lite")
            ? 2
            : id.includes("flash")
            ? 3
            : 4;
        return score(a.id) - score(b.id) || b.id.localeCompare(a.id);
      })
      .slice(0, 15);

    if (usable.length === 0) {
      return NextResponse.json({
        models: [
          { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Recommended)" },
          { id: "gemini-3.6-flash", label: "gemini-3.6-flash" },
        ],
        live: false,
      });
    }

    return NextResponse.json({ models: usable, live: true });
  } catch {
    return NextResponse.json({
      models: [
        { id: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (Recommended)" },
        { id: "gemini-3.6-flash", label: "gemini-3.6-flash" },
      ],
      live: false,
    });
  }
}
