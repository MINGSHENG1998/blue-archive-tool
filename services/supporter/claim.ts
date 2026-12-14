// Free license claim for people who tipped on a build that consumed tips.
// TEMPORARY: remove this file, components/home/SupporterClaimSheet.tsx and the
// claim* strings once Play Console shows the earlier buyers redeemed their codes.
//
// Those purchases are gone from their Google account, so a reinstall or a new
// phone would bring ads back. The fix is a Play promo code for tip_kopi_ice:
// redeemed, it becomes a kept license that every later launch restores.
//
// Codes live in Firestore `appConfig/supporterClaim` as `{ codes: string[] }`
// (one-time codes from Play Console > Promo codes). Only phones that need the
// claim ever read it. Each install starts at its own random code and moves to
// the next one on every tap, so two claimers rarely hit the same code, and a
// code that was already used is skipped by tapping again.

import { doc, getDoc } from "firebase/firestore";

import { db } from "@/firebaseConfig";
import { FETCH_TIMEOUT_MS, withTimeout } from "@/services/banners/fetch";
import { asRecord } from "@/services/userdata/sanitize";
import { readJson, writeJson } from "@/services/userdata/storage";

export const SUPPORTER_CLAIM_COLLECTION = "appConfig";
export const SUPPORTER_CLAIM_DOC = "supporterClaim";
export const CLAIM_STATE_KEY = "supporterClaim:v1";
export const SUPPORT_EMAIL = "chillandcodestudio@gmail.com";

const CODE_PATTERN = /^[A-Za-z0-9]{4,40}$/;

/** Valid, de-duplicated codes from the claim doc. Anything malformed is dropped. */
export function normalizeClaimCodes(data: unknown): string[] {
  const codes = asRecord(data)?.codes;
  if (!Array.isArray(codes)) return [];
  const valid = codes
    .filter((c): c is string => typeof c === "string")
    .map((c) => c.trim())
    .filter((c) => CODE_PATTERN.test(c));
  return [...new Set(valid)];
}

/** Codes to hand out, or [] when none are set or the read failed. */
export async function fetchClaimCodes(): Promise<string[]> {
  try {
    const snapshot = await withTimeout(
      getDoc(doc(db, SUPPORTER_CLAIM_COLLECTION, SUPPORTER_CLAIM_DOC)),
      FETCH_TIMEOUT_MS,
    );
    return snapshot.exists() ? normalizeClaimCodes(snapshot.data()) : [];
  } catch {
    return [];
  }
}

export interface ClaimState {
  /** Random per install, so claimers start on different codes. */
  seed: number;
  /** Codes handed out so far on this install. */
  attempts: number;
  /** The pop-up stays closed until this time (ms) after "Later". */
  snoozedUntil: number;
}

/** "Later" or closing the pop-up keeps it away for a day. */
export const CLAIM_SNOOZE_MS = 24 * 60 * 60 * 1000;

export function pickClaimCode(codes: readonly string[], state: Pick<ClaimState, "seed" | "attempts">): string | null {
  if (codes.length === 0) return null;
  return codes[(state.seed + state.attempts) % codes.length];
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export async function readClaimState(): Promise<ClaimState> {
  const result = await readJson(CLAIM_STATE_KEY);
  const record = result.kind === "value" ? asRecord(result.value) : null;
  return {
    seed: isCount(record?.seed) ? record.seed : Math.floor(Math.random() * 1_000_000),
    attempts: isCount(record?.attempts) ? record.attempts : 0,
    snoozedUntil: isCount(record?.snoozedUntil) ? record.snoozedUntil : 0,
  };
}

/** The code for this tap; the next tap gets the following one. */
export async function nextClaimCode(codes: readonly string[]): Promise<string | null> {
  const state = await readClaimState();
  const code = pickClaimCode(codes, state);
  if (code) await writeJson(CLAIM_STATE_KEY, { ...state, attempts: state.attempts + 1 });
  return code;
}

/** True while "Later" is still in effect. */
export async function isClaimSnoozed(now: number): Promise<boolean> {
  return (await readClaimState()).snoozedUntil > now;
}

export async function snoozeClaim(now: number): Promise<void> {
  const state = await readClaimState();
  await writeJson(CLAIM_STATE_KEY, { ...state, snoozedUntil: now + CLAIM_SNOOZE_MS });
}

/** Opens the Play Store redeem screen with the code filled in. */
export function redeemUrl(code: string): string {
  return `https://play.google.com/redeem?code=${encodeURIComponent(code)}`;
}

/** Fallback when no code is available: an email to the developer. */
export function claimEmailUrl(subject: string, body: string): string {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
