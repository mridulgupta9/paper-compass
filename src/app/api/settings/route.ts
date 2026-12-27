import { NextResponse } from "next/server";
import { getAppSettings, saveUserGeminiKey } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET() {
  const settings = await getAppSettings();
  return NextResponse.json({ settings });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      apiKey?: string;
      clearKey?: boolean;
      preferredModel?: string;
    };
    const nextKey = body.clearKey ? null : body.apiKey ?? "";
    const settings = await saveUserGeminiKey(
      body.clearKey ? null : nextKey,
      body.preferredModel
    );
    return NextResponse.json({ settings });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to save settings";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
