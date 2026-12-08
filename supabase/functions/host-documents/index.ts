import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { phoneAuthStatus, verifyPhoneSession } from "../_shared/phone-auth.ts";
import { detectFileType } from "../_shared/file-validation.ts";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const allowedTypes = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const maxDocumentSize = 10 * 1024 * 1024;

function errorMessage(error: unknown) {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string" && error.message.trim()) return error.message;
  return "Unable to upload the verification document.";
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return Response.json({ error: "POST required." }, { status: 405, headers: corsHeaders });
  try {
    const token = (request.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i)?.[1] || "";
    const identity = await verifyPhoneSession(token);
    const form = await request.formData(); const kind = form.get("kind"); const file = form.get("file");
    if (kind !== "aadhaar" && kind !== "pan")
      return Response.json({ error: "Choose an Aadhaar or PAN document to upload." }, { status: 400, headers: corsHeaders });
    if (!(file instanceof File))
      return Response.json({ error: "The selected document could not be read. Please choose it again." }, { status: 400, headers: corsHeaders });
    if (file.size > maxDocumentSize)
      return Response.json({ error: "This document is larger than 10 MB. Choose a smaller file." }, { status: 413, headers: corsHeaders });
    // Classify by content: phones often report an empty or generic MIME type.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const fileType = detectFileType(bytes);
    if (fileType === "image/heic")
      return Response.json({ error: "HEIC photos are not supported. Take a new photo or choose a JPG, PNG, or PDF." }, { status: 415, headers: corsHeaders });
    if (!fileType || !allowedTypes.has(fileType))
      return Response.json({ error: "Unsupported file type. Choose a JPG, PNG, WEBP, or PDF." }, { status: 415, headers: corsHeaders });
    const url = Deno.env.get("SUPABASE_URL"); const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEYS"); if (!url || !key) throw new Error("Document storage is not configured.");
    const admin = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: profile, error: profileError } = await admin.from("phone_profiles").select("gender").eq("phone", identity.phone).maybeSingle();
    if (profileError) throw profileError;
    if (profile?.gender !== "Female") return Response.json({ error: "Complete a Female Aasai Talk profile before uploading Host verification documents." }, { status: 403, headers: corsHeaders });
    const ext = fileType === "application/pdf" ? "pdf" : fileType === "image/jpeg" ? "jpg" : fileType.split("/")[1]; const path = `${identity.phone.replace(/\D/g, "")}/${kind}-${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await admin.storage.from("host-verification").upload(path, bytes, { contentType: fileType, upsert: false }); if (uploadError) throw uploadError;
    return Response.json({ path, name: file.name }, { headers: corsHeaders });
  } catch (error) { console.error("Host verification document upload failed:", error); return Response.json({ error: errorMessage(error) }, { status: phoneAuthStatus(error) ?? 500, headers: corsHeaders }); }
});
