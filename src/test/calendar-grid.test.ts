import { describe, expect, it } from "vitest";

import { buildGrid, nextMonth, prevMonth } from "@/routes/_app/calendar";

describe("Calendar month grid", () => {
  it("builds a valid Monday-based grid from a date-first month", () => {
    const grid = buildGrid("2026-12-01");
    expect(grid).toHaveLength(42);
    expect(grid[0]).toBe("2026-11-30");
    expect(grid[41]).toBe("2027-01-10");
    expect(grid).toContain("2026-12-01");
  });

  it("navigates across months and years without malformed dates", () => {
    expect(prevMonth("2026-12-01")).toBe("2026-11-01");
    expect(nextMonth("2026-12-01")).toBe("2027-01-01");
    expect(buildGrid(prevMonth("2026-12-01"))).toContain("2026-11-01");
    expect(buildGrid(nextMonth("2026-12-01"))).toContain("2027-01-01");
  });
});
