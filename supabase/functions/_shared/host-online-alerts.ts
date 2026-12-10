// Tells members who asked for it that a Host is online now. The database
// decides who is due (at most one alert per Host every 3 hours, never across
// a block), so calling this more than once is harmless.
// deno-lint-ignore no-explicit-any
type AdminClient = any;

const phoneUserId = (phone: string) => `phone_${phone.replace(/\D/g, "")}`;

async function sendPushy(token: string, data: Record<string, string>) {
  const key = Deno.env.get("PUSHY_API_KEY");
  if (!key) return false;
  try {
    const response = await fetch(`https://api.pushy.me/push?api_key=${encodeURIComponent(key)}`, {
      signal: AbortSignal.timeout(8000),
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: token, data, time_to_live: 3600 }),
    });
    const result = await response.json().catch(() => null);
    return response.ok && result?.success === true;
  } catch {
    return false;
  }
}

async function sendExpo(token: string, title: string, body: string, route: string) {
  try {
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      signal: AbortSignal.timeout(8000),
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ to: token, title, body, sound: "default", ttl: 3600, data: { route, type: "host_online" } }),
    });
    const result = await response.json().catch(() => null);
    return response.ok && result?.data?.status === "ok";
  } catch {
    return false;
  }
}

export async function notifyHostOnlineFollowers(admin: AdminClient, hostPhone: string) {
  const { data: recipients, error } = await admin.rpc("claim_host_online_alert_recipients", {
    input_host_phone: hostPhone,
  });
  if (error) throw error;
  if (!Array.isArray(recipients) || !recipients.length) return 0;
  const hostName = String(recipients[0].host_name || "A Host").slice(0, 60);
  const title = `${hostName} is online now`;
  const message = "Tap to call or send a message.";
  const route = `/user/${phoneUserId(hostPhone)}`;
  const { data: devices, error: deviceError } = await admin.from("phone_push_tokens")
    .select("phone,push_token,platform,provider")
    .in("phone", recipients.map((recipient: { member_phone: string }) => recipient.member_phone));
  if (deviceError) throw deviceError;
  const results = await Promise.all((devices ?? []).map((device: {
    push_token: string;
    platform: string;
    provider: string;
  }) =>
    device.provider === "pushy" && device.platform === "android"
      ? sendPushy(device.push_token, { type: "host_online", title, message, route })
      : device.provider === "expo"
        ? sendExpo(device.push_token, title, message, route)
        : Promise.resolve(false)
  ));
  return results.filter(Boolean).length;
}
