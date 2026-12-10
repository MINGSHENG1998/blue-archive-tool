import { DEFAULT_STUDENT_SORT, collectionGroups, defaultDirection, normalizeStudentSort, selectStudentFiles, type StudentSort } from "../view";
import type { GameStudent } from "@/services/gamedata/types";
import type { Roster } from "@/services/userdata/roster";

const student = (Id: number, patch: Partial<GameStudent> = {}): GameStudent => ({
  Id, Name: `Student ${Id}`, PathName: `${Id}`, BirthDay: "1/1", StarGrade: 3,
  School: "Gehenna", Club: "", SquadType: "Main", TacticRole: "", Position: "Back",
  WeaponType: "SR", BulletType: "Explosion", ArmorType: "LightArmor", FavorItemTags: [],
  FavorItemUniqueTags: [], SkillMaterial: [], SkillMaterialAmount: [], PotentialMaterial: 0,
  IsReleased: [true, true, true], IsLimited: [0, 0, 0], ...patch,
});
const roster: Roster = { "2": { stars: 5, at: 1 } };
const students = [student(1, { LinkedCharacterId: 2 }), student(2, { LinkedCharacterId: 1 }),
  student(3, { IsLimited: [1, 1, 1] }), student(4, { IsLimited: [2, 2, 2], SquadType: "Support" }),
  student(5, { IsLimited: [3, 3, 3], IsReleased: [true, false, true] })];

it("combines ownership, linked-form watch and squad facets with search", () => {
  expect(selectStudentFiles(students, { owned: "owned", watched: true, squads: ["Main"], query: "Student" }, roster, [2]).map(s => s.Id)).toEqual([1, 2]);
  expect(selectStudentFiles(students, { owned: "missing" }, roster, []).map(s => s.Id)).toEqual([3, 4, 5]);
});

it("missing-limited includes Unique and Fest only, respects server release", () => {
  expect(selectStudentFiles(students, { missingLimited: true, region: "global" }, roster, []).map(s => s.Id)).toEqual([3]);
});

describe("sorting", () => {
  const pool = [
    student(10, { Name: "Aru", StarGrade: 3 }),
    student(11, { Name: "Mutsuki", StarGrade: 2 }),
    student(12, { Name: "Haruka", StarGrade: 1 }),
    student(13, { Name: "Kayoko", StarGrade: 2 }),
    student(14, { Name: "Hina", StarGrade: 3 }),
  ];
  const grades: Roster = {
    "10": { stars: 5, ue: 1, at: 30 },
    "11": { stars: 5, at: 10 },
    "12": { stars: 4, at: 20 },
    "14": { stars: 5, ue: 3, at: 5 },
  };
  const order = (key: StudentSort["key"], descending = defaultDirection(key)) =>
    selectStudentFiles(pool, {}, grades, [], s => s.Name, { key, descending }).map(s => s.Name);

  it("defaults to recruitment rarity, then name", () => {
    expect(selectStudentFiles(pool, {}, grades, []).map(s => s.Name)).toEqual(["Aru", "Hina", "Kayoko", "Mutsuki", "Haruka"]);
    expect(order("rarity")).toEqual(["Aru", "Hina", "Kayoko", "Mutsuki", "Haruka"]);
  });

  it("sorts by student stars with weapon stars breaking ties; not owned last", () => {
    expect(order("stars")).toEqual(["Hina", "Aru", "Mutsuki", "Haruka", "Kayoko"]);
    expect(order("stars", false)).toEqual(["Kayoko", "Haruka", "Mutsuki", "Aru", "Hina"]);
  });

  it("sorts by unique weapon stars, student stars next", () => {
    expect(order("weapon")).toEqual(["Hina", "Aru", "Mutsuki", "Haruka", "Kayoko"]);
  });

  it("sorts by name either way", () => {
    expect(order("name")).toEqual(["Aru", "Haruka", "Hina", "Kayoko", "Mutsuki"]);
    expect(order("name", true)).toEqual(["Mutsuki", "Kayoko", "Hina", "Haruka", "Aru"]);
  });

  it("sorts by most recently updated grade", () => {
    expect(order("recent")).toEqual(["Aru", "Haruka", "Mutsuki", "Hina", "Kayoko"]);
  });

  it("reads a linked form's grade for either id", () => {
    const linked = [student(1, { Name: "B", LinkedCharacterId: 2 }), student(3, { Name: "A" })];
    expect(selectStudentFiles(linked, {}, { "2": { stars: 5, at: 1 } }, [], s => s.Name, { key: "stars", descending: true })
      .map(s => s.Id)).toEqual([1, 3]);
  });

  it("restores a stored sort, falling back on anything unknown", () => {
    expect(normalizeStudentSort({ key: "weapon", descending: false })).toEqual({ key: "weapon", descending: false });
    expect(normalizeStudentSort({ key: "name" })).toEqual({ key: "name", descending: false });
    expect(normalizeStudentSort({ key: "level", descending: true })).toEqual(DEFAULT_STUDENT_SORT);
    expect(normalizeStudentSort(null)).toEqual(DEFAULT_STUDENT_SORT);
  });
});

it("counts linked forms once in overall, school and rarity collections", () => {
  const stats = collectionGroups(students, roster, "global");
  expect(stats.overall).toEqual({ owned: 1, total: 3 });
  expect(stats.schools).toEqual([{ key: "Gehenna", owned: 1, total: 3 }]);
  expect(stats.rarities).toEqual([{ key: "3", owned: 1, total: 3 }]);
});
