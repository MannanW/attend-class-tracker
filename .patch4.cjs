const fs=require("fs");
const p="supabase/functions/parse-timetable/index.ts";
const src=`import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const ENDPOINT = "parse-timetable";
const FILE_KIND = "image";
const AI_KEY_ENV = "AI_PARSE_TIMETABLE_KEY";
const NOT_CONFIGURED_MSG = "AI provider key not configured: set " + AI_KEY_ENV + " in Edge Function secrets.";
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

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

  // Per-user rate limit tracked in Postgres via the service role (server-side only).
  // Requires public.ai_rate_limits (apply via Lovable; see AGENTS.md).
  let rateCount: number | null = null;
  try {
    const windowStart = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS) * RATE_LIMIT_WINDOW_MS;
    const serviceClient = createClient(supabaseUrl, serviceRoleKey);
    const { data: existing } = await serviceClient
      .from("ai_rate_limits")
      .select("count")
      .eq("user_id", user.id)
      .eq("endpoint", ENDPOINT)
      .eq("window_start", windowStart)
      .maybeSingle();
    const current = existing?.count ?? 0;
    if (current >= RATE_LIMIT_MAX) {
      return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
    }
    const { error: rateError } = await serviceClient
      .from("ai_rate_limits")
      .upsert(
        { user_id: user.id, endpoint: ENDPOINT, window_start: windowStart, count: current + 1 },
        { onConflict: "user_id, endpoint, window_start" },
      );
    if (rateError !== null) {
      throw rateError;
    }
    rateCount = current + 1;
  } catch {
    return jsonResponse(
      { error: "Rate-limit tracking is not configured yet. Apply the ai_rate_limits migration via Lovable, then retry." },
      503,
    );
  }

  const aiKey = Deno.env.get(AI_KEY_ENV);
  if (aiKey === undefined || aiKey.length === 0) {
    return jsonResponse({ error: NOT_CONFIGURED_MSG }, 503);
  }

  let fileBase64: string | null = null;
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();
    const file = formData.get(FILE_KIND);
    if (file instanceof File) {
      const arrayBuffer = await file.arrayBuffer();
      fileBase64 = arrayBufferToBase64(arrayBuffer);
    }
  } else {
    const body = await req.json().catch(() => null);
    if (isRecord(body)) {
      fileBase64 = asString(body.image_base64);
    }
  }
  if (fileBase64 === null) {
    return jsonResponse({ error: "No " + FILE_KIND + " provided." }, 400);
  }

  return jsonResponse({
    error: "AI provider not wired. Set " + AI_KEY_ENV + " and implement the provider call.",
    slots: [],
    subjects: [],
  }, 501);
});
`;
fs.writeFileSync(p, src);
console.log("wrote " + p);
