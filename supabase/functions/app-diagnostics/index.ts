import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { phoneAuthStatus, verifyPhoneSession } from "../_shared/phone-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const text = (value: unknown, max: number) =>
  typeof value === "string" ? value.slice(0, max) : "";

// Receives the crash report a phone saved the last time the app closed
// unexpectedly, so app crashes can be found and fixed.
Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return Response.json({ error: "POST required" }, { status: 405, headers: corsHeaders });
  try {
    const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (!token)
      return Response.json({ error: "Phone sign-in is required." }, { status: 401, headers: corsHeaders });
    const identity = await verifyPhoneSession(token);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !serviceKey)
      return Response.json({ error: "Diagnostics are not configured." }, { status: 503, headers: corsHeaders });
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const body = await request.json().catch(() => ({}));
    if (body.action !== "crash_report")
      return Response.json({ error: "Unsupported diagnostics action." }, { status: 400, headers: corsHeaders });
    const report = text(body.report, 60000);
    if (!report)
      return Response.json({ error: "The crash report is empty." }, { status: 400, headers: corsHeaders });
    const { error } = await admin.from("app_diagnostic_events").insert({
      kind: "crash",
      phone: identity.phone,
      platform: text(body.platform, 20),
      app_version: text(body.app_version, 40),
      build: text(body.build, 40),
      detail: { report },
    });
    if (error) throw error;
    return Response.json({ ok: true }, { headers: corsHeaders });
  } catch (error) {
    console.error("Diagnostics request failed:", error);
    const status = phoneAuthStatus(error);
    return Response.json(
      { error: status && error instanceof Error ? error.message : "Unable to save the report." },
      { status: status ?? 500, headers: corsHeaders },
    );
  }
});
