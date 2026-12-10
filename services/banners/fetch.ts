// The Firestore read. Read-only — the app never writes Firestore.
//
// First choice is `schedule/current`: one doc the backoffice republishes after
// every banner/character write, holding the banner docs and the character docs
// they reference. One read instead of one per doc in both collections (~180
// and growing), which is what Firestore bills. When that doc is missing or
// unusable the app reads the `banners` and `characters` collections as it
// always has, joined on characterIds (see normalize.ts); shipped versions keep
// doing only that.
//
// This is the one place in services/banners that does IO and the one place
// that throws. Callers (the provider) turn a throw into "keep the cache".

import { collection, doc, getDoc, getDocs } from "firebase/firestore";

import { db } from "@/firebaseConfig";
import { asRecord, asText } from "@/services/userdata/sanitize";

import { normalizeBanners } from "./normalize";
import type { Banner, RawDoc } from "./types";

export const SCHEDULE_COLLECTION = "schedule";
export const SCHEDULE_DOC = "current";
/** Snapshot formats this build understands. A newer one falls back to the collections. */
const SCHEDULE_FORMAT = 1;

/**
 * Upper bound on one fetch. The Firestore SDK can sit on a request for a long
 * time before deciding it is offline; past this the UI should stop showing a
 * spinner and offer a retry.
 */
export const FETCH_TIMEOUT_MS = 20_000;

export type BannerFetchErrorCode = "timeout" | "network" | "schema";

export class BannerFetchError extends Error {
  readonly code: BannerFetchErrorCode;
  constructor(code: BannerFetchErrorCode, message?: string) {
    super(message ?? code);
    this.name = "BannerFetchError";
    this.code = code;
  }
}

/** Reject with a "timeout" BannerFetchError if `promise` takes longer than `ms`. */
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BannerFetchError("timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Snapshot docs → RawDoc[], tolerating a snapshot or doc that misbehaves. */
function toRawDocs(snapshot: unknown): RawDoc[] {
  const docs = (snapshot as { docs?: unknown } | null)?.docs;
  if (!Array.isArray(docs)) return [];
  const out: RawDoc[] = [];
  for (const doc of docs) {
    const id = (doc as { id?: unknown } | null)?.id;
    if (typeof id !== "string") continue;
    let data: unknown;
    try {
      data = (doc as { data(): unknown }).data();
    } catch {
      data = undefined;
    }
    out.push({ id, data });
  }
  return out;
}

interface BannerDocs {
  banners: RawDoc[];
  characters: RawDoc[];
}

function toFetchError(error: unknown): BannerFetchError {
  if (error instanceof BannerFetchError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return new BannerFetchError(
    "network",
    typeof code === "string" ? code : String(error),
  );
}

/** `[{ id, ...fields }]` → RawDoc[]; entries without a string id are dropped. */
function snapshotDocs(raw: unknown): RawDoc[] | null {
  if (!Array.isArray(raw)) return null;
  const out: RawDoc[] = [];
  for (const entry of raw) {
    const record = asRecord(entry);
    const id = asText(record?.id, 200);
    if (record && id) out.push({ id, data: record });
  }
  return out;
}

/**
 * The docs inside a `schedule/current` snapshot, or null when the snapshot
 * cannot stand in for the collections: absent, another format, or without a
 * single banner (an empty schedule is never published on purpose).
 */
export function readScheduleSnapshot(raw: unknown): BannerDocs | null {
  const record = asRecord(raw);
  if (!record || record.format !== SCHEDULE_FORMAT) return null;
  const banners = snapshotDocs(record.banners);
  const characters = snapshotDocs(record.characters);
  if (!banners || banners.length === 0 || !characters) return null;
  return { banners, characters };
}

async function fetchSnapshot(): Promise<BannerDocs | null> {
  const snapshot = await getDoc(doc(db, SCHEDULE_COLLECTION, SCHEDULE_DOC));
  if (!snapshot.exists()) return null;
  let data: unknown;
  try {
    data = snapshot.data();
  } catch {
    return null;
  }
  return readScheduleSnapshot(data);
}

async function fetchCollections(): Promise<BannerDocs> {
  const [banners, characters] = await Promise.all([
    getDocs(collection(db, "banners")),
    getDocs(collection(db, "characters")),
  ]);
  return { banners: toRawDocs(banners), characters: toRawDocs(characters) };
}

export async function fetchBannerDocs(): Promise<BannerDocs> {
  try {
    return await withTimeout(
      (async () => (await fetchSnapshot()) ?? (await fetchCollections()))(),
      FETCH_TIMEOUT_MS,
    );
  } catch (error) {
    throw toFetchError(error);
  }
}

/**
 * Fetch and normalize the whole schedule (ended banners included).
 *
 * A collection that has docs but yields not one usable banner is treated as
 * a failure, not as "the schedule is empty": that is what a backoffice schema
 * mistake looks like, and accepting it would overwrite every user's good
 * offline copy with nothing.
 */
export async function fetchBanners(): Promise<Banner[]> {
  const docs = await fetchBannerDocs();
  const banners = normalizeBanners(docs.banners, docs.characters);
  if (docs.banners.length > 0 && banners.length === 0) {
    throw new BannerFetchError(
      "schema",
      `none of ${docs.banners.length} banner docs could be read`,
    );
  }
  return banners;
}
