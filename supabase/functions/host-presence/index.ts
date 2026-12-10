import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { phoneAuthStatus, verifyPhoneSession } from "../_shared/phone-auth.ts";
import { notifyHostOnlineFollowers } from "../_shared/host-online-alerts.ts";

// A Host counts as "just came online" after this long without a heartbeat.
const CAME_ONLINE_GAP_MS = 10 * 60 * 1000;
// deno-lint-ignore no-explicit-any
const alertFollowers = async (admin: any, hostPhone: string) => {
  try {
    await notifyHostOnlineFollowers(admin, hostPhone);
  } catch (error) {
    console.error("Unable to send Host online alerts:", error instanceof Error ? error.message : error);
  }
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return Response.json({ error: "POST required" }, { status: 405, headers: corsHeaders });

  try {
    const authorization = request.headers.get("authorization") || "";
    const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
    if (!token)
      return Response.json({ error: "Phone sign-in is required." }, { status: 401, headers: corsHeaders });
    const identity = await verifyPhoneSession(token);
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !serviceKey)
      return Response.json({ error: "Presence service is not configured." }, { status: 503, headers: corsHeaders });

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const body = await request.json().catch(() => ({}));
    const action = typeof body.action === "string" ? body.action : "heartbeat";

    if (action === "heartbeat" || action === "member-heartbeat") {
      const { data: profile, error: profileError } = await admin
        .from("phone_profiles")
        .select("gender")
        .eq("phone", identity.phone)
        .maybeSingle();
      if (profileError) throw profileError;
      if (profile?.gender === "Male") {
        const { data: lastSeenAt, error: presenceError } = await admin.rpc(
          "record_phone_member_heartbeat",
          { input_member_phone: identity.phone },
        );
        if (presenceError) throw presenceError;
        return Response.json({
          ok: true,
          tracked: true,
          member_type: "male_user",
          last_seen_at: lastSeenAt,
        }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      }
      if (profile?.gender === "Female") {
        const { data: host, error: hostError } = await admin
          .from("host_applications")
          .select("phone")
          .eq("phone", identity.phone)
          .eq("status", "approved")
          .maybeSingle();
        if (hostError) throw hostError;
        if (!host)
          return Response.json({
            ok: true,
            tracked: false,
            member_type: "female_member",
          }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
        const { data: before } = await admin
          .from("phone_host_presence")
          .select("last_seen_at")
          .eq("host_phone", identity.phone)
          .maybeSingle();
        const { error: presenceError } = await admin.rpc(
          "record_phone_host_heartbeat",
          { input_host_phone: identity.phone },
        );
        if (presenceError) throw presenceError;
        const previousSeen = before?.last_seen_at ? Date.parse(before.last_seen_at) : 0;
        if (!previousSeen || Date.now() - previousSeen > CAME_ONLINE_GAP_MS)
          await alertFollowers(admin, identity.phone);
        const { data: presence, error: readError } = await admin
          .from("phone_host_presence")
          .select("last_seen_at")
          .eq("host_phone", identity.phone)
          .single();
        if (readError) throw readError;
        return Response.json({
          ok: true,
          tracked: true,
          member_type: "host",
          last_seen_at: presence.last_seen_at,
        }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      }
      if (!profile)
        return Response.json({ error: "Complete your profile before online status can be tracked." }, { status: 409, headers: corsHeaders });
      return Response.json({ error: "This account cannot be tracked as an online Host or male member." }, { status: 409, headers: corsHeaders });
    }

    if (action === "call-received") {
      if (typeof body.call_id !== "string" || !/^[0-9a-f-]{36}$/i.test(body.call_id))
        return Response.json({ error: "Invalid call invitation." }, { status: 400, headers: corsHeaders });
      const { data, error } = await admin.rpc("acknowledge_phone_host_call", {
        input_host_phone: identity.phone, input_call_id: body.call_id,
      });
      if (error) throw error;
      return Response.json({ received: data === true }, { headers: corsHeaders });
    }

    const { data: host, error: hostError } = await admin
      .from("host_applications")
      .select("phone,application_profile")
      .eq("phone", identity.phone)
      .eq("status", "approved")
      .maybeSingle();
    if (hostError) throw hostError;
    if (!host && action === "logout")
      return Response.json({ ok: true }, { headers: corsHeaders });
    if (!host)
      return Response.json({ error: "An approved Host account is required." }, { status: 403, headers: corsHeaders });

    if (action === "settings") {
      const [{ data: settings, error }, { data: phoneChange, error: phoneChangeError }] = await Promise.all([
        admin
          .from("phone_host_presence")
          .select("accepting_calls,show_last_seen,accepting_audio_calls,accepting_video_calls")
          .eq("host_phone", identity.phone)
          .maybeSingle(),
        admin
          .from("admin_host_phone_change_requests")
          .select("new_phone,expires_at")
          .eq("host_phone", identity.phone)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .maybeSingle(),
      ]);
      if (error || phoneChangeError) throw error || phoneChangeError;
      const applicationProfile =
        host.application_profile &&
        typeof host.application_profile === "object" &&
        !Array.isArray(host.application_profile)
          ? host.application_profile as Record<string, unknown>
          : {};
      return Response.json({
        accepting_calls: settings?.accepting_calls ?? false,
        show_last_seen: settings?.show_last_seen ?? true,
        accepting_audio_calls: settings?.accepting_audio_calls ?? true,
        accepting_video_calls: settings?.accepting_video_calls ?? true,
        audio_capable:
          applicationProfile.audio === true || applicationProfile.audio === "true",
        video_capable:
          applicationProfile.video === true || applicationProfile.video === "true",
        pending_phone_change: phoneChange
          ? { new_phone: phoneChange.new_phone, expires_at: phoneChange.expires_at }
          : null,
      }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    if (action === "phone-change-ready") {
      const newPhone = typeof body.new_phone === "string" ? body.new_phone.trim() : "";
      if (!/^\+91\d{10}$/.test(newPhone))
        return Response.json({ error: "Enter a valid Indian mobile number." }, { status: 400, headers: corsHeaders });
      const { data: request, error } = await admin
        .from("admin_host_phone_change_requests")
        .select("new_phone,expires_at")
        .eq("host_phone", identity.phone)
        .eq("new_phone", newPhone)
        .eq("status", "pending")
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      if (error) throw error;
      if (!request)
        return Response.json({ error: "There is no active admin request for this phone number." }, { status: 403, headers: corsHeaders });
      const { data: existingIdentity, error: identityError } = await admin
        .from("phone_identities")
        .select("phone")
        .eq("phone", newPhone)
        .maybeSingle();
      if (identityError) throw identityError;
      if (existingIdentity)
        return Response.json({ error: "That phone number is already linked to an account." }, { status: 409, headers: corsHeaders });
      const { data: activeCall, error: callError } = await admin
        .from("call_sessions")
        .select("id")
        .eq("host_phone", identity.phone)
        .in("status", ["ringing", "connected"])
        .limit(1)
        .maybeSingle();
      if (callError) throw callError;
      if (activeCall)
        return Response.json({ error: "You cannot change your phone number during a call." }, { status: 409, headers: corsHeaders });
      return Response.json({ ready: true, new_phone: request.new_phone, expires_at: request.expires_at }, {
        headers: { ...corsHeaders, "Cache-Control": "no-store" },
      });
    }

    if (action === "call-preference") {
      if (
        (body.call_type !== "audio" && body.call_type !== "video") ||
        typeof body.accepting !== "boolean"
      )
        return Response.json({ error: "Invalid call preference." }, { status: 400, headers: corsHeaders });
      const { error } = await admin.rpc("set_phone_host_call_preference", {
        input_host_phone: identity.phone,
        input_call_type: body.call_type,
        input_accepting: body.accepting,
      });
      if (error) throw error;
      return Response.json({ ok: true }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    if (action === "logout") {
      const { error } = await admin.rpc("set_phone_host_call_availability", {
        input_host_phone: identity.phone, input_accepting_calls: false,
      });
      if (error) throw error;
      return Response.json({ ok: true }, { headers: corsHeaders });
    }

    if (action === "availability") {
      if (typeof body.accepting_calls !== "boolean")
        return Response.json({ error: "Invalid call availability setting." }, { status: 400, headers: corsHeaders });
      const { error } = await admin.rpc("set_phone_host_call_availability", {
        input_host_phone: identity.phone,
        input_accepting_calls: body.accepting_calls,
      });
      if (error) throw error;
      if (body.accepting_calls) await alertFollowers(admin, identity.phone);
      return Response.json({ ok: true }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    if (action === "privacy") {
      if (typeof body.show_last_seen !== "boolean")
        return Response.json({ error: "Invalid last-seen privacy setting." }, { status: 400, headers: corsHeaders });
      const { data: updated, error } = await admin
        .from("phone_host_presence")
        .update({ show_last_seen: body.show_last_seen })
        .eq("host_phone", identity.phone)
        .select("host_phone")
        .maybeSingle();
      if (error) throw error;
      if (!updated) {
        const { error: insertError } = await admin.from("phone_host_presence").insert({
          host_phone: identity.phone,
          show_last_seen: body.show_last_seen,
          last_seen_at: new Date(0).toISOString(),
        });
        if (insertError?.code === "23505") {
          const { error: retryError } = await admin
            .from("phone_host_presence")
            .update({ show_last_seen: body.show_last_seen })
            .eq("host_phone", identity.phone);
          if (retryError) throw retryError;
        } else if (insertError) throw insertError;
      }
      return Response.json({ ok: true }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    return Response.json({ error: "Unsupported presence action." }, { status: 400, headers: corsHeaders });
  } catch (error) {
    console.error("Host presence update failed:", error);
    const status = phoneAuthStatus(error);
    return Response.json(
      {
        error:
          status && error instanceof Error
            ? error.message
            : "Unable to update Host presence.",
      },
      { status: status ?? 500, headers: corsHeaders },
    );
  }
});