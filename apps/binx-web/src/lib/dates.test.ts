import { afterEach, describe, expect, it, vi } from "vitest";

import { addDaysIso, localIsoDate } from "./dates";

describe("localIsoDate", () => {
  afterEach(() => vi.useRealTimers());

  it("uses the local calendar date, not the UTC one", () => {
    // 11:30pm local on Dec 18: in any zone west of UTC the UTC date is already the 19th.
    const lateEvening = new Date(2026, 11, 18, 23, 30);
    expect(localIsoDate(lateEvening)).toBe("2026-12-18");
  });

  it("just after local midnight is the new day", () => {
    // In any zone east of UTC, the UTC date is still the 18th.
    expect(localIsoDate(new Date(2026, 11, 19, 0, 15))).toBe("2026-12-19");
  });

  it("defaults to now", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2027, 0, 5, 9, 0));
    expect(localIsoDate()).toBe("2027-01-05");
  });
});

describe("addDaysIso", () => {
  it("adds days across a month and year end", () => {
    expect(addDaysIso("2026-12-18", 14)).toBe("2027-01-01");
  });

  it("handles leap years and negative offsets", () => {
    expect(addDaysIso("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDaysIso("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("is zero-safe", () => {
    expect(addDaysIso("2026-06-30", 0)).toBe("2026-06-30");
  });
});
