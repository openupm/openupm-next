import { describe, expect, it } from "vitest";

import {
  STORAGE_LIMIT_BYTES,
  formatStorage,
  storageLevel,
  storagePercent,
} from "../../docs/.vuepress/components/package-storage";

describe("formatStorage", () => {
  it("shows gigabytes with one decimal", () => {
    expect(formatStorage(1_396_000_000)).toBe("1.4 GB");
  });

  it("shows megabytes below one gigabyte", () => {
    expect(formatStorage(52_400_000)).toBe("52 MB");
  });

  it("shows kilobytes for tiny packages", () => {
    expect(formatStorage(42_000)).toBe("42 KB");
  });

  it("never reads as the full limit while just under it", () => {
    expect(formatStorage(4_999_999_999)).toBe("4.9 GB");
  });
});

describe("storagePercent", () => {
  it("returns the rounded share of the limit", () => {
    expect(storagePercent(2_500_000_000)).toBe(50);
    expect(storagePercent(STORAGE_LIMIT_BYTES)).toBe(100);
  });

  it("clamps above the limit", () => {
    expect(storagePercent(STORAGE_LIMIT_BYTES * 2)).toBe(100);
  });

  it("does not round up to the over state while under the limit", () => {
    expect(storagePercent(STORAGE_LIMIT_BYTES - 1)).toBe(99);
  });

  it("returns zero for missing or invalid input", () => {
    expect(storagePercent(0)).toBe(0);
    expect(storagePercent(-1)).toBe(0);
    expect(storagePercent(Number.NaN)).toBe(0);
  });
});

describe("storageLevel", () => {
  it("is ok below 80 percent", () => {
    expect(storageLevel(79)).toBe("ok");
  });

  it("warns from 80 percent", () => {
    expect(storageLevel(80)).toBe("warn");
    expect(storageLevel(99)).toBe("warn");
  });

  it("is over at 100 percent", () => {
    expect(storageLevel(100)).toBe("over");
  });
});
