import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "web-push";
import { phoneAuthStatus, verifyPhoneSession } from "../_shared/phone-auth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type PushEvent = "incoming_call" | "call_ended" | "message" | "wallet";
type PushProvider = "expo" | "pushy";
type PushPreferences = {
  calls: boolean;
  messages: boolean;
  wallet: boolean;
  announcements: boolean;
};
type WebPushSubscription = {
  endpoint: string;
  keys: { auth: string; p256dh: string };
};

function getWebPushConfig() {
  const publicKey = Deno.env.get("WEB_PUSH_VAPID_PUBLIC_KEY") || "";
  const privateKey = Deno.env.get("WEB_PUSH_VAPID_PRIVATE_KEY") || "";
  const subject = Deno.env.get("WEB_PUSH_SUBJECT") || "";
  if (
    !/^[A-Za-z0-9_-]{80,100}$/.test(publicKey)
    || !/^[A-Za-z0-9_-]{40,50}$/.test(privateKey)
    || !subject
  )
    throw new Error("Browser call alerts are not configured correctly.");
  return { publicKey, privateKey, subject };
}

function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:"
      && !url.username
      && !url.password
      && (!url.port || url.port === "443")
      && (
        host === "fcm.googleapis.com"
        || host === "web.push.apple.com"
        || host.endsWith(".push.apple.com")
        || host.endsWith(".push.services.mozilla.com")
        || host.endsWith(".notify.windows.com")
      );
  } catch {
    return false;
  }
}

function parseWebPushSubscription(value: unknown): WebPushSubscription {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid browser notification subscription.");
  const subscription = value as Record<string, unknown>;
  const keys = subscription.keys;
  if (
    !isAllowedPushEndpoint(subscription.endpoint)
    || !keys
    || typeof keys !== "object"
    || !("auth" in keys)
    || !("p256dh" in keys)
    || typeof keys.auth !== "string"
    || typeof keys.p256dh !== "string"
    || !/^[A-Za-z0-9_-]{16,64}$/.test(keys.auth)
    || !/^[A-Za-z0-9_-]{80,120}$/.test(keys.p256dh)
  )
    throw new Error("Invalid browser notification subscription.");
  return {
    endpoint: subscription.endpoint,
    keys: { auth: keys.auth, p256dh: keys.p256dh },
  };
}

function parsePreferences(value: unknown): PushPreferences {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid notification preferences.");
  const preferences = value as Record<string, unknown>;
  for (const key of ["calls", "messages", "wallet", "announcements"]) {
    if (typeof preferences[key] !== "boolean")
      throw new Error("Choose whether to receive each type of notification.");
  }
  return {
    calls: preferences.calls as boolean,
    messages: preferences.messages as boolean,
    wallet: preferences.wallet as boolean,
    announcements: preferences.announcements as boolean,
  };
}

async function readPreferences(
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<PushPreferences> {
  const { data, error } = await read();
  if (error) throw error;
  if (data !== null) {
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error("Notification preferences have an invalid format.");
    const row = data as Record<string, unknown>;
    if (
      typeof row.calls_enabled !== "boolean"
      || typeof row.messages_enabled !== "boolean"
      || typeof row.wallet_enabled !== "boolean"
      || typeof row.announcements_enabled !== "boolean"
    )
      throw new Error("Notification preferences are incomplete.");
    return {
      calls: row.calls_enabled,
      messages: row.messages_enabled,
      wallet: row.wallet_enabled,
      announcements: row.announcements_enabled,
    };
  }
  return {
    calls: true,
    messages: true,
    wallet: true,
    announcements: true,
  };
}

function phoneUserId(phone: string) {
  return `phone_${phone.replace(/\D/g, "")}`;
}

function getPushyApiKey() {
  const apiKey = Deno.env.get("PUSHY_API_KEY") || "";
  if (!apiKey)
    throw new Error("Android call alerts are not configured. Add the PUSHY_API_KEY Edge Function secret.");
  return apiKey;
}

async function sendPushyNotification(
  token: string,
  data: Record<string, string>,
  ttl: number,
  reportFailure?: (detail: Record<string, unknown>) => Promise<void>,
) {
  let response: Response;
  try {
    response = await fetch(
    `https://api.pushy.me/push?api_key=${encodeURIComponent(getPushyApiKey())}`,
    {
      signal: AbortSignal.timeout(8000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: token, data, time_to_live: ttl }),
    },
    );
  } catch (error) {
    const reason = error instanceof Error ? `${error.name}: ${error.message}` : "unknown error";
    console.error("Pushy notification request failed:", reason);
    await reportFailure?.({ provider: "pushy", stage: "request", reason }).catch(() => undefined);
    return false;
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || result?.success !== true) {
    const code = typeof result?.code === "string" ? result.code : "";
    const message = typeof result?.error === "string" ? result.error : "";
    console.error("Pushy notification request failed:", response.status, code, message);
    await reportFailure?.({ provider: "pushy", stage: "response", status: response.status, code, error: message })
      .catch(() => undefined);
    return false;
  }
  // Pushy still answers "success" when the token is unknown, listing it in
  // info.failed: that device did not get the alert.
  if (Array.isArray(result?.info?.failed) && result.info.failed.includes(token)) {
    console.error("Pushy reported the device token as not registered.");
    await reportFailure?.({ provider: "pushy", stage: "delivery", code: "TOKEN_NOT_REGISTERED" })
      .catch(() => undefined);
    return false;
  }
  return true;
}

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
    const body = await request.json();
    const action = typeof body.action === "string" ? body.action : "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !serviceKey)
      return Response.json({ error: "Push service is not configured." }, { status: 503, headers: corsHeaders });
    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (action === "call_delivery") {
      const { data, error } = await admin.from("call_sessions")
        .select("initiator_phone,status,host_received_at").eq("id", body.event_id).maybeSingle();
      if (error) throw error;
      if (!data || data.initiator_phone !== identity.phone)
        return Response.json({ error: "Call is not authorized." }, { status: 403, headers: corsHeaders });
      return Response.json({ received: data.status === "connected" || (data.status === "ringing" && Boolean(data.host_received_at)) }, {
        headers: { ...corsHeaders, "Cache-Control": "no-store" },
      });
    }

    if (action === "incoming_call_details") {
      const sessionId = typeof body.session_id === "string" ? body.session_id : "";
      if (!/^[0-9a-f-]{36}$/i.test(sessionId))
        return Response.json({ error: "Invalid incoming call." }, { status: 400, headers: corsHeaders });
      const { data: call, error } = await admin.from("call_sessions")
        .select("id,caller_phone,host_phone,initiator_phone,call_type,status,created_at")
        .eq("id", sessionId).maybeSingle();
      if (error) throw error;
      if (!call)
        return Response.json({ active: false }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      const recipientPhone = call.initiator_phone === call.caller_phone
        ? call.host_phone
        : call.caller_phone;
      if (recipientPhone !== identity.phone)
        return Response.json({ error: "Incoming call is not authorized." }, { status: 403, headers: corsHeaders });
      if (call.status !== "ringing" || Date.parse(call.created_at) <= Date.now() - 75000)
        return Response.json({ active: false }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
      const callerPhone = identity.phone === call.host_phone
        ? call.caller_phone
        : call.host_phone;
      const { data: caller, error: callerError } = await admin.from("phone_profiles")
        .select("display_name,username").eq("phone", callerPhone).maybeSingle();
      if (callerError) throw callerError;
      const callerName = typeof caller?.display_name === "string" && caller.display_name.trim()
        ? caller.display_name.trim()
        : typeof caller?.username === "string" && caller.username
          ? `@${caller.username}`
          : "Aasai Talk member";
      return Response.json({
        active: true,
        caller_phone: callerPhone,
        caller_name: callerName,
        call_type: call.call_type,
      }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    if (action === "web_vapid_key") {
      return Response.json({ public_key: getWebPushConfig().publicKey }, {
        headers: { ...corsHeaders, "Cache-Control": "no-store" },
      });
    }

    if (action === "register_web") {
      const subscription = parseWebPushSubscription(body.subscription);
      const { error: identityError } = await admin.rpc("open_phone_identity", { input_phone: identity.phone });
      if (identityError) throw identityError;
      const { data: existing, error: existingError } = await admin
        .from("phone_web_push_subscriptions")
        .select("phone")
        .eq("endpoint", subscription.endpoint)
        .maybeSingle();
      if (existingError) throw existingError;
      if (existing && existing.phone !== identity.phone)
        return Response.json({ error: "This browser notification subscription belongs to another account." }, { status: 409, headers: corsHeaders });
      const { error } = await admin.from("phone_web_push_subscriptions").upsert({
        endpoint: subscription.endpoint,
        phone: identity.phone,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
        updated_at: new Date().toISOString(),
      }, { onConflict: "endpoint" });
      if (error) throw error;
      return Response.json({ registered: true }, { headers: corsHeaders });
    }

    if (action === "unregister_web") {
      const endpoint = body.endpoint;
      if (!isAllowedPushEndpoint(endpoint))
        return Response.json({ error: "Invalid browser notification subscription." }, { status: 400, headers: corsHeaders });
      const { error } = await admin.from("phone_web_push_subscriptions")
        .delete().eq("phone", identity.phone).eq("endpoint", endpoint);
      if (error) throw error;
      return Response.json({ unregistered: true }, { headers: corsHeaders });
    }

    if (action === "test_web") {
      const { data: subscriptions, error } = await admin.from("phone_web_push_subscriptions")
        .select("endpoint,p256dh,auth").eq("phone", identity.phone);
      if (error) throw error;
      if (!subscriptions?.length)
        return Response.json({
          error: "This browser is not registered for call alerts. Enable browser call alerts on this device first.",
        }, { status: 409, headers: corsHeaders });

      const { publicKey, privateKey, subject } = getWebPushConfig();
      const payload = JSON.stringify({
        type: "test_call",
        title: "Aasai Talk test alert",
        body: "Browser call alerts are working on this device.",
        route: "/calls",
        expiresAt: new Date(Date.now() + 120_000).toISOString(),
      });
      const results = await Promise.allSettled(subscriptions.map(async (subscription) => {
        try {
          await webpush.sendNotification({
            endpoint: subscription.endpoint,
            keys: { auth: subscription.auth, p256dh: subscription.p256dh },
          }, payload, {
            TTL: 120,
            urgency: "high",
            vapidDetails: { subject, publicKey, privateKey },
          });
          return true;
        } catch (pushError) {
          if (
            pushError
            && typeof pushError === "object"
            && "statusCode" in pushError
            && (pushError.statusCode === 410 || pushError.statusCode === 404)
          ) {
            const { error: deleteError } = await admin.from("phone_web_push_subscriptions")
              .delete().eq("endpoint", subscription.endpoint);
            if (deleteError) throw deleteError;
            return false;
          }
          throw pushError;
        }
      }));
      const accepted = results.some((result) =>
        result.status === "fulfilled" && result.value
      );
      if (!accepted) {
        for (const result of results) {
          if (result.status === "rejected")
            console.error("Browser test alert delivery failed:", result.reason);
        }
        return Response.json({
          error: results.some((result) =>
            result.status === "fulfilled" && !result.value
          )
            ? "The browser push subscription has expired. Enable browser call alerts again on this device."
            : "The browser test alert could not be delivered. Check the browser notification settings and try again.",
        }, { status: 502, headers: corsHeaders });
      }
      return Response.json({ sent: true }, { headers: corsHeaders });
    }

    if (action === "test_pushy") {
      if (!Deno.env.get("PUSHY_API_KEY"))
        return Response.json({
          error: "Android call alerts are not configured. Add the PUSHY_API_KEY Edge Function secret.",
        }, { status: 503, headers: corsHeaders });
      const { data: devices, error } = await admin.from("phone_push_tokens")
        .select("push_token").eq("phone", identity.phone)
        .eq("provider", "pushy").eq("platform", "android");
      if (error) throw error;
      if (!devices?.length)
        return Response.json({
          error: "This Android device is not registered for call alerts. Enable call alerts on this device first.",
        }, { status: 409, headers: corsHeaders });
      const results = await Promise.allSettled(devices.map((device) =>
        sendPushyNotification(device.push_token, {
          type: "test_alert",
          title: "Aasai Talk test alert",
          message: "Android call alerts are working on this device.",
        }, 120)
      ));
      const sent = results.filter((result) =>
        result.status === "fulfilled" && result.value
      ).length;
      if (!sent)
        return Response.json({
          error: "The Android call-alert test could not be sent. Check the Pushy configuration and try again.",
        }, { status: 502, headers: corsHeaders });
      return Response.json({ sent }, { headers: corsHeaders });
    }

    if (action === "register") {
      const pushToken = typeof body.push_token === "string"
        ? body.push_token
        : typeof body.expo_push_token === "string"
          ? body.expo_push_token
          : "";
      const platform = body.platform;
      const provider: PushProvider | null = body.provider === "pushy"
        ? "pushy"
        : body.provider === "expo" || (body.provider === undefined && platform === "ios")
          ? "expo"
          : null;
      const requestedPreferences = parsePreferences(body.preferences);
      const validExpo = provider === "expo" && platform === "ios"
        && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/.test(pushToken);
      const validPushy = provider === "pushy" && platform === "android"
        && /^[A-Za-z0-9._~+/=-]{16,512}$/.test(pushToken);
      if (!provider || (!validExpo && !validPushy))
        return Response.json({ error: "Invalid push device." }, { status: 400, headers: corsHeaders });
      const { error: identityError } = await admin.rpc("open_phone_identity", { input_phone: identity.phone });
      if (identityError) throw identityError;
      const { data: existingPreferences, error: preferencesError } = await admin
        .from("phone_notification_preferences")
        .select("phone")
        .eq("phone", identity.phone)
        .maybeSingle();
      if (preferencesError) throw preferencesError;
      if (!existingPreferences) {
        const { error: insertPreferencesError } = await admin.from("phone_notification_preferences").upsert({
          phone: identity.phone,
          calls_enabled: requestedPreferences.calls,
          messages_enabled: requestedPreferences.messages,
          wallet_enabled: requestedPreferences.wallet,
          announcements_enabled: requestedPreferences.announcements,
        }, { onConflict: "phone", ignoreDuplicates: true });
        if (insertPreferencesError) throw insertPreferencesError;
      }
      const preferences = await readPreferences(() => admin.from("phone_notification_preferences")
        .select("calls_enabled,messages_enabled,wallet_enabled,announcements_enabled")
        .eq("phone", identity.phone).maybeSingle());
      const { error } = await admin.from("phone_push_tokens").upsert({
        push_token: pushToken,
        provider,
        phone: identity.phone,
        platform,
        calls_enabled: preferences.calls,
        messages_enabled: preferences.messages,
        wallet_enabled: preferences.wallet,
        updated_at: new Date().toISOString(),
      }, { onConflict: "provider,push_token" });
      if (error) throw error;
      return Response.json({ registered: true }, { headers: corsHeaders });
    }

    if (action === "unregister") {
      const pushToken = typeof body.push_token === "string"
        ? body.push_token
        : typeof body.expo_push_token === "string"
          ? body.expo_push_token
          : "";
      const provider: PushProvider | null = body.provider === "pushy"
        ? "pushy"
        : body.provider === "expo" || body.provider === undefined
          ? "expo"
          : null;
      const validExpo = provider === "expo"
        && /^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/.test(pushToken);
      const validPushy = provider === "pushy"
        && /^[A-Za-z0-9._~+/=-]{16,512}$/.test(pushToken);
      if (!provider || (!validExpo && !validPushy))
        return Response.json({ error: "Invalid push device." }, { status: 400, headers: corsHeaders });
      const { error } = await admin.from("phone_push_tokens").delete()
        .eq("phone", identity.phone).eq("provider", provider).eq("push_token", pushToken);
      if (error) throw error;
      return Response.json({ unregistered: true }, { headers: corsHeaders });
    }

    if (action === "preferences") {
      const preferences = parsePreferences(body.preferences);
      const updatedAt = new Date().toISOString();
      const { error: preferenceError } = await admin.from("phone_notification_preferences").upsert({
        phone: identity.phone,
        calls_enabled: preferences.calls,
        messages_enabled: preferences.messages,
        wallet_enabled: preferences.wallet,
        announcements_enabled: preferences.announcements,
        updated_at: updatedAt,
      }, { onConflict: "phone" });
      if (preferenceError) throw preferenceError;
      return Response.json({ updated: true }, { headers: corsHeaders });
    }

    if (action === "get_preferences") {
      return Response.json({
        preferences: await readPreferences(() => admin.from("phone_notification_preferences")
          .select("calls_enabled,messages_enabled,wallet_enabled,announcements_enabled")
          .eq("phone", identity.phone).maybeSingle()),
      }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    if (action !== "send")
      return Response.json({ error: "Unsupported push action." }, { status: 400, headers: corsHeaders });

    const event = body.event as PushEvent;
    const eventId = typeof body.event_id === "string" ? body.event_id : "";
    if (!eventId || !["incoming_call", "call_ended", "message", "wallet"].includes(event))
      return Response.json({ error: "Invalid push event." }, { status: 400, headers: corsHeaders });

    if (event === "call_ended") {
      if (!/^[0-9a-f-]{36}$/i.test(eventId))
        return Response.json({ error: "Invalid push event." }, { status: 400, headers: corsHeaders });
      const { data: call, error } = await admin.from("call_sessions")
        .select("caller_phone,host_phone,status").eq("id", eventId).maybeSingle();
      if (error) throw error;
      if (!call || (identity.phone !== call.caller_phone && identity.phone !== call.host_phone))
        return Response.json({ error: "Call is not authorized." }, { status: 403, headers: corsHeaders });
      if (call.status === "ringing")
        return Response.json({ sent: 0 }, { headers: corsHeaders });
      const recipientPhone = identity.phone === call.caller_phone
        ? call.host_phone
        : call.caller_phone;
      const { data: devices, error: deviceError } = await admin.from("phone_push_tokens")
        .select("push_token").eq("phone", recipientPhone)
        .eq("provider", "pushy").eq("platform", "android");
      if (deviceError) throw deviceError;
      if (!devices?.length)
        return Response.json({ sent: 0 }, { headers: corsHeaders });
      if (!Deno.env.get("PUSHY_API_KEY"))
        return Response.json({
          error: "Android call alerts are not configured. Add the PUSHY_API_KEY Edge Function secret.",
        }, { status: 503, headers: corsHeaders });
      const results = await Promise.allSettled(devices.map((device) =>
        sendPushyNotification(device.push_token, {
          type: "call_ended",
          eventId,
        }, 45)
      ));
      const sent = results.filter((result) =>
        result.status === "fulfilled" && result.value
      ).length;
      for (const result of results) {
        if (result.status === "rejected")
          console.error(
            "Android call-ended push failed:",
            result.reason instanceof Error ? result.reason.name : "unknown error",
          );
      }
      return Response.json({ sent }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
    }

    let recipientPhone = identity.phone;
    let eventKey = `${event}:${eventId}`;
    let route = "/wallet/transactions";
    let title = "Wallet activity";
    let message = "Your wallet activity has been updated.";
    let channelId = "messages";
    let priority = "default";
    let ttl = 3600;
    let incomingCallPayload: Record<string, string> | null = null;
    let presenceAcceptingCalls = false;
    let recipientIsHost = false;

    if (event === "incoming_call") {
      const { data, error } = await admin.from("call_sessions")
        .select("id,caller_phone,host_phone,initiator_phone,call_type,status,created_at")
        .eq("id", eventId).maybeSingle();
      if (error) throw error;
      if (!data || data.initiator_phone !== identity.phone)
        return Response.json({ error: "Incoming call is not authorized." }, { status: 403, headers: corsHeaders });
      if (data.status === "connected") return Response.json({ sent: 0, received: true }, { headers: corsHeaders });
      if (data.status !== "ringing" || Date.parse(data.created_at) <= Date.now() - 75000)
        return Response.json({ error: "This call has already ended." }, { status: 409, headers: corsHeaders });
      recipientPhone = data.initiator_phone === data.caller_phone
        ? data.host_phone
        : data.caller_phone;
      recipientIsHost = recipientPhone === data.host_phone;
      if (recipientIsHost) {
        const { data: online, error: onlineError } = await admin.rpc("phone_host_is_online", { input_host_phone: recipientPhone });
        if (onlineError) throw onlineError;
        if (!online) {
          await admin.from("call_sessions").update({ status: "missed", ended_at: new Date().toISOString() }).eq("id", eventId).eq("status", "ringing");
          return Response.json({ error: "Host is offline." }, { status: 409, headers: corsHeaders });
        }
        const { data: presence, error: presenceError } = await admin
          .from("phone_host_presence")
          .select("accepting_calls")
          .eq("host_phone", data.host_phone)
          .maybeSingle();
        if (presenceError) throw presenceError;
        presenceAcceptingCalls = presence?.accepting_calls === true;
      } else {
        const { data: presence, error: presenceError } = await admin
          .from("phone_user_presence")
          .select("last_seen_at")
          .eq("phone", recipientPhone)
          .maybeSingle();
        if (presenceError) throw presenceError;
        const lastSeenAt = presence?.last_seen_at
          ? Date.parse(presence.last_seen_at)
          : Number.NaN;
        if (!Number.isFinite(lastSeenAt) || Date.now() - lastSeenAt > 60000) {
          await admin.from("call_sessions").update({ status: "missed", ended_at: new Date().toISOString() }).eq("id", eventId).eq("status", "ringing");
          return Response.json({ error: "Member is offline." }, { status: 409, headers: corsHeaders });
        }
      }
      const { data: caller } = await admin.from("phone_profiles").select("display_name,username")
        .eq("phone", identity.phone).maybeSingle();
      const callerName = typeof caller?.display_name === "string" && caller.display_name.trim()
        ? caller.display_name.trim()
        : typeof caller?.username === "string" && caller.username
          ? `@${caller.username}`
          : "Aasai Talk member";
      title = "Incoming call";
      message = `${callerName} is calling you.`;
      channelId = "calls";
      priority = "high";
      ttl = 75;
      route = `/calls/incoming/${phoneUserId(identity.phone)}?type=${data.call_type}&session=${data.id}&name=${encodeURIComponent(callerName)}`;
      incomingCallPayload = {
        route,
        type: event,
        eventId: data.id,
        sessionId: data.id,
        callType: data.call_type,
        callerPhone: identity.phone,
        callerName,
        hostPhone: data.host_phone,
        expiresAt: new Date(Date.parse(data.created_at) + 75_000).toISOString(),
      };
    } else if (event === "message") {
      const { data, error } = await admin.from("phone_messages")
        .select("id,sender_phone,recipient_phone")
        .eq("id", eventId).maybeSingle();
      if (error) throw error;
      if (!data || data.sender_phone !== identity.phone)
        return Response.json({ error: "Message notification is not authorized." }, { status: 403, headers: corsHeaders });
      recipientPhone = data.recipient_phone;
      title = "New message";
      message = "You have a new message.";
      route = `/chat/${phoneUserId(identity.phone)}`;
      eventKey = `message:${eventId}`;
    } else {
      const source = body.source;
      let authorized = false;
      if (source === "call") {
        const [{ data: call, error: callError }, { data: charge, error: chargeError }] = await Promise.all([
          admin.from("call_sessions").select("id,caller_phone").eq("id", eventId).maybeSingle(),
          admin.from("phone_call_minute_ledger").select("id").eq("call_session_id", eventId).eq("phone", identity.phone).limit(1),
        ]);
        if (callError) throw callError;
        if (chargeError) throw chargeError;
        authorized = call?.caller_phone === identity.phone && Boolean(charge?.length);
      } else if (source === "message") {
        const [{ data: messageRow, error: messageError }, { data: charge, error: chargeError }] = await Promise.all([
          admin.from("phone_messages").select("id,sender_phone").eq("id", eventId).maybeSingle(),
          admin.from("phone_message_wallet_ledger").select("id").eq("message_id", eventId).eq("phone", identity.phone).maybeSingle(),
        ]);
        if (messageError) throw messageError;
        if (chargeError) throw chargeError;
        authorized = messageRow?.sender_phone === identity.phone && Boolean(charge);
      }
      if (!authorized)
        return Response.json({ error: "Wallet event is not authorized." }, { status: 403, headers: corsHeaders });
      title = "Wallet activity";
      message = "Coins were used for an Aasai Talk service.";
    }

    // Provider failure is not call failure when an active person actually
    // received it. Someone with the app open but no alert device finds the
    // call by checking every few seconds (up to 8 s in the background), so
    // give their app up to 15 seconds to confirm before calling it missed.
    const waitForVisibleRecipient = async () => {
      if (event !== "incoming_call") return false;
      for (let attempt = 0; attempt < 30; attempt++) {
        const { data, error } = await admin.from("call_sessions")
          .select("status,host_received_at").eq("id", eventId).maybeSingle();
        if (error) throw error;
        if (data?.status === "connected" || (data?.status === "ringing" && data.host_received_at)) return true;
        if (data?.status !== "ringing") return false;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      return false;
    };
    const markUnreachable = async () => {
      if (event !== "incoming_call") return;
      const { error } = await admin.from("call_sessions")
        .update({ status: "missed", ended_at: new Date().toISOString() })
        .eq("id", eventId).eq("status", "ringing");
      if (error) throw error;
    };
    const preferences = await readPreferences(() => admin.from("phone_notification_preferences")
      .select("calls_enabled,messages_enabled,wallet_enabled,announcements_enabled")
      .eq("phone", recipientPhone).maybeSingle());
    const enabledForAccount = event === "incoming_call"
      ? preferences.calls || presenceAcceptingCalls
      : event === "message"
        ? preferences.messages
        : preferences.wallet;
    if (!enabledForAccount) {
      if (await waitForVisibleRecipient()) return Response.json({ sent: 0, received: true }, { headers: corsHeaders });
      await markUnreachable();
      return Response.json({ sent: 0 }, { headers: corsHeaders });
    }

    const { data: devices, error: deviceError } = await admin.from("phone_push_tokens")
      .select("push_token,platform,provider")
      .eq("phone", recipientPhone);
    if (deviceError) throw deviceError;
    const eligibleDevices = (devices ?? []).filter((device) =>
      (device.platform === "ios" && device.provider === "expo") ||
      (event === "incoming_call" && device.platform === "android" && device.provider === "pushy"),
    );
    let webSubscriptions: Array<{
      endpoint: string;
      p256dh: string;
      auth: string;
    }> = [];
    if (event === "incoming_call") {
      const { data, error } = await admin.from("phone_web_push_subscriptions")
        .select("endpoint,p256dh,auth").eq("phone", recipientPhone);
      if (error) throw error;
      webSubscriptions = data ?? [];
    }
    if (!eligibleDevices.length && !webSubscriptions.length) {
      if (await waitForVisibleRecipient()) return Response.json({ sent: 0, received: true }, { headers: corsHeaders });
      await markUnreachable();
      return Response.json({ sent: 0 }, { headers: corsHeaders });
    }
    if (
      eligibleDevices.some((device) => device.provider === "pushy")
      && !Deno.env.get("PUSHY_API_KEY")
    ) {
      await markUnreachable();
      return Response.json({
        error: "Android call alerts are not configured. Add the PUSHY_API_KEY Edge Function secret.",
      }, { status: 503, headers: corsHeaders });
    }

    // Call retries reuse the notification topic; a reservation is not delivery proof.
    if (event !== "incoming_call") {
    const { data: prior, error: priorError } = await admin.from("phone_push_deliveries")
      .select("event_key").eq("event_key", eventKey).eq("recipient_phone", recipientPhone).maybeSingle();
    if (priorError) throw priorError;
    if (prior) return Response.json({ sent: 0, duplicate: true }, { headers: corsHeaders });

    const { error: reserveError } = await admin.from("phone_push_deliveries").insert({
      event_key: eventKey,
      recipient_phone: recipientPhone,
    });
    if (reserveError?.code === "23505")
      return Response.json({ sent: 0, duplicate: true }, { headers: corsHeaders });
    if (reserveError) throw reserveError;
    }

    const nativeResults = eligibleDevices.map(async ({ push_token, platform, provider }) => {
      if (provider === "pushy" && platform === "android") {
        return sendPushyNotification(push_token, {
          type: "incoming_call",
          eventId,
          callType: incomingCallPayload?.callType ?? "",
          callerName: incomingCallPayload?.callerName ?? "Aasai Talk member",
          expiresAt: incomingCallPayload?.expiresAt ?? "",
          title,
          message,
        }, ttl, async (detail) => {
          // The app was uninstalled or the device reset: forget the token so
          // the Host is no longer shown as reachable with the app closed. It
          // is registered again automatically at the next sign-in.
          if (detail.code === "TOKEN_NOT_REGISTERED")
            await admin.from("phone_push_tokens").delete()
              .eq("provider", "pushy").eq("push_token", push_token);
          await admin.from("app_diagnostic_events").insert({
            kind: "push_failure",
            phone: recipientPhone,
            platform: "android",
            detail: { ...detail, event, event_id: eventId },
          });
        });
      }
      const response = await fetch("https://exp.host/--/api/v2/push/send", {
        signal: AbortSignal.timeout(8000),
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          to: push_token,
          title,
          body: message,
          sound: "default",
          priority,
          ttl,
          channelId,
          data: { route, type: event, eventId },
        }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.data?.status !== "ok") {
        if (result?.data?.details?.error === "DeviceNotRegistered")
          await admin.from("phone_push_tokens").delete()
            .eq("provider", "expo").eq("push_token", push_token);
        return false;
      }
      return true;
    });
    const webResults = webSubscriptions.map(async (subscription) => {
      try {
        const { publicKey, privateKey, subject } = getWebPushConfig();
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { auth: subscription.auth, p256dh: subscription.p256dh },
        }, JSON.stringify({
          type: "incoming_call",
          callId: eventId,
          title: "Incoming call",
          body: message,
          route: incomingCallPayload?.route,
          expiresAt: incomingCallPayload?.expiresAt,
        }), {
          timeout: 8000,
          TTL: 30,
          urgency: "high",
          topic: eventId.replace(/-/g, "").slice(0, 32),
          vapidDetails: { subject, publicKey, privateKey },
        });
        return true;
      } catch (error) {
        if (
          error
          && typeof error === "object"
          && "statusCode" in error
          && (error.statusCode === 410 || error.statusCode === 404)
        ) {
          const { error: deleteError } = await admin.from("phone_web_push_subscriptions")
            .delete().eq("endpoint", subscription.endpoint);
          if (deleteError) console.error("Unable to remove expired browser push subscription:", deleteError);
          return false;
        }
        console.error("Browser call alert delivery failed:", error);
        return false;
      }
    });
    const results = await Promise.allSettled([...nativeResults, ...webResults]);
    for (const result of results) {
      if (result.status === "rejected") {
        console.error(
          "Push delivery request failed:",
          result.reason instanceof Error ? result.reason.name : "unknown error",
        );
      }
    }
    const sent = results.filter((result) => result.status === "fulfilled" && result.value).length;
    if (!sent) {
      if (await waitForVisibleRecipient()) return Response.json({ sent: 0, received: true }, { headers: corsHeaders });
      if (event === "incoming_call") {
        const { error } = await admin.from("call_sessions").update({ status: "missed", ended_at: new Date().toISOString() }).eq("id", eventId).eq("status", "ringing");
        if (error) throw error;
      }
      await admin.from("phone_push_deliveries").delete()
        .eq("event_key", eventKey).eq("recipient_phone", recipientPhone);
      return Response.json({ error: "We could not reach the call recipient. Please try again shortly." }, { status: 503, headers: corsHeaders });
    }
    return Response.json({ sent }, { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Push notification request failed:", error);
    const status = phoneAuthStatus(error);
    return Response.json(
      {
        error:
          status && error instanceof Error
            ? error.message
            : "Unable to process the push notification.",
      },
      { status: status ?? 500, headers: corsHeaders },
    );
  }
});