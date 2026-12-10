import { collection, getDoc, getDocs } from "firebase/firestore";

import {
  BannerFetchError,
  FETCH_TIMEOUT_MS,
  fetchBanners,
  readScheduleSnapshot,
} from "../fetch";

// A test run must never touch Firestore.
jest.mock("firebase/firestore", () => ({
  collection: jest.fn((_db: unknown, name: string) => ({ name })),
  doc: jest.fn((_db: unknown, ...path: string[]) => ({ path: path.join("/") })),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
}));
jest.mock("@/firebaseConfig", () => ({ db: {} }));

const mockGetDoc = getDoc as jest.Mock;
const mockGetDocs = getDocs as jest.Mock;

const noSnapshot = () =>
  mockGetDoc.mockResolvedValue({ exists: () => false, data: () => undefined });
const serveSnapshot = (data: unknown) =>
  mockGetDoc.mockResolvedValue({ exists: () => true, data: () => data });

const BANNER = {
  startDate: "2026-10-27",
  endDate: "2026-11-03",
  type: "New",
  characterIds: ["c1"],
  characters: [],
};

const snap = (docs: { id: string; data: unknown }[]) => ({
  docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
});

function serve(
  banners: { id: string; data: unknown }[],
  characters: { id: string; data: unknown }[] = [],
) {
  mockGetDocs.mockImplementation((ref: { name: string }) =>
    Promise.resolve(snap(ref.name === "banners" ? banners : characters)),
  );
}

describe("fetchBanners from the schedule snapshot", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it("reads the one snapshot doc and never the collections", async () => {
    serveSnapshot({
      format: 1,
      banners: [{ id: "b1", ...BANNER }],
      characters: [{ id: "c1", name: "Hikari", studentId: 10101, class: "Striker" }],
    });
    const banners = await fetchBanners();
    expect(mockGetDoc).toHaveBeenCalledTimes(1);
    expect(mockGetDocs).not.toHaveBeenCalled();
    expect(banners).toHaveLength(1);
    expect(banners[0].id).toBe("b1");
    expect(banners[0].characters[0]).toMatchObject({ id: "c1", name: "Hikari", cls: "striker" });
  });

  it.each([
    ["missing", undefined],
    ["another format", { format: 2, banners: [{ id: "b1", ...BANNER }], characters: [] }],
    ["empty", { format: 1, banners: [], characters: [] }],
    ["malformed", { format: 1, banners: "nope", characters: [] }],
  ])("falls back to the collections when the snapshot is %s", async (_label, data) => {
    if (data === undefined) noSnapshot();
    else serveSnapshot(data);
    serve([{ id: "b1", data: BANNER }], [{ id: "c1", data: { name: "Hikari" } }]);
    const banners = await fetchBanners();
    expect(mockGetDocs).toHaveBeenCalledTimes(2);
    expect(banners.map((b) => b.id)).toEqual(["b1"]);
  });

  it("drops snapshot entries without an id", () => {
    expect(
      readScheduleSnapshot({
        format: 1,
        banners: [{ id: "b1" }, { startDate: "x" }, null, { id: 7 }],
        characters: [],
      }),
    ).toEqual({ banners: [{ id: "b1", data: { id: "b1" } }], characters: [] });
  });

  it("wraps a failed snapshot read as a network error", async () => {
    mockGetDoc.mockRejectedValue(Object.assign(new Error("offline"), { code: "unavailable" }));
    const error = await fetchBanners().catch((e) => e);
    expect(error).toMatchObject({ code: "network", message: "unavailable" });
    expect(mockGetDocs).not.toHaveBeenCalled();
  });
});

describe("fetchBanners from the collections", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    noSnapshot();
  });

  it("reads both collections and joins characters on characterIds", async () => {
    serve(
      [
        {
          id: "b1",
          data: {
            startDate: "2026-10-27",
            endDate: "2026-11-03",
            type: "New",
            characterIds: ["c1"],
            characters: [],
          },
        },
      ],
      [{ id: "c1", data: { name: "Hikari", studentId: 10101, class: "Striker" } }],
    );
    const banners = await fetchBanners();
    expect(collection).toHaveBeenCalledWith({}, "banners");
    expect(collection).toHaveBeenCalledWith({}, "characters");
    expect(banners).toHaveLength(1);
    expect(banners[0].characters[0]).toMatchObject({
      id: "c1",
      name: "Hikari",
      studentId: 10101,
      cls: "striker",
    });
  });

  it("returns an empty schedule when the collection is empty", async () => {
    serve([]);
    await expect(fetchBanners()).resolves.toEqual([]);
  });

  it("skips a doc whose data() throws", async () => {
    mockGetDocs.mockImplementation((ref: { name: string }) =>
      Promise.resolve(
        ref.name === "banners"
          ? {
              docs: [
                {
                  id: "bad",
                  data: () => {
                    throw new Error("decode");
                  },
                },
                { id: "ok", data: () => ({ startDate: "2026-10-27", endDate: "2026-11-03" }) },
              ],
            }
          : { docs: "not an array" },
      ),
    );
    const banners = await fetchBanners();
    expect(banners.map((b) => b.id)).toEqual(["ok"]);
  });

  it("refuses a result where every doc is unreadable (schema drift), so the cache survives", async () => {
    serve([
      { id: "a", data: { start: "2026-10-27" } },
      { id: "b", data: null },
    ]);
    await expect(fetchBanners()).rejects.toMatchObject({ code: "schema" });
  });

  it("wraps a Firestore error with its code", async () => {
    mockGetDocs.mockRejectedValue(Object.assign(new Error("offline"), { code: "unavailable" }));
    const error = await fetchBanners().catch((e) => e);
    expect(error).toBeInstanceOf(BannerFetchError);
    expect(error).toMatchObject({ code: "network", message: "unavailable" });
  });

  it("gives up after FETCH_TIMEOUT_MS", async () => {
    jest.useFakeTimers();
    mockGetDocs.mockReturnValue(new Promise(() => {}));
    const pending = fetchBanners().catch((e) => e);
    jest.advanceTimersByTime(FETCH_TIMEOUT_MS + 1);
    const error = await pending;
    expect(error).toBeInstanceOf(BannerFetchError);
    expect(error.code).toBe("timeout");
  });
});
