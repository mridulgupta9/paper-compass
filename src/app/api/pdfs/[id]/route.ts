import { NextResponse } from "next/server";
import { readPdfBytes } from "@/lib/pdf";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const bytes = await readPdfBytes(id);
  if (!bytes) {
    return NextResponse.json({ error: "PDF not found" }, { status: 404 });
  }
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${id.replace(/[^a-zA-Z0-9._-]/g, "_")}.pdf"`,
      "Cache-Control": "public, max-age=86400",
    },
  });
}
