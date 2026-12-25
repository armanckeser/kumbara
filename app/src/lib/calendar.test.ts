import { describe, expect, it } from "vitest";
import { dayLabel } from "./calendar";

describe("dayLabel", () => {
  const today = "2026-03-02";
  it("names today and yesterday, across a month boundary", () => {
    expect(dayLabel("2026-03-02", today)).toBe("Today");
    expect(dayLabel("2026-03-01", today)).toBe("Yesterday");
    expect(dayLabel("2026-02-28", today)).toBe("Sat, Feb 28");
  });
  it("adds the year only for an earlier year", () => {
    expect(dayLabel("2025-12-31", today)).toBe("Dec 31, 2025");
  });
});
