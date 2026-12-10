import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";

import { checkForPlayUpdate, updateAskedStore, updateToOffer } from "..";

describe("updateToOffer", () => {
  const available = { updateAvailable: true, storeVersion: "70", flexibleAllowed: true };

  it("offers a version that was never offered", () => {
    expect(updateToOffer(available, 0)).toBe(70);
    expect(updateToOffer(available, 69)).toBe(70);
  });

  it("offers each version once", () => {
    expect(updateToOffer(available, 70)).toBeNull();
    expect(updateToOffer({ ...available, storeVersion: "71" }, 70)).toBe(71);
  });

  it("says nothing without an update, mid-update, or when flexible is not allowed", () => {
    expect(updateToOffer({ updateAvailable: false }, 0)).toBeNull();
    expect(updateToOffer({ updateAvailable: true, updateInProgress: true }, 0)).toBeNull();
    expect(updateToOffer({ ...available, flexibleAllowed: false }, 0)).toBeNull();
    expect(updateToOffer(null, 0)).toBeNull();
  });

  it("ignores a version code it cannot read", () => {
    expect(updateToOffer({ ...available, storeVersion: "abc" }, 0)).toBeNull();
    expect(updateToOffer({ ...available, storeVersion: null }, 0)).toBeNull();
  });
});

describe("checkForPlayUpdate", () => {
  const dev = (global as { __DEV__?: boolean }).__DEV__;
  const os = Platform.OS;

  beforeEach(async () => {
    (global as { __DEV__?: boolean }).__DEV__ = false;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    await AsyncStorage.clear();
  });
  afterAll(() => {
    (global as { __DEV__?: boolean }).__DEV__ = dev;
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
  });

  const module = (info: object) => ({
    checkForUpdate: jest.fn().mockResolvedValue(info),
    startUpdate: jest.fn().mockResolvedValue(true),
  });

  it("shows Play's flexible card once per version", async () => {
    const updates = module({ updateAvailable: true, storeVersion: "70", flexibleAllowed: true });
    await checkForPlayUpdate(() => updates);
    expect(updates.startUpdate).toHaveBeenCalledWith(false);
    expect((await updateAskedStore.load()).value).toBe(70);

    await checkForPlayUpdate(() => updates);
    expect(updates.startUpdate).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the native module is missing or Play fails", async () => {
    await expect(checkForPlayUpdate(() => null)).resolves.toBeUndefined();
    const failing = { checkForUpdate: jest.fn().mockRejectedValue(new Error("not from Play")), startUpdate: jest.fn() };
    await expect(checkForPlayUpdate(() => failing)).resolves.toBeUndefined();
    expect(failing.startUpdate).not.toHaveBeenCalled();
  });

  it("stays quiet off Android", async () => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    const updates = module({ updateAvailable: true, storeVersion: "70" });
    await checkForPlayUpdate(() => updates);
    expect(updates.checkForUpdate).not.toHaveBeenCalled();
  });
});
