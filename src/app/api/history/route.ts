import { NextResponse } from "next/server";
import { deleteAIHistory, toggleStarAIHistory } from "@/lib/store";

export async function PATCH(req: Request) {
  try {
    const { id, starred } = (await req.json()) as { id?: string; starred?: boolean };
    if (!id || typeof starred !== "boolean") {
      return NextResponse.json({ error: "id and starred boolean required" }, { status: 400 });
    }
    const entry = await toggleStarAIHistory(id, starred);
    if (!entry) return NextResponse.json({ error: "History entry not found" }, { status: 404 });
    return NextResponse.json({ entry });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update history";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) return NextResponse.json({ error: "Missing history id" }, { status: 400 });
    await deleteAIHistory(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to delete history entry";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
