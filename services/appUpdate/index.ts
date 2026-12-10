// Tell Sensei when a newer version is on Google Play, through Play's own
// In-App Updates card (the flexible kind: Play shows the card in the phone's
// language and downloads in the background). Same rule as Nap Nap Kitty's
// AppUpdate: one look at Play's answer per launch, a few seconds after start,
// and each version is offered once — "No thanks" is not asked again until the
// next version ships.
//
// Costs nothing in Firestore: the answer comes from the Play Store app on the
// phone. Off Android, in development, for a copy not installed from Play, or
// when the native module is missing (Expo Go), it does nothing and never throws.

import { Platform } from "react-native";

import { createJsonStore } from "@/services/userdata/storage";

/** Wait this long after launch, so Play's card never covers the first paint. */
export const CHECK_DELAY_MS = 4000;

export interface PlayUpdateInfo {
  updateAvailable: boolean;
  updateInProgress?: boolean;
  /** Android: the available versionCode, as a string. */
  storeVersion?: string | null;
  flexibleAllowed?: boolean;
}

/**
 * The version code to offer now, or null. `askedCode` is the version code
 * last offered (0: none yet). An update already in progress is Play's to
 * finish; this never starts a second flow over it.
 */
export function updateToOffer(info: PlayUpdateInfo | null | undefined, askedCode: number): number | null {
  if (!info?.updateAvailable || info.updateInProgress || info.flexibleAllowed === false) return null;
  const code = Number(info.storeVersion);
  if (!Number.isSafeInteger(code) || code <= 0 || code <= askedCode) return null;
  return code;
}

const normalizeAsked = (raw: unknown): number =>
  typeof raw === "number" && Number.isSafeInteger(raw) && raw > 0 ? raw : 0;

export const updateAskedStore = createJsonStore<number>("appUpdate:asked:v1", normalizeAsked, () => 0);

interface InAppUpdatesModule {
  checkForUpdate(): Promise<PlayUpdateInfo>;
  startUpdate(isImmediate?: boolean): Promise<boolean>;
}

function loadModule(): InAppUpdatesModule | null {
  try {
    // Required lazily: importing it where the native module is absent throws.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-in-app-updates") as InAppUpdatesModule;
  } catch {
    return null;
  }
}

/** One check: ask Play, and show its card for a version not offered before. */
export async function checkForPlayUpdate(load: () => InAppUpdatesModule | null = loadModule): Promise<void> {
  if (Platform.OS !== "android" || __DEV__) return;
  try {
    const updates = load();
    if (!updates) return;
    const [info, asked] = await Promise.all([updates.checkForUpdate(), updateAskedStore.load()]);
    const code = updateToOffer(info, asked.value);
    if (code === null) return;
    // Marked before the card goes up: a crash or a kill mid-flow must not
    // turn into a card on every launch.
    if (asked.writable) await updateAskedStore.save(code);
    await updates.startUpdate(false);
  } catch {
    // Not installed from Play, no Play account, offline: nothing to say.
  }
}
