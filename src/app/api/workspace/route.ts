import { NextResponse } from "next/server";
import { readDatabase, writeDatabase } from "@/lib/store";
import type { AppDatabase } from "@/lib/types";

export async function GET() {
  const db = await readDatabase();
  const dateStr = new Date().toISOString().slice(0, 10);
  return new NextResponse(JSON.stringify(db, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="papercompass-backup-${dateStr}.json"`,
    },
  });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Partial<AppDatabase>;
    if (!body || !Array.isArray(body.topics) || body.topics.length === 0) {
      return NextResponse.json(
        { error: "Invalid backup JSON — missing topics array." },
        { status: 400 }
      );
    }

    const sanitized: AppDatabase = {
      topics: body.topics,
      papers: Array.isArray(body.papers) ? body.papers : [],
      pins: Array.isArray(body.pins) ? body.pins : [],
      highlights: Array.isArray(body.highlights) ? body.highlights : [],
      matrixTables: Array.isArray(body.matrixTables)
        ? body.matrixTables.map((mt) => ({
            ...mt,
            aiCells: mt.aiCells || {},
            manualCells: mt.manualCells || {},
          }))
        : [],
      aiHistory: Array.isArray(body.aiHistory) ? body.aiHistory : [],
      readingList: Array.isArray(body.readingList) ? body.readingList : [],
    };

    await writeDatabase(sanitized);
    const refreshed = await readDatabase();
    return NextResponse.json({ db: refreshed });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to import workspace";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
