const GATEWAY_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
const MODEL = "google/gemini-2.5-flash";

export type LovableContentPart =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "image_url"; readonly image_url: { readonly url: string } }
  | { readonly type: "file"; readonly file: { readonly filename: string; readonly file_data: string } };

export class LovableAiError extends Error {
  public readonly status: number;

  public constructor(message: string, status: number) {
    super(message);
    this.name = "LovableAiError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function completionText(payload: unknown): string | null {
  if (!isRecord(payload) || !Array.isArray(payload["choices"])) {
    return null;
  }
  const choice = payload["choices"][0];
  if (!isRecord(choice) || !isRecord(choice["message"])) {
    return null;
  }
  const content = choice["message"]["content"];
  return typeof content === "string" ? content : null;
}

function parseJsonContent(content: string): unknown {
  const cleaned = content.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  return JSON.parse(cleaned);
}

type LovableRequestOptions = {
  readonly apiKey: string;
  readonly systemPrompt: string;
  readonly userPrompt: string;
};

async function requestLovableJson(options: LovableRequestOptions & {
  readonly content: ReadonlyArray<LovableContentPart>;
  readonly responseFormat: Readonly<Record<string, unknown>>;
}): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(GATEWAY_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: "system", content: options.systemPrompt }, { role: "user", content: options.content }],
        response_format: options.responseFormat,
      }),
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new LovableAiError("AI parsing is temporarily unavailable. Retry or use manual entry.", 503);
  }
  if (!response.ok) {
    if (response.status === 402) {
      throw new LovableAiError("AI parsing credits are exhausted. Use manual entry or try again later.", 402);
    }
    if (response.status === 429) {
      throw new LovableAiError("AI parsing is busy. Retry in a moment.", 429);
    }
    throw new LovableAiError("The AI provider could not parse this file. Retry or use manual entry.", 502);
  }
  const payload: unknown = await response.json().catch(() => null);
  const content = completionText(payload);
  if (content === null) {
    throw new LovableAiError("The AI provider returned an empty response. Retry or use manual entry.", 502);
  }
  try {
    return parseJsonContent(content);
  } catch {
    throw new LovableAiError("The AI provider returned invalid data. Retry or use manual entry.", 502);
  }
}

export function parseDocumentWithLovable(options: LovableRequestOptions & {
  readonly attachment: LovableContentPart;
  readonly schemaName: string;
  readonly schema: Readonly<Record<string, unknown>>;
}): Promise<unknown> {
  return requestLovableJson({
    ...options,
    content: [{ type: "text", text: options.userPrompt }, options.attachment],
    responseFormat: {
      type: "json_schema",
      json_schema: { name: options.schemaName, strict: true, schema: options.schema },
    },
  });
}

export function parseTextWithLovable(options: LovableRequestOptions): Promise<unknown> {
  return requestLovableJson({
    ...options,
    content: [{ type: "text", text: options.userPrompt }],
    responseFormat: { type: "json_object" },
  });
}
