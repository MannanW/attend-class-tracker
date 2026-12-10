import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface RateEntry {
  readonly count: number;
  readonly windowStart: number;
}

const rateLimits = new Map<string, RateEntry>();
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

function checkRateLimit(userId: string): { readonly allowed: boolean; readonly remaining: number } {
  const now = Date.now();
  const entry = rateLimits.get(userId);
  if (entry === undefined || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    rateLimits.set(userId, { count: 1, windowStart: now });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1 };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0 };
  }
  entry.count += 1;
  return { allowed: true, remaining: RATE_LIMIT_MAX - entry.count };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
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
  if (supabaseUrl === undefined || supabaseAnonKey === undefined) {
    return jsonResponse({ error: "Server not configured." }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error !== null || user === null) {
    return jsonResponse({ error: "Invalid or expired session." }, 401);
  }

  const rate = checkRateLimit(user.id);
  if (!rate.allowed) {
    return jsonResponse({ error: "Rate limit exceeded. Try again later." }, 429);
  }

  const aiKey = Deno.env.get("PARSE_TIMETABLE_AI_KEY");
  if (aiKey === undefined || aiKey.length === 0) {
    return jsonResponse(
      { error: "Timetable parsing is not configured on the server. Use manual entry instead." },
      503,
    );
  }

  let imageBase64: string | null = null;
  const contentType = req.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const formData = await req.formData();
    const file = formData.get("image");
    if (file instanceof File) {
      const arrayBuffer = await file.arrayBuffer();
      imageBase64 = btoa(String.fromCharCode(...new Uint8Array(arrayBuffer)));
    }
  } else {
    const body = await req.json().catch(() => null);
    if (body && typeof body === "object" && typeof (body as { image_base64?: unknown }).image_base64 === "string") {
      imageBase64 = (body as { image_base64: string }).image_base64;
    }
  }
  if (imageBase64 === null) {
    return jsonResponse({ error: "No timetable image provided." }, 400);
  }

  // TODO: Call the AI/OCR API here using `aiKey` (kept server-side only).
  // The API must return JSON matching ParsedTimetableResultSchema:
  // { slots: [{ day, start_time, end_time, subject_code, subject_name, location, teachers[] }],
  //   subjects: [{ code, name, type, teachers[] }] }
  // Normalize dates to Asia/Kolkata YYYY-MM-DD before returning.
  //
  // Example provider call (replace with real implementation):
  // const aiResponse = await fetch("https://api.example.com/parse-timetable", {
  //   method: "POST",
  //   headers: { Authorization: "Bearer " + aiKey, "Content-Type": "application/json" },
  //   body: JSON.stringify({ image_base64 }),
  // });
  // const result = await aiResponse.json();

  return jsonResponse({
    error: "AI provider not wired. Set PARSE_TIMETABLE_AI_KEY and implement the provider call.",
    slots: [],
    subjects: [],
  }, 501);
});
