import crypto from "crypto";
import { NextResponse } from "next/server";
import { extractCustomMatrixRowWithGemini } from "@/lib/gemini";
import {
  createMatrixTable,
  deleteMatrixTable,
  getResolvedGeminiKey,
  readDatabase,
  updateMatrixTable,
} from "@/lib/store";
import type { MatrixColumnDef } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (await req.json()) as any;
    const action = body?.action as string;

    if (action === "create") {
      const { topicId, name, description, columns, paperIds } = body as {
        topicId?: string;
        name?: string;
        description?: string;
        columns?: Array<{ id?: string; label: string; hint?: string }>;
        paperIds?: string[];
      };
      if (!topicId || !name?.trim()) {
        return NextResponse.json({ error: "topicId and table name are required" }, { status: 400 });
      }
      const normCols: MatrixColumnDef[] = (columns || [])
        .filter((c) => c?.label?.trim())
        .map((c, idx) => ({
          id:
            c.id?.trim() ||
            `${c.label
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, "_")
              .replace(/^_|_$/g, "")
              .slice(0, 24)}_${idx + 1}`,
          label: c.label.trim(),
          hint: c.hint?.trim() || undefined,
        }));
      if (normCols.length === 0) {
        return NextResponse.json({ error: "Add at least one column" }, { status: 400 });
      }
      const table = await createMatrixTable(topicId, name, description || "", normCols, paperIds);
      return NextResponse.json({ table });
    }

    if (action === "addColumn") {
      const { tableId, label, hint } = body as {
        tableId?: string;
        label?: string;
        hint?: string;
      };
      if (!tableId || !label?.trim()) {
        return NextResponse.json({ error: "tableId and column label required" }, { status: 400 });
      }
      const colId = `${label
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 22)}_${crypto.randomBytes(2).toString("hex")}`;
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        columns: [...t.columns, { id: colId, label: label.trim(), hint: hint?.trim() || undefined }],
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "renameTable") {
      const { tableId, name, description } = body as {
        tableId?: string;
        name?: string;
        description?: string;
      };
      if (!tableId) {
        return NextResponse.json({ error: "tableId required" }, { status: 400 });
      }
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        ...(name !== undefined && name.trim() ? { name: name.trim() } : {}),
        ...(description !== undefined ? { description: description.trim() || undefined } : {}),
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "renameColumn") {
      const { tableId, colId, label } = body as {
        tableId?: string;
        colId?: string;
        label?: string;
      };
      if (!tableId || !colId || !label?.trim()) {
        return NextResponse.json({ error: "tableId, colId, and label required" }, { status: 400 });
      }
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        columns: t.columns.map((c) => (c.id === colId ? { ...c, label: label.trim() } : c)),
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "removeColumn") {
      const { tableId, colId } = body as { tableId?: string; colId?: string };
      if (!tableId || !colId) {
        return NextResponse.json({ error: "tableId and colId required" }, { status: 400 });
      }
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        columns: t.columns.filter((c) => c.id !== colId),
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "setCell") {
      const { tableId, paperId, colId, value } = body as {
        tableId?: string;
        paperId?: string;
        colId?: string;
        value?: string;
      };
      if (!tableId || !paperId || !colId) {
        return NextResponse.json({ error: "Missing cell identifiers" }, { status: 400 });
      }
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        manualCells: {
          ...t.manualCells,
          [paperId]: {
            ...(t.manualCells[paperId] || {}),
            [colId]: (value ?? "").trim(),
          },
        },
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "setPapers") {
      const { tableId, paperIds } = body as { tableId?: string; paperIds?: string[] };
      if (!tableId) {
        return NextResponse.json({ error: "tableId required" }, { status: 400 });
      }
      const table = await updateMatrixTable(tableId, (t) => ({
        ...t,
        paperIds: paperIds && paperIds.length > 0 ? paperIds : undefined,
      }));
      if (!table) return NextResponse.json({ error: "Table not found" }, { status: 404 });
      return NextResponse.json({ table });
    }

    if (action === "delete") {
      const { tableId } = body as { tableId?: string };
      if (!tableId) return NextResponse.json({ error: "tableId required" }, { status: 400 });
      await deleteMatrixTable(tableId);
      return NextResponse.json({ ok: true });
    }

    if (action === "autoFill") {
      const { tableId, paperId } = body as { tableId?: string; paperId?: string };
      if (!tableId || !paperId) {
        return NextResponse.json({ error: "tableId and paperId required" }, { status: 400 });
      }
      const db = await readDatabase();
      const table = db.matrixTables.find((t) => t.id === tableId);
      const paper = db.papers.find((p) => p.id === paperId);
      if (!table || !paper) {
        return NextResponse.json({ error: "Table or paper not found" }, { status: 404 });
      }
      const { key, model } = await getResolvedGeminiKey();
      if (!key) {
        return NextResponse.json(
          { error: "Save your free Google AI Studio key in Settings first." },
          { status: 400 }
        );
      }

      const { cells, usedModel } = await extractCustomMatrixRowWithGemini(
        paper,
        table.name,
        table.columns,
        key,
        model
      );
      const updated = await updateMatrixTable(tableId, (t) => ({
        ...t,
        aiCells: {
          ...t.aiCells,
          [paperId]: cells,
        },
      }));
      return NextResponse.json({ table: updated, usedModel });
    }

    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Matrix operation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
