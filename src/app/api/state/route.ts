import { NextResponse } from "next/server";
import { getAppSettings, readDatabase } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [db, settings] = await Promise.all([readDatabase(), getAppSettings()]);
    return NextResponse.json({ db, settings });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load state";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
