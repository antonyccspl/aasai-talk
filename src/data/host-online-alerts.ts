import { supabase, withSupabaseRequestTimeout } from "./supabase";

/** Hosts (phone numbers) this member asked to be alerted about. */
export async function fetchHostOnlineAlerts(phone: string): Promise<string[]> {
  const { data, error } = await withSupabaseRequestTimeout((signal) =>
    supabase.rpc("get_phone_host_online_alerts", { input_phone: phone }).abortSignal(signal),
  );
  if (error) throw error;
  return Array.isArray(data) ? data.filter((value): value is string => typeof value === "string") : [];
}

/** Turns the "tell me when this Host is online" alert on or off. */
export async function setHostOnlineAlert(phone: string, hostPhone: string, enabled: boolean) {
  const { error } = await withSupabaseRequestTimeout((signal) =>
    supabase
      .rpc("set_phone_host_online_alert", {
        input_phone: phone,
        input_host_phone: hostPhone,
        input_enabled: enabled,
      })
      .abortSignal(signal),
  );
  if (error) throw error;
}
