import { NextResponse } from "next/server";
import { deletePaper, readDatabase, upsertPaper } from "@/lib/store";
import type { PaperUserNotes } from "@/lib/types";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      userNotes?: Partial<PaperUserNotes>;
      topicId?: string;
    };
    const db = await readDatabase();
    const paper = db.papers.find((p) => p.id === id);
    if (!paper) {
      return NextResponse.json({ error: "Paper not found" }, { status: 404 });
    }

    const updated = {
      ...paper,
      ...(body.topicId ? { topicId: body.topicId } : {}),
      userNotes: {
        ...paper.userNotes,
        ...(body.userNotes || {}),
        matrixOverrides: {
          ...paper.userNotes.matrixOverrides,
          ...(body.userNotes?.matrixOverrides || {}),
        },
      },
    };
    await upsertPaper(updated);
    return NextResponse.json({ paper: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update paper";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    await deletePaper(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete paper";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
