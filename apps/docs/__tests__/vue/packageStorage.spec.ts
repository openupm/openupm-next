import { describe, expect, it } from "vitest";

import {
  STORAGE_LIMIT_BYTES,
  formatDate,
  formatQuotaUsage,
  formatStorage,
  storageLevel,
  storagePercent,
  storageQuotaBytes,
  storageQuotaParts,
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

});

describe("formatQuotaUsage", () => {
  it("never reads as the full quota while just under it", () => {
    expect(formatQuotaUsage(4_999_999_999, STORAGE_LIMIT_BYTES)).toBe("4.9 GB");
    expect(formatQuotaUsage(9_970_000_000, 10_000_000_000)).toBe("9.9 GB");
  });

  it("keeps normal rounding away from the quota edge", () => {
    expect(formatQuotaUsage(2_040_000_000, STORAGE_LIMIT_BYTES)).toBe("2.0 GB");
    expect(formatQuotaUsage(6_000_000_000, STORAGE_LIMIT_BYTES)).toBe("6.0 GB");
  });
});

describe("storageQuotaBytes", () => {
  it("defaults to 5 GB", () => {
    expect(storageQuotaBytes()).toBe(STORAGE_LIMIT_BYTES);
    expect(storageQuotaBytes(null)).toBe(STORAGE_LIMIT_BYTES);
    expect(storageQuotaBytes({ storageBaseQuotaGb: 0 })).toBe(
      STORAGE_LIMIT_BYTES,
    );
    expect(storageQuotaBytes({ storageBaseQuotaGb: Number.NaN })).toBe(
      STORAGE_LIMIT_BYTES,
    );
  });

  it("honours a per-package base quota", () => {
    expect(storageQuotaBytes({ storageBaseQuotaGb: 10 })).toBe(10_000_000_000);
    expect(storageQuotaBytes({ storageBaseQuotaGb: 7.5 })).toBe(7_500_000_000);
  });

  it("adds approved sponsor units and caps them at the declaration", () => {
    expect(
      storageQuotaBytes({
        storageSponsors: [{ units: 2, approvedUnits: 2 }],
      }),
    ).toBe(STORAGE_LIMIT_BYTES + 10_000_000_000);
    expect(
      storageQuotaBytes({
        storageSponsors: [{ units: 1, approvedUnits: 3 }],
      }),
    ).toBe(STORAGE_LIMIT_BYTES + 5_000_000_000);
    expect(
      storageQuotaBytes({
        storageSponsors: [{ units: 1 }],
      }),
    ).toBe(STORAGE_LIMIT_BYTES);
  });

  it("splits the quota into base and sponsored parts", () => {
    expect(
      storageQuotaParts({
        storageBaseQuotaGb: 5,
        storageSponsors: [{ units: 2, approvedUnits: 2 }],
      }),
    ).toEqual({
      baseGb: 5,
      sponsoredGb: 10,
      totalBytes: 15_000_000_000,
    });
  });
});

describe("formatDate", () => {
  it("renders an ISO timestamp as a date", () => {
    expect(formatDate("2027-01-04T02:00:00.000Z")).toBe("2027-01-04");
  });

  it("returns an empty string for a missing or invalid date", () => {
    expect(formatDate(null)).toBe("");
    expect(formatDate("not-a-date")).toBe("");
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
