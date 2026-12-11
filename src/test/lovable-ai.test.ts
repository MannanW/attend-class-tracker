import { afterEach, describe, expect, it, vi } from "vitest";

import { parseDocumentWithLovable } from "../../supabase/functions/_shared/lovable-ai";

function request(): Promise<unknown> {
  return parseDocumentWithLovable({
    apiKey: "server-only-test-key",
    systemPrompt: "Extract data.",
    userPrompt: "Read this image.",
    attachment: { type: "image_url", image_url: { url: "data:image/jpeg;base64,abc" } },
    schemaName: "test_result",
    schema: { type: "object" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Lovable AI document parsing", () => {
  it("uses the server-side gateway and parses structured JSON", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response(JSON.stringify({
        choices: [{ message: { content: "{\"slots\":[],\"subjects\":[]}" } }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(request()).resolves.toEqual({ slots: [], subjects: [] });
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://ai.gateway.lovable.dev/v1/chat/completions");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer server-only-test-key" });
    expect(String(init?.body)).toContain("google/gemini-2.5-flash");
    expect(String(init?.body)).toContain("data:image/jpeg;base64,abc");
  });

  it("accepts fenced JSON but rejects malformed provider data", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: "```json\n{\"events\":[]}\n```" } }],
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        choices: [{ message: { content: "not-json" } }],
      }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(request()).resolves.toEqual({ events: [] });
    await expect(request()).rejects.toMatchObject({ status: 502 });
  });

  it("maps provider throttling to a retryable error", async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(new Response("rate limited", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(request()).rejects.toMatchObject({ status: 429 });
  });
});
