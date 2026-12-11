import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";
import { LovableAiError, parseDocumentWithLovable } from "../_shared/lovable-ai.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ENDPOINT = "parse-calendar-pdf";
const FILE_KIND = "pdf";
const AI_KEY_ENV = "LOVABLE_API_KEY";
const NOT_CONFIGURED_MSG = "Lovable AI is not configured. Set " + AI_KEY_ENV + " in Edge Function secrets.";
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_BASE64_LENGTH = 14_000_000;

const RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    events: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          type: { type: "string", enum: ["holiday", "break", "exam", "event"] },
          title: { type: "string" },
          start_date: { type: "string" },
          end_date: { type: ["string", "null"] },
          end_tbd: { type: "boolean" },
          suppress_classes: { type: "boolean" },
          scope: { type: "string", enum: ["full_period", "single_day", "single_slot"] },
          scope_target: {
            type: ["object", "null"],
            additionalProperties: false,
            properties: {
              date: { type: "string" },
              subject_codes: { type: "array", items: { type: "string" } },
              start_time: { type: "string" },
              end_time: { type: "string" },
            },
          },
        },
        required: ["type", "title", "start_date", "end_date", "end_tbd", "suppress_classes", "scope", "scope_target"],
      },
    },
  },
  required: ["events"],
};

const SYSTEM_PROMPT = `You extract academic calendar events from PDF documents. Return only events supported by the document; never invent dates or exam scopes.
All dates must be Asia/Kolkata calendar dates in YYYY-MM-DD format, using the year printed in the document.
Use full_period for holidays, breaks, or exam periods spanning multiple days; single_day when all classes are affected on one date; and single_slot only for a specific subject or time slot on one date.
end_date is null when the end is not stated, and end_tbd is true only when the document explicitly leaves the end open. An open-ended full_period exam must have suppress_classes=true.
For full_period, scope_target=null. For single_day, scope_target.date=start_date. For single_slot, include relevant subject_codes and/or a 24-hour HH:mm start_time/end_time range.
Set suppress_classes=false for informational events that do not cancel classes.`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.slice(i, i + 8192));
  }
  return btoa(binary);
}

serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const authHeader = req.headers.get("Authorization");
  if (authHeader === null) {
    return jsonResponse({ error: "Missing authorization header." }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (supabaseUrl === undefined || supabaseAnonKey === undefined || serviceRoleKey === undefined) {
    return jsonResponse({ error: "Server not configured." }, 500);
  }

  // Verify the caller's session with the anon key (JWT).
  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error !== null || user === null) {
    return jsonResponse({ error: "Invalid or expired session." }, 401);
  }

  const aiKey = Deno.env.get(AI_KEY_ENV);
  if (aiKey === undefined || aiKey.length === 0) {
    return jsonResponse({ error: NOT_CONFIGURED_MSG }, 503);
  }

  let fileBase64: string | null = null;
  const contentType = req.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get(FILE_KIND);
      if (file instanceof File) {
        if (file.type !== "application/pdf") {
          return jsonResponse({ error: "Unsupported file type. Upload a PDF." }, 415);
        }
        const arrayBuffer = await file.arrayBuffer();
        fileBase64 = arrayBufferToBase64(arrayBuffer);
      }
    } else {
      const body = await req.json();
      if (isRecord(body)) {
        fileBase64 = asString(body.pdf_base64);
      }
    }
  } catch {
    return jsonResponse({ error: "Invalid upload body." }, 400);
  }
  if (fileBase64 === null || fileBase64.length === 0) {
    return jsonResponse({ error: "No " + FILE_KIND + " provided." }, 400);
  }
  if (fileBase64.length > MAX_BASE64_LENGTH) {
    return jsonResponse({ error: "PDF is too large (max 10 MB)." }, 413);
  }
  try {
    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: allowed, error: rateError } = await serviceClient.rpc("consume_ai_rate_limit", {
      p_user_id: user.id,
      p_endpoint: ENDPOINT,
      p_window_start: Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS,
      p_max: RATE_LIMIT_MAX,
    });
    if (rateError !== null) { throw rateError; }
    if (allowed !== true) {
      return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
    }
  } catch {
    return jsonResponse(
      { error: "Rate-limit tracking is not configured yet. Apply the ai_rate_limits SQL via Lovable, then retry." },
      503,
    );
  }
  try {
    const parsed = await parseDocumentWithLovable({
      apiKey: aiKey,
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: "Extract every academic calendar event from this PDF.",
      attachment: { type: "file", file: { filename: "academic-calendar.pdf", file_data: `data:application/pdf;base64,${fileBase64}` } },
      schemaName: "academic_calendar",
      schema: RESPONSE_SCHEMA,
    });
    return jsonResponse(parsed);
  } catch (error) {
    if (error instanceof LovableAiError) {
      return jsonResponse({ error: error.message, events: [] }, error.status);
    }
    return jsonResponse({ error: "Calendar parsing failed. Retry or use manual entry.", events: [] }, 500);
  }
});
