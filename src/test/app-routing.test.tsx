import { QueryClient } from "@tanstack/react-query";
import { createRouter, rootRouteId } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";

import { routeTree } from "@/routeTree.gen";

describe("App routing", () => {
  it("matches all Phase 1-4 routes without falling back to root not-found", () => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });

    for (const pathname of [
      "/",
      "/auth",
      "/onboarding",
      "/attendance",
      "/subjects",
      "/timetable",
      "/calendar",
      "/audit",
      "/timetable-import",
      "/calendar-import",
      "/chat",
    ]) {
      const matches = router.matchRoutes(pathname);
      expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
    }
  });
});
