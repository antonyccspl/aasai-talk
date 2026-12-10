import { supabase } from "./supabase";

export type HostDashboard = {
  today_calls: number;
  today_seconds: number;
  today_earnings_paise: number;
  total_calls: number;
  total_earnings_paise: number;
  total_withdrawn_paise: number;
  available_earnings_paise: number;
  active_calls: number;
  missed_calls: number;
  recent_calls: {
    id: string;
    caller_username?: string;
    caller_display_name?: string | null;
    caller_avatar_url?: string | null;
    call_type: "audio" | "video";
    status: "ended" | "missed" | "rejected";
    duration_seconds: number;
    created_at: string;
  }[];
};

export async function fetchPhoneHostDashboard(phone: string) {
  const { data, error } = await supabase.rpc("get_phone_host_dashboard", { input_phone: phone });
  if (error) throw new Error(error.message);
  if (!data || typeof data !== "object") throw new Error("Invalid host dashboard response.");
  const row = data as Record<string, unknown>;
  const counts = ["today_calls", "today_seconds", "today_earnings_paise", "total_calls", "total_earnings_paise", "total_withdrawn_paise", "available_earnings_paise", "active_calls", "missed_calls"];
  if (!counts.every((key) => typeof row[key] === "number" && (row[key] as number) >= 0) || !Array.isArray(row.recent_calls))
    throw new Error("Invalid host dashboard response.");
  if (!row.recent_calls.every((item) => {
    if (!item || typeof item !== "object") return false;
    const call = item as Record<string, unknown>;
    return typeof call.id === "string" &&
      (call.caller_username === undefined || call.caller_username === null || typeof call.caller_username === "string") &&
      (call.call_type === "audio" || call.call_type === "video") &&
      ["ended", "missed", "rejected"].includes(String(call.status)) &&
      typeof call.duration_seconds === "number" && typeof call.created_at === "string";
  })) throw new Error("Invalid host recent-call response.");
  return row as unknown as HostDashboard;
}

export type HostEarningsDay = { date: string; earnings_paise: number; calls: number; seconds: number };
export type HostEarningsSummary = {
  today_paise: number;
  week_paise: number;
  month_paise: number;
  days: HostEarningsDay[];
  pending_payout_paise: number;
  latest_withdrawal: { status: string; amount_paise: number; created_at: string; review_due_at: string | null } | null;
};

/** Today, this week, this month and the last 14 days, in India time. */
export async function fetchHostEarningsSummary(phone: string): Promise<HostEarningsSummary> {
  const { data, error } = await supabase.rpc("get_phone_host_earnings_summary", { input_phone: phone });
  if (error) throw new Error(error.message);
  const row = (data ?? {}) as Record<string, unknown>;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value) || 0);
  const days = Array.isArray(row.days) ? row.days : [];
  return {
    today_paise: num(row.today_paise),
    week_paise: num(row.week_paise),
    month_paise: num(row.month_paise),
    pending_payout_paise: num(row.pending_payout_paise),
    days: days.map((day) => {
      const item = (day ?? {}) as Record<string, unknown>;
      return { date: String(item.date ?? ""), earnings_paise: num(item.earnings_paise), calls: num(item.calls), seconds: num(item.seconds) };
    }),
    latest_withdrawal: row.latest_withdrawal && typeof row.latest_withdrawal === "object"
      ? (row.latest_withdrawal as HostEarningsSummary["latest_withdrawal"])
      : null,
  };
}

/** The Host's own average stars (null until 5 ratings). */
export async function fetchHostRating(phone: string): Promise<{ rating_avg: number | null; rating_count: number }> {
  const { data, error } = await supabase.rpc("get_phone_host_rating", { input_phone: phone });
  if (error) throw new Error(error.message);
  const row = (data ?? {}) as Record<string, unknown>;
  const avg = row.rating_avg == null ? null : Number(row.rating_avg);
  return { rating_avg: avg !== null && Number.isFinite(avg) ? avg : null, rating_count: Number(row.rating_count) || 0 };
}

/** Usual online hours in minutes after midnight (India time), or nulls. */
export async function fetchHostUsualHours(phone: string): Promise<{ start: number | null; end: number | null }> {
  const { data, error } = await supabase.rpc("get_phone_host_usual_hours", { input_phone: phone });
  if (error) throw new Error(error.message);
  const row = (data ?? {}) as Record<string, unknown>;
  const minutes = (value: unknown) => (typeof value === "number" && value >= 0 && value < 1440 ? value : null);
  return { start: minutes(row.start), end: minutes(row.end) };
}

export async function saveHostUsualHours(phone: string, start: number | null, end: number | null) {
  const { error } = await supabase.rpc("set_phone_host_usual_hours", {
    input_phone: phone,
    input_start: start,
    input_end: end,
  });
  if (error) throw new Error(error.message);
}
