import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";
import { LovableAiError, parseDocumentWithLovable } from "../_shared/lovable-ai.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ENDPOINT = "parse-timetable";
const FILE_KIND = "image";
const AI_KEY_ENV = "LOVABLE_API_KEY";
const NOT_CONFIGURED_MSG = "Lovable AI is not configured. Set " + AI_KEY_ENV + " in Edge Function secrets.";
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const MAX_BASE64_LENGTH = 14_000_000;

const RESPONSE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    slots: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          day: { type: "integer", minimum: 1, maximum: 5 },
          start_time: { type: "string" },
          end_time: { type: "string" },
          subject_code: { type: "string" },
          subject_name: { type: "string" },
          location: { type: "string" },
          teachers: { type: "array", items: { type: "string" } },
          recurrence: { type: "string", enum: ["every_week", "alternate"] },
          anchor_week_start: { type: ["string", "null"] },
          merged_periods: { type: "integer", minimum: 1 },
        },
        required: ["day", "start_time", "end_time", "subject_code", "subject_name", "location", "teachers", "recurrence", "anchor_week_start", "merged_periods"],
      },
    },
    subjects: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          code: { type: "string" },
          name: { type: "string" },
          type: { type: "string", enum: ["theory", "lab"] },
          teachers: { type: "array", items: { type: "string" } },
          counts_as: { type: "integer", minimum: 1 },
        },
        required: ["code", "name", "type", "teachers", "counts_as"],
      },
    },
  },
  required: ["slots", "subjects"],
};

const SYSTEM_PROMPT = `You extract weekly college timetables from screenshots. Return only data visible in the image; never invent classes.
Use Monday=1 through Friday=5 and 24-hour HH:mm times. Every end_time must be after start_time.
Merge consecutive periods for the same subject into one slot with its full start/end time and set merged_periods to the number of merged periods.
Use recurrence="alternate" only when the image explicitly marks alternate/biweekly classes; otherwise use "every_week". anchor_week_start must be a YYYY-MM-DD Monday when shown, otherwise null.
Use type="lab" for labs/practicals and "theory" otherwise. counts_as is 1 unless the image explicitly states another attendance weight.
Return each subject once in subjects and reference its exact code from slots. Use "" for an unreadable location and [] for unreadable teachers.`;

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
  let fileMimeType = "image/jpeg";
  const contentType = req.headers.get("content-type") ?? "";
  try {
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get(FILE_KIND);
      if (file instanceof File) {
        if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
          return jsonResponse({ error: "Unsupported image type. Use PNG, JPEG, or WebP." }, 415);
        }
        fileMimeType = file.type;
        const arrayBuffer = await file.arrayBuffer();
        fileBase64 = arrayBufferToBase64(arrayBuffer);
      }
    } else {
      const body = await req.json();
      if (isRecord(body)) {
        fileBase64 = asString(body.image_base64);
      }
    }
  } catch {
    return jsonResponse({ error: "Invalid upload body." }, 400);
  }
  if (fileBase64 === null || fileBase64.length === 0) {
    return jsonResponse({ error: "No " + FILE_KIND + " provided." }, 400);
  }
  if (fileBase64.length > MAX_BASE64_LENGTH) {
    return jsonResponse({ error: "Image is too large. Crop or downscale it, then retry." }, 413);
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
      userPrompt: "Extract the complete weekly timetable from this screenshot.",
      attachment: { type: "image_url", image_url: { url: `data:${fileMimeType};base64,${fileBase64}` } },
      schemaName: "weekly_timetable",
      schema: RESPONSE_SCHEMA,
    });
    return jsonResponse(parsed);
  } catch (error) {
    if (error instanceof LovableAiError) {
      return jsonResponse({ error: error.message, slots: [], subjects: [] }, error.status);
    }
    return jsonResponse({ error: "Timetable parsing failed. Retry or use manual entry.", slots: [], subjects: [] }, 500);
  }
});
