import { describe, expect, it } from "vitest";

import { formatError } from "@/lib/utils";

describe("formatError", () => {
  it("uses the message from an Error", () => {
    expect(formatError(new Error("permission denied"))).toBe("permission denied");
  });

  it("returns unknown error for nullish input", () => {
    expect(formatError(null)).toBe("unknown error");
  });

  it("uses the message from a structured Supabase error", () => {
    expect(formatError({ code: "42501", message: "permission denied" })).toBe(
      "permission denied",
    );
  });
});
