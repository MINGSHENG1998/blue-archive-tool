import { filterStudents, isLimitedPickup, isReleased, type GameStudent, type RegionKey, type StudentFilters } from "@/services/gamedata";
import { countOwnedUnits, ownsUnit, unitEntry, type Roster, type UnitLike } from "@/services/userdata/roster";
import { asRecord } from "@/services/userdata/sanitize";
import { createJsonStore } from "@/services/userdata/storage";

export interface FileFilters extends StudentFilters {
  squads?: string[];
  owned?: "all" | "owned" | "missing";
  watched?: boolean;
  missingLimited?: boolean;
}

/**
 * List order, as in the game's own student list. Stars and weapon stars are
 * Sensei's roster grades (0 for a student not owned, so those sink in a
 * descending sort); "rarity" is the recruitment rarity every student has.
 */
export const STUDENT_SORT_KEYS = ["rarity", "stars", "weapon", "name", "recent"] as const;
export type StudentSortKey = (typeof STUDENT_SORT_KEYS)[number];

export interface StudentSort {
  key: StudentSortKey;
  descending: boolean;
}

/** The order the list always had: recruitment rarity, highest first, then name. */
export const DEFAULT_STUDENT_SORT: StudentSort = { key: "rarity", descending: true };

/** The direction a key starts in when picked: A→Z for names, highest first for the rest. */
export const defaultDirection = (key: StudentSortKey): boolean => key !== "name";

export function normalizeStudentSort(raw: unknown): StudentSort {
  const record = asRecord(raw);
  const key = STUDENT_SORT_KEYS.find(k => k === record?.key);
  if (!key) return DEFAULT_STUDENT_SORT;
  return { key, descending: typeof record?.descending === "boolean" ? record.descending : defaultDirection(key) };
}

export const studentSortStore = createJsonStore<StudentSort>("students:sort:v1", normalizeStudentSort, () => DEFAULT_STUDENT_SORT);

export function watchesUnit(ids: readonly number[], student: UnitLike): boolean {
  return ids.includes(student.Id) || (student.LinkedCharacterId !== undefined && ids.includes(student.LinkedCharacterId));
}

function sortValue(key: Exclude<StudentSortKey, "name">, student: GameStudent, roster: Roster): number {
  if (key === "rarity") return student.StarGrade;
  const entry = unitEntry(roster, student);
  if (!entry) return 0;
  // Weapon stars only exist at 5★, so student stars break weapon ties and the
  // reverse: 5★ UE3 > 5★ UE0 > 4★, and UE1 > a 5★ with no weapon > 4★.
  if (key === "stars") return entry.stars * 10 + (entry.ue ?? 0);
  if (key === "weapon") return (entry.ue ?? 0) * 10 + entry.stars;
  return entry.at;
}

export function selectStudentFiles(students: GameStudent[], filters: FileFilters, roster: Roster,
  watchlist: readonly number[], displayName: (student: GameStudent) => string = s => s.Name,
  sort: StudentSort = DEFAULT_STUDENT_SORT): GameStudent[] {
  const filtered = filterStudents(students, filters, displayName).filter(student => {
    const owned = ownsUnit(roster, student);
    if (filters.owned === "owned" && !owned) return false;
    if (filters.owned === "missing" && owned) return false;
    if (filters.watched && !watchesUnit(watchlist, student)) return false;
    if (filters.missingLimited && (owned || !isLimitedPickup(student, filters.region ?? "global"))) return false;
    return !filters.squads?.length || filters.squads.includes(student.SquadType);
  });
  const direction = sort.descending ? -1 : 1;
  const byName = (a: GameStudent, b: GameStudent) => displayName(a).localeCompare(displayName(b)) || a.Id - b.Id;
  if (sort.key === "name") return filtered.sort((a, b) => direction * byName(a, b));
  const key = sort.key;
  const values = new Map(filtered.map(student => [student.Id, sortValue(key, student, roster)]));
  // Ties always fall back to name A→Z, whichever way the key runs.
  return filtered.sort((a, b) => direction * (values.get(a.Id)! - values.get(b.Id)!) || byName(a, b));
}

export function collectionGroups(students: GameStudent[], roster: Roster, region?: RegionKey) {
  const pool = region ? students.filter(s => isReleased(s, region)) : students;
  const grouped = (keyOf: (s: GameStudent) => string) => {
    const groups = new Map<string, GameStudent[]>();
    for (const student of pool) {
      const key = keyOf(student);
      groups.set(key, [...(groups.get(key) ?? []), student]);
    }
    return [...groups].map(([key, members]) => ({ key, ...countOwnedUnits(roster, members) }));
  };
  return {
    overall: countOwnedUnits(roster, pool),
    schools: grouped(s => s.School).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key)),
    rarities: grouped(s => String(s.StarGrade)).sort((a, b) => Number(b.key) - Number(a.key)),
  };
}
