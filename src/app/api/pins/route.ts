import { NextResponse } from "next/server";
import { addPin, batchUpdatePins, removePin, reorderPins, updatePinLayout } from "@/lib/store";
import type { PinItem } from "@/lib/types";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Omit<PinItem, "id" | "createdAt" | "order">;
    if (!body.topicId || !body.paperId || !body.title) {
      return NextResponse.json({ error: "Missing required pin fields" }, { status: 400 });
    }
    const pin = await addPin({
      topicId: body.topicId,
      paperId: body.paperId,
      paperTitle: body.paperTitle || "Paper",
      sourceKey: body.sourceKey,
      kind: body.kind || "excerpt",
      title: body.title,
      content: body.content || "",
      imageUrl: body.imageUrl,
      imageUrls: body.imageUrls,
      tableHtml: body.tableHtml,
      sectionId: body.sectionId,
      paragraphId: body.paragraphId,
      sectionLabel: body.sectionLabel,
      color: body.color || "sand",
      x: body.x,
      y: body.y,
      width: body.width,
      height: body.height,
      zoom: body.zoom,
      zIndex: body.zIndex,
    });
    return NextResponse.json({ pin });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to add pin";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json()) as {
      orderedIds?: string[];
      id?: string;
      layout?: Partial<
        Pick<PinItem, "x" | "y" | "width" | "height" | "zoom" | "zIndex" | "title" | "content">
      >;
      batch?: Array<{ id: string } & Partial<Pick<PinItem, "x" | "y" | "width" | "height" | "zoom" | "zIndex">>>;
    };

    if (Array.isArray(body.batch)) {
      const pins = await batchUpdatePins(body.batch);
      return NextResponse.json({ pins });
    }

    if (body.id && body.layout) {
      const pin = await updatePinLayout(body.id, body.layout);
      if (!pin) return NextResponse.json({ error: "Pin not found" }, { status: 404 });
      return NextResponse.json({ pin });
    }

    if (Array.isArray(body.orderedIds)) {
      const pins = await reorderPins(body.orderedIds);
      return NextResponse.json({ pins });
    }

    return NextResponse.json({ error: "Invalid PATCH payload" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update pins";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Missing pin id" }, { status: 400 });
    }
    await removePin(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to remove pin";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
