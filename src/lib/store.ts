import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { decryptSecret, encryptSecret, maskApiKey } from "./crypto";
import { getSupabaseUserSession } from "./supabase/server";
import type {
  AIHistoryEntry,
  AppDatabase,
  AppSettings,
  GroundedMatrixField,
  MatrixColumnDef,
  MatrixTable,
  PaperRecord,
  PinItem,
  ReadingListItem,
  TopicBoard,
  UserHighlight,
} from "./types";

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_PATH = path.join(DATA_DIR, "db.json");
const SECRETS_PATH = path.join(DATA_DIR, "secrets.json");

interface LocalSecrets {
  encryptedGeminiKey?: string;
  preferredModel?: string;
}

function buildDefaultMatrixTables(topicId: string, papers: PaperRecord[] = []): MatrixTable[] {
  const now = new Date().toISOString();
  const aiCellsAdapt: Record<string, Record<string, GroundedMatrixField>> = {};
  const manualCellsAdapt: Record<string, Record<string, string>> = {};

  for (const p of papers.filter((x) => x.topicId === topicId)) {
    if (p.aiAnalysis?.matrixFields) {
      const mf = p.aiAnalysis.matrixFields;
      aiCellsAdapt[p.id] = {
        backbone: mf.backbone,
        what_updates: mf.trainableParams,
        datasets: mf.datasets,
        weather_shift: mf.handlesWeather,
        open_world: mf.handlesOpenWorld,
        batch_size: mf.batchSize,
        failure_mode: mf.mainFailureMode,
      };
    }
    if (p.userNotes.matrixOverrides && Object.keys(p.userNotes.matrixOverrides).length > 0) {
      manualCellsAdapt[p.id] = { ...p.userNotes.matrixOverrides };
    }
  }

  return [
    {
      id: `mt-adapt-${topicId}`,
      topicId,
      name: "Domain & Test-Time Adaptation",
      description: "Compare adaptation strategy, weather/shift robustness, batch size, and forgetting fixes.",
      columns: [
        { id: "backbone", label: "Backbone", hint: "encoder/architecture" },
        { id: "what_updates", label: "What Updates", hint: "BN/LN, prompts, LoRA, full weights" },
        { id: "datasets", label: "Datasets", hint: "Cityscapes, ACDC, ImageNet-C, etc." },
        { id: "weather_shift", label: "Weather Shift?", hint: "rain, fog, snow, night handling" },
        { id: "open_world", label: "Open-World?", hint: "handles unseen/unknown classes?" },
        { id: "batch_size", label: "Batch Size", hint: "online BS=1 vs batch" },
        { id: "failure_mode", label: "Main Failure / Gap", hint: "key limitation or collapse mode" },
      ],
      aiCells: aiCellsAdapt,
      manualCells: manualCellsAdapt,
      createdAt: now,
    },
    {
      id: `mt-openset-${topicId}`,
      topicId,
      name: "Open-Set & Anomaly Detection",
      description: "Compare OOD scoring mechanism, outlier supervision, road anomaly benchmarks, and FP control.",
      columns: [
        { id: "backbone", label: "Backbone / VFM", hint: "Mask2Former, DINOv2, CLIP, ResNet" },
        { id: "ood_mechanism", label: "OOD / Anomaly Mechanism", hint: "mask score, energy, contrastive, reconstruction" },
        { id: "outlier_data", label: "Needs Outlier Data?", hint: "COCO outlier exposure or zero-outlier" },
        { id: "benchmarks", label: "Open-World Benchmarks", hint: "SMIYC, RoadAnomaly, Fishyscapes, LostAndFound" },
        { id: "fp_control", label: "FP Suppression Trick", hint: "how false positives on road/edges are reduced" },
        { id: "closed_set_impact", label: "Closed-Set Impact", hint: "does mIoU on known classes drop?" },
        { id: "failure_mode", label: "Main Failure / Gap", hint: "weather sensitivity, tiny obstacles, etc." },
      ],
      aiCells: {},
      manualCells: {},
      createdAt: now,
    },
  ];
}

function defaultDatabase(): AppDatabase {
  const now = new Date().toISOString();
  const defaultTopic: TopicBoard = {
    id: "topic-ow-weather-tta",
    name: "Open-World Weather TTA",
    description:
      "Bridging adverse-weather continual TTA (Cityscapes -> ACDC, Waymo) with open-world road anomaly segmentation (SMIYC).",
    isPublic: false,
    shareToken: crypto.randomBytes(8).toString("hex"),
    createdAt: now,
  };
  return {
    topics: [defaultTopic],
    papers: [],
    pins: [],
    highlights: [],
    matrixTables: buildDefaultMatrixTables(defaultTopic.id, []),
    aiHistory: [],
    readingList: [],
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

function normalizeLoadedDatabase(parsed: Partial<AppDatabase> | null | undefined): {
  db: AppDatabase;
  migrated: boolean;
} {
  const fallback = defaultDatabase();
  const topics = parsed?.topics && parsed.topics.length > 0 ? parsed.topics : fallback.topics;
  const papers = parsed?.papers || [];
  let matrixTables = (parsed?.matrixTables || []).map((mt) => ({
    ...mt,
    aiCells: mt.aiCells || {},
    manualCells: mt.manualCells || {},
  }));
  let migrated = !parsed || !parsed.topics || parsed.topics.length === 0;
  for (const t of topics) {
    if (!matrixTables.some((mt) => mt.topicId === t.id)) {
      matrixTables = [...matrixTables, ...buildDefaultMatrixTables(t.id, papers)];
      migrated = true;
    }
  }
  return {
    db: {
      topics,
      papers,
      pins: parsed?.pins || [],
      highlights: parsed?.highlights || [],
      matrixTables,
      aiHistory: parsed?.aiHistory || [],
      readingList: parsed?.readingList || [],
    },
    migrated,
  };
}

export async function readDatabase(): Promise<AppDatabase> {
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) {
      return defaultDatabase();
    }
    const { data, error } = await session.supabase
      .from("user_workspaces")
      .select("db")
      .eq("user_id", session.user.id)
      .maybeSingle();

    if (!error && data?.db && typeof data.db === "object") {
      const { db, migrated } = normalizeLoadedDatabase(data.db as Partial<AppDatabase>);
      if (migrated) {
        await writeDatabase(db);
      }
      return db;
    }
    const fresh = defaultDatabase();
    await writeDatabase(fresh);
    return fresh;
  }

  await ensureDataDir();
  try {
    const raw = await fs.readFile(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppDatabase>;
    const { db, migrated } = normalizeLoadedDatabase(parsed);
    if (migrated) {
      await writeDatabase(db);
    }
    return db;
  } catch {
    const fresh = defaultDatabase();
    await writeDatabase(fresh);
    return fresh;
  }
}

export async function writeDatabase(db: AppDatabase): Promise<void> {
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) {
      throw new Error("Please sign in to save changes.");
    }
    const { error } = await session.supabase.from("user_workspaces").upsert(
      {
        user_id: session.user.id,
        db,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Supabase workspace save failed: ${error.message}`);
    }
    return;
  }

  await ensureDataDir();
  const tmp = `${DB_PATH}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf8");
  await fs.rename(tmp, DB_PATH);
}

async function readLocalSecrets(): Promise<LocalSecrets> {
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) return {};
    const { data } = await session.supabase
      .from("user_secrets")
      .select("encrypted_gemini_key, preferred_model")
      .eq("user_id", session.user.id)
      .maybeSingle();
    return {
      encryptedGeminiKey: data?.encrypted_gemini_key || undefined,
      preferredModel: data?.preferred_model || undefined,
    };
  }

  await ensureDataDir();
  try {
    const raw = await fs.readFile(SECRETS_PATH, "utf8");
    return JSON.parse(raw) as LocalSecrets;
  } catch {
    return {};
  }
}

async function writeLocalSecrets(secrets: LocalSecrets): Promise<void> {
  if (isSupabaseConfigured()) {
    const session = await getSupabaseUserSession();
    if (!session?.user) {
      throw new Error("Please sign in to save your API key.");
    }
    const { error } = await session.supabase.from("user_secrets").upsert(
      {
        user_id: session.user.id,
        encrypted_gemini_key: secrets.encryptedGeminiKey || null,
        preferred_model: secrets.preferredModel || DEFAULT_MODEL,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id" }
    );
    if (error) {
      throw new Error(`Supabase secret save failed: ${error.message}`);
    }
    return;
  }

  await ensureDataDir();
  await fs.writeFile(SECRETS_PATH, JSON.stringify(secrets, null, 2), "utf8");
}

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

function normalizeModel(raw?: string): string {
  if (!raw || raw === "gemini-2.5-flash" || raw === "gemini-2.5-flash-lite" || raw === "gemini-2.0-flash") {
    return DEFAULT_MODEL;
  }
  return raw;
}

export async function getResolvedGeminiKey(): Promise<{ key: string | null; model: string }> {
  const secrets = await readLocalSecrets();
  const model = normalizeModel(secrets.preferredModel || process.env.GEMINI_MODEL);
  if (secrets.encryptedGeminiKey) {
    const dec = decryptSecret(secrets.encryptedGeminiKey);
    if (dec) return { key: dec, model };
  }
  if (process.env.GEMINI_API_KEY) {
    return { key: process.env.GEMINI_API_KEY, model };
  }
  return { key: null, model };
}

export async function getAppSettings(): Promise<AppSettings> {
  const secrets = await readLocalSecrets();
  const userKey = secrets.encryptedGeminiKey ? decryptSecret(secrets.encryptedGeminiKey) : null;
  const serverKey = process.env.GEMINI_API_KEY || null;
  return {
    hasServerKey: Boolean(serverKey),
    hasSavedUserKey: Boolean(userKey),
    keyHint: userKey ? maskApiKey(userKey) : serverKey ? `${maskApiKey(serverKey)} (env)` : undefined,
    preferredModel: normalizeModel(secrets.preferredModel || process.env.GEMINI_MODEL),
    storageMode: isSupabaseConfigured() ? "supabase" : "local",
  };
}

export async function saveUserGeminiKey(apiKey: string | null, preferredModel?: string): Promise<AppSettings> {
  const current = await readLocalSecrets();
  const next: LocalSecrets = {
    ...current,
    ...(preferredModel ? { preferredModel } : {}),
  };
  if (apiKey === null) {
    delete next.encryptedGeminiKey;
  } else if (apiKey.trim().length > 0) {
    next.encryptedGeminiKey = encryptSecret(apiKey.trim());
  }
  await writeLocalSecrets(next);
  return getAppSettings();
}

export async function upsertPaper(paper: PaperRecord): Promise<PaperRecord> {
  const db = await readDatabase();
  const idx = db.papers.findIndex((p) => p.id === paper.id);
  if (idx >= 0) {
    db.papers[idx] = paper;
  } else {
    db.papers.unshift(paper);
  }
  await writeDatabase(db);
  return paper;
}

export async function deletePaper(paperId: string): Promise<void> {
  const db = await readDatabase();
  db.papers = db.papers.filter((p) => p.id !== paperId);
  db.pins = db.pins.filter((pin) => pin.paperId !== paperId);
  db.highlights = db.highlights.filter((h) => h.paperId !== paperId);
  await writeDatabase(db);
}

export async function createTopic(name: string, description: string): Promise<TopicBoard> {
  const db = await readDatabase();
  const topic: TopicBoard = {
    id: `topic-${crypto.randomBytes(4).toString("hex")}`,
    name: name.trim(),
    description: description.trim(),
    isPublic: false,
    shareToken: crypto.randomBytes(8).toString("hex"),
    createdAt: new Date().toISOString(),
  };
  db.topics.push(topic);
  db.matrixTables.push(...buildDefaultMatrixTables(topic.id, []));
  await writeDatabase(db);
  return topic;
}

export async function createMatrixTable(
  topicId: string,
  name: string,
  description: string,
  columns: MatrixColumnDef[],
  paperIds?: string[]
): Promise<MatrixTable> {
  const db = await readDatabase();
  const table: MatrixTable = {
    id: `mt-${crypto.randomBytes(4).toString("hex")}`,
    topicId,
    name: name.trim(),
    description: description.trim() || undefined,
    columns: columns.filter((c) => c.label.trim().length > 0),
    paperIds: paperIds && paperIds.length > 0 ? paperIds : undefined,
    aiCells: {},
    manualCells: {},
    createdAt: new Date().toISOString(),
  };
  db.matrixTables.push(table);
  await writeDatabase(db);
  return table;
}

export async function updateMatrixTable(
  tableId: string,
  updater: (t: MatrixTable) => MatrixTable
): Promise<MatrixTable | null> {
  const db = await readDatabase();
  const idx = db.matrixTables.findIndex((t) => t.id === tableId);
  if (idx < 0) return null;
  db.matrixTables[idx] = updater(db.matrixTables[idx]);
  await writeDatabase(db);
  return db.matrixTables[idx];
}

export async function deleteMatrixTable(tableId: string): Promise<void> {
  const db = await readDatabase();
  db.matrixTables = db.matrixTables.filter((t) => t.id !== tableId);
  await writeDatabase(db);
}

export async function addAIHistoryEntry(
  input: Omit<AIHistoryEntry, "id" | "createdAt">
): Promise<AIHistoryEntry> {
  const db = await readDatabase();
  const entry: AIHistoryEntry = {
    ...input,
    id: `hist-${crypto.randomBytes(5).toString("hex")}`,
    createdAt: new Date().toISOString(),
  };
  const nextAll = [entry, ...(db.aiHistory || [])];

  // Keep ALL starred entries + up to 50 most-recent unstarred entries per topic
  const unstarredCountByTopic = new Map<string, number>();
  db.aiHistory = nextAll.filter((h) => {
    if (h.starred) return true;
    const c = (unstarredCountByTopic.get(h.topicId) || 0) + 1;
    unstarredCountByTopic.set(h.topicId, c);
    return c <= 50;
  });

  await writeDatabase(db);
  return entry;
}

export async function toggleStarAIHistory(id: string, starred: boolean): Promise<AIHistoryEntry | null> {
  const db = await readDatabase();
  const idx = (db.aiHistory || []).findIndex((h) => h.id === id);
  if (idx < 0) return null;
  db.aiHistory[idx] = { ...db.aiHistory[idx], starred };
  await writeDatabase(db);
  return db.aiHistory[idx];
}

export async function deleteAIHistory(id: string): Promise<void> {
  const db = await readDatabase();
  db.aiHistory = (db.aiHistory || []).filter((h) => h.id !== id);
  await writeDatabase(db);
}

export async function addReadingListItem(
  input: Omit<ReadingListItem, "id" | "createdAt" | "status"> & { status?: "to-read" | "done" }
): Promise<ReadingListItem> {
  const db = await readDatabase();
  const list = db.readingList || [];
  const normTitle = input.title.toLowerCase().replace(/[^a-z0-9]/g, "");
  const existing = list.find(
    (item) =>
      item.topicId === input.topicId &&
      ((input.arxivId && item.arxivId === input.arxivId) ||
        (normTitle.length > 8 &&
          item.title.toLowerCase().replace(/[^a-z0-9]/g, "") === normTitle))
  );
  if (existing) {
    // Enrich existing item if new metadata (like arxivId) became available
    const merged: ReadingListItem = {
      ...existing,
      arxivId: existing.arxivId || input.arxivId,
      url: existing.url || input.url,
      venue: existing.venue || input.venue,
      citationCount: existing.citationCount ?? input.citationCount,
    };
    db.readingList = list.map((x) => (x.id === existing.id ? merged : x));
    await writeDatabase(db);
    return merged;
  }

  const item: ReadingListItem = {
    ...input,
    id: `rl-${crypto.randomBytes(5).toString("hex")}`,
    status: input.status || "to-read",
    createdAt: new Date().toISOString(),
  };
  db.readingList = [item, ...list];
  await writeDatabase(db);
  return item;
}

export async function updateReadingListItem(
  id: string,
  patch: Partial<Pick<ReadingListItem, "status" | "note" | "arxivId" | "url" | "venue" | "year" | "citationCount">>
): Promise<ReadingListItem | null> {
  const db = await readDatabase();
  const list = db.readingList || [];
  const idx = list.findIndex((x) => x.id === id);
  if (idx < 0) return null;
  list[idx] = { ...list[idx], ...patch };
  db.readingList = list;
  await writeDatabase(db);
  return list[idx];
}

export async function removeReadingListItem(id: string): Promise<void> {
  const db = await readDatabase();
  db.readingList = (db.readingList || []).filter((x) => x.id !== id);
  await writeDatabase(db);
}

export async function addPin(pinInput: Omit<PinItem, "id" | "createdAt" | "order">): Promise<PinItem> {
  const db = await readDatabase();
  const topicPins = db.pins.filter((p) => p.topicId === pinInput.topicId);
  // Prevent duplicate pin of the exact same sourceKey in the same topic
  if (pinInput.sourceKey) {
    const existing = topicPins.find((p) => p.sourceKey === pinInput.sourceKey);
    if (existing) return existing;
  }
  const maxOrder = topicPins.reduce((acc, p) => Math.max(acc, p.order), -1);
  const idx = topicPins.length;
  const col = idx % 2;
  const row = Math.floor(idx / 2);
  const pin: PinItem = {
    ...pinInput,
    id: `pin-${crypto.randomBytes(5).toString("hex")}`,
    createdAt: new Date().toISOString(),
    order: maxOrder + 1,
    x: pinInput.x ?? 20 + col * 430,
    y: pinInput.y ?? 20 + row * 380,
    width: pinInput.width ?? 400,
    height: pinInput.height ?? 340,
    zoom: pinInput.zoom ?? 1,
    zIndex: pinInput.zIndex ?? idx + 1,
  };
  db.pins.push(pin);
  await writeDatabase(db);
  return pin;
}

export async function updatePinLayout(
  pinId: string,
  patch: Partial<Pick<PinItem, "x" | "y" | "width" | "height" | "zoom" | "zIndex" | "title" | "content">>
): Promise<PinItem | null> {
  const db = await readDatabase();
  const idx = db.pins.findIndex((p) => p.id === pinId);
  if (idx < 0) return null;
  db.pins[idx] = { ...db.pins[idx], ...patch };
  await writeDatabase(db);
  return db.pins[idx];
}

export async function batchUpdatePins(
  updates: Array<{ id: string } & Partial<Pick<PinItem, "x" | "y" | "width" | "height" | "zoom" | "zIndex">>>
): Promise<PinItem[]> {
  const db = await readDatabase();
  const map = new Map(updates.map((u) => [u.id, u]));
  db.pins = db.pins.map((p) => (map.has(p.id) ? { ...p, ...map.get(p.id) } : p));
  await writeDatabase(db);
  return db.pins;
}

export async function removePin(pinId: string): Promise<void> {
  const db = await readDatabase();
  db.pins = db.pins.filter((p) => p.id !== pinId);
  await writeDatabase(db);
}

export async function reorderPins(orderedIds: string[]): Promise<PinItem[]> {
  const db = await readDatabase();
  const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
  db.pins = db.pins.map((pin) =>
    orderMap.has(pin.id) ? { ...pin, order: orderMap.get(pin.id)! } : pin
  );
  db.pins.sort((a, b) => a.order - b.order);
  await writeDatabase(db);
  return db.pins;
}

export async function addHighlight(
  input: Omit<UserHighlight, "id" | "createdAt">
): Promise<UserHighlight> {
  const db = await readDatabase();
  const hl: UserHighlight = {
    ...input,
    id: `hl-${crypto.randomBytes(5).toString("hex")}`,
    createdAt: new Date().toISOString(),
  };
  db.highlights.push(hl);
  await writeDatabase(db);
  return hl;
}
