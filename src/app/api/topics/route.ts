import { NextResponse } from "next/server";
import { createTopic } from "@/lib/store";

export async function POST(req: Request) {
  try {
    const { name, description } = (await req.json()) as {
      name?: string;
      description?: string;
    };
    if (!name?.trim()) {
      return NextResponse.json({ error: "Topic name is required" }, { status: 400 });
    }
    const topic = await createTopic(name, description || "");
    return NextResponse.json({ topic });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create topic";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
