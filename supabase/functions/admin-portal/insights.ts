// Read-only tracking views for the admin portal: daily trends, calls happening
// now, one member's full activity, and a filterable audit log.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

type Row = Record<string, unknown>;
const PAGE = 1000;
const MAX_ROWS = 20000;
const IST_OFFSET_MS = 330 * 60 * 1000;

// PostgREST returns at most 1,000 rows per request; read every page.
async function readAll(build: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>) {
  const rows: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

function istDate(value: unknown) {
  const time = Date.parse(String(value || ""));
  if (!Number.isFinite(time)) return "";
  return new Date(time + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export async function dashboardTrends(admin: SupabaseClient, body: Row) {
  const days = [7, 14, 30, 90].includes(Number(body.days)) ? Number(body.days) : 30;
  // Start at local (IST) midnight so each bar is one full calendar day.
  const todayIst = istDate(new Date().toISOString());
  const startIst = new Date(Date.parse(`${todayIst}T00:00:00.000Z`) - (days - 1) * 86400000);
  const since = new Date(startIst.getTime() - IST_OFFSET_MS).toISOString();
  const [payments, calls, users, earnings] = await Promise.all([
    readAll((a, b) => admin.from("phone_payment_orders").select("amount_paise,captured_at").eq("status", "captured").gte("captured_at", since).order("captured_at").range(a, b)),
    readAll((a, b) => admin.from("call_sessions").select("status,duration_seconds,created_at").gte("created_at", since).order("created_at").range(a, b)),
    readAll((a, b) => admin.from("phone_profiles").select("created_at").gte("created_at", since).order("created_at").range(a, b)),
    readAll((a, b) => admin.from("phone_host_earnings_ledger").select("earnings_paise,created_at").gte("created_at", since).order("created_at").range(a, b)),
  ]);
  const series = new Map<string, { date: string; revenue_paise: number; payments: number; calls: number; connected_calls: number; talk_seconds: number; new_users: number; host_earnings_paise: number }>();
  for (let i = 0; i < days; i++) {
    const date = new Date(startIst.getTime() + i * 86400000).toISOString().slice(0, 10);
    series.set(date, { date, revenue_paise: 0, payments: 0, calls: 0, connected_calls: 0, talk_seconds: 0, new_users: 0, host_earnings_paise: 0 });
  }
  for (const row of payments) { const day = series.get(istDate(row.captured_at)); if (day) { day.revenue_paise += Number(row.amount_paise || 0); day.payments += 1; } }
  for (const row of calls) {
    const day = series.get(istDate(row.created_at)); if (!day) continue;
    day.calls += 1;
    const seconds = Math.max(0, Number(row.duration_seconds || 0));
    if (seconds > 0 || row.status === "connected") day.connected_calls += 1;
    day.talk_seconds += seconds;
  }
  for (const row of users) { const day = series.get(istDate(row.created_at)); if (day) day.new_users += 1; }
  for (const row of earnings) { const day = series.get(istDate(row.created_at)); if (day) day.host_earnings_paise += Number(row.earnings_paise || 0); }
  return { days: [...series.values()], range_days: days, time_zone: "Asia/Kolkata" };
}

export async function liveCalls(admin: SupabaseClient) {
  const since = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const { data, error } = await admin.from("call_sessions")
    .select("id,caller_phone,host_phone,call_type,status,created_at,connected_at,started_at")
    .in("status", ["ringing", "connected"]).gte("created_at", since)
    .order("created_at", { ascending: false }).limit(60);
  if (error) throw error;
  const rows = data || [];
  const phones = [...new Set(rows.flatMap((row) => [row.caller_phone, row.host_phone]))];
  const { data: profiles, error: profileError } = phones.length
    ? await admin.from("phone_profiles").select("phone,display_name,avatar_url").in("phone", phones)
    : { data: [], error: null };
  if (profileError) throw profileError;
  const names = new Map((profiles || []).map((profile) => [profile.phone, profile]));
  // A ringing call older than two minutes was never answered or cleared.
  const now = Date.now();
  const items = rows
    .filter((row) => row.status === "connected" || now - Date.parse(row.created_at) < 2 * 60 * 1000)
    .map((row) => ({
      ...row,
      caller_name: names.get(row.caller_phone)?.display_name || null,
      host_name: names.get(row.host_phone)?.display_name || null,
      caller_avatar: names.get(row.caller_phone)?.avatar_url || null,
      host_avatar: names.get(row.host_phone)?.avatar_url || null,
    }));
  return {
    items,
    counts: {
      connected: items.filter((row) => row.status === "connected").length,
      ringing: items.filter((row) => row.status === "ringing").length,
      audio: items.filter((row) => row.status === "connected" && row.call_type === "audio").length,
      video: items.filter((row) => row.status === "connected" && row.call_type === "video").length,
    },
    checked_at: new Date().toISOString(),
  };
}

// Crashes, screen errors and failed call alerts in the last 24 hours, plus
// how calls ended, so the team can spot trouble during busy hours.
function eventSummary(kind: string, detail: Record<string, unknown>) {
  if (kind === "push_failure") {
    const parts = [detail.code, detail.error, detail.reason].filter((part) => typeof part === "string" && part);
    return (parts.join(" · ") || "Call alert could not be delivered").slice(0, 240);
  }
  const report = typeof detail.report === "string" ? detail.report : "";
  const line = report.split(/\r?\n/).map((part) => part.trim())
    .find((part) => /(exception|error|caused by)/i.test(part)) || report.split(/\r?\n/)[0] || "";
  return line.slice(0, 240) || "No details";
}

export async function appHealth(admin: SupabaseClient) {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const [recent, counts, calls] = await Promise.all([
    admin.from("app_diagnostic_events").select("id,kind,phone,platform,app_version,build,detail,created_at")
      .gte("created_at", since).order("created_at", { ascending: false }).limit(50),
    readAll((a, b) => admin.from("app_diagnostic_events").select("kind").gte("created_at", since).order("created_at").range(a, b)),
    readAll((a, b) => admin.from("call_sessions").select("status,connected_at").gte("created_at", since).order("created_at").range(a, b)),
  ]);
  if (recent.error) throw recent.error;
  const rows = recent.data || [];
  const phones = [...new Set(rows.map((row) => row.phone).filter(Boolean))];
  const { data: profiles, error: profileError } = phones.length
    ? await admin.from("phone_profiles").select("phone,display_name").in("phone", phones)
    : { data: [], error: null };
  if (profileError) throw profileError;
  const names = new Map((profiles || []).map((profile) => [profile.phone, profile.display_name]));
  const tally = (list: Row[], key: string) => list.reduce<Record<string, number>>((total, row) => {
    const value = String(row[key] ?? "unknown");
    total[value] = (total[value] || 0) + 1;
    return total;
  }, {});
  return {
    events: tally(counts, "kind"),
    calls: { ...tally(calls, "status"), answered: calls.filter((row) => row.connected_at).length, total: calls.length },
    items: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      phone: row.phone,
      name: row.phone ? names.get(row.phone) || null : null,
      platform: row.platform,
      app_version: row.app_version,
      build: row.build,
      summary: eventSummary(String(row.kind), (row.detail || {}) as Record<string, unknown>),
      created_at: row.created_at,
    })),
    checked_at: new Date().toISOString(),
  };
}

export function validPhone(value: unknown) {
  return typeof value === "string" && /^\+\d{8,15}$/.test(value.trim()) ? value.trim() : "";
}

export async function memberActivity(admin: SupabaseClient, phone: string, pages: string[]) {
  const reportedId = `phone_${phone.slice(1)}`;
  const seeMoney = pages.includes("Payments") || pages.includes("Payouts");
  const [profile, wallet, recentCalls, allCalls, payments, withdrawals, earnings, reportsAgainst, reportsBy, tickets, deletion, hostApplication, audit] = await Promise.all([
    admin.from("phone_profiles").select("phone,display_name,username,gender,city,avatar_url,created_at").eq("phone", phone).maybeSingle(),
    admin.from("phone_wallets").select("coins,earnings_paise,updated_at").eq("phone", phone).maybeSingle(),
    admin.from("call_sessions").select("id,caller_phone,host_phone,call_type,status,duration_seconds,created_at,connected_at,ended_at")
      .or(`caller_phone.eq.${phone},host_phone.eq.${phone}`).order("created_at", { ascending: false }).limit(25),
    readAll((a, b) => admin.from("call_sessions").select("caller_phone,status,duration_seconds").or(`caller_phone.eq.${phone},host_phone.eq.${phone}`).order("created_at").range(a, b)),
    admin.from("phone_payment_orders").select("id,coins,amount_paise,status,created_at,captured_at,credited_at,provider_order_id").eq("phone", phone).order("created_at", { ascending: false }).limit(50),
    admin.from("phone_host_withdrawals").select("id,amount_paise,status,payout_reference,created_at,updated_at").eq("host_phone", phone).order("created_at", { ascending: false }).limit(50),
    readAll((a, b) => admin.from("phone_host_earnings_ledger").select("earnings_paise").eq("host_phone", phone).order("created_at").range(a, b)),
    admin.from("safety_reports").select("id,reporter_name,reason,status,created_at").eq("reported_user_id", reportedId).order("created_at", { ascending: false }).limit(20),
    admin.from("safety_reports").select("id,reported_user_name,reason,status,created_at").eq("reporter_phone", phone).order("created_at", { ascending: false }).limit(20),
    admin.from("phone_support_tickets").select("id,subject,category,status,created_at,updated_at").eq("phone", phone).order("created_at", { ascending: false }).limit(20),
    admin.from("phone_account_deletion_requests").select("status,requested_at,scheduled_for").eq("phone", phone).order("requested_at", { ascending: false }).limit(1),
    admin.from("host_applications").select("id,status,submitted_at,reviewed_at").eq("phone", phone).order("submitted_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("admin_audit_logs").select("id,action,entity_type,created_at,admin_user_id").eq("entity_id", phone).order("created_at", { ascending: false }).limit(25),
  ]);
  const failed = [profile, wallet, recentCalls, payments, withdrawals, reportsAgainst, reportsBy, tickets, deletion, hostApplication, audit].find((result) => result.error);
  if (failed?.error) throw failed.error;
  if (!profile.data) throw new Error("Member not found.");

  // Host applications are audited by application id rather than phone.
  let applicationAudit: Row[] = [];
  if (hostApplication.data?.id) {
    const { data, error } = await admin.from("admin_audit_logs").select("id,action,entity_type,created_at,admin_user_id")
      .eq("entity_id", hostApplication.data.id).order("created_at", { ascending: false }).limit(25);
    if (error) throw error;
    applicationAudit = data || [];
  }

  const callRows = (recentCalls.data || []) as Row[];
  const otherPhones = [...new Set(callRows.map((call) => call.caller_phone === phone ? call.host_phone : call.caller_phone))] as string[];
  const { data: others, error: othersError } = otherPhones.length
    ? await admin.from("phone_profiles").select("phone,display_name").in("phone", otherPhones)
    : { data: [], error: null };
  if (othersError) throw othersError;
  const otherNames = new Map((others || []).map((row) => [row.phone, row.display_name]));

  const captured = (payments.data || []).filter((row) => row.status === "captured");
  const completedWithdrawals = (withdrawals.data || []).filter((row) => row.status === "completed");
  const totals = {
    calls_made: allCalls.filter((row) => row.caller_phone === phone).length,
    calls_received: allCalls.filter((row) => row.caller_phone !== phone).length,
    calls_connected: allCalls.filter((row) => Number(row.duration_seconds || 0) > 0).length,
    talk_seconds: allCalls.reduce((sum, row) => sum + Math.max(0, Number(row.duration_seconds || 0)), 0),
    payments_captured: captured.length,
    spent_paise: captured.reduce((sum, row) => sum + Number(row.amount_paise || 0), 0),
    coins_bought: captured.reduce((sum, row) => sum + Number(row.coins || 0), 0),
    earned_paise: earnings.reduce((sum, row) => sum + Number(row.earnings_paise || 0), 0),
    withdrawn_paise: completedWithdrawals.reduce((sum, row) => sum + Number(row.amount_paise || 0), 0),
    reports_against: (reportsAgainst.data || []).length,
    reports_made: (reportsBy.data || []).length,
    tickets: (tickets.data || []).length,
  };

  const timeline: Row[] = [];
  for (const call of callRows) {
    const outgoing = call.caller_phone === phone;
    const other = String(outgoing ? call.host_phone : call.caller_phone);
    timeline.push({ kind: "call", at: call.created_at, title: `${call.call_type === "video" ? "Video" : "Audio"} call ${outgoing ? "to" : "from"} ${otherNames.get(other) || other}`, status: call.status, seconds: call.duration_seconds });
  }
  if (seeMoney) {
    for (const payment of payments.data || []) timeline.push({ kind: "payment", at: payment.created_at, title: `Bought ${payment.coins} coins`, status: payment.status, amount_paise: payment.amount_paise });
    for (const payout of withdrawals.data || []) timeline.push({ kind: "withdrawal", at: payout.created_at, title: "Withdrawal request", status: payout.status, amount_paise: payout.amount_paise });
  }
  for (const report of reportsAgainst.data || []) timeline.push({ kind: "report", at: report.created_at, title: `Reported by ${report.reporter_name}: ${report.reason}`, status: report.status });
  for (const report of reportsBy.data || []) timeline.push({ kind: "report", at: report.created_at, title: `Reported ${report.reported_user_name}: ${report.reason}`, status: report.status });
  for (const ticket of tickets.data || []) timeline.push({ kind: "support", at: ticket.created_at, title: `Support: ${ticket.subject}`, status: ticket.status });
  for (const entry of [...(audit.data || []), ...applicationAudit]) timeline.push({ kind: "admin", at: entry.created_at, title: String(entry.action).replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase()), admin_user_id: entry.admin_user_id });
  if (hostApplication.data?.submitted_at) timeline.push({ kind: "host", at: hostApplication.data.submitted_at, title: "Host application submitted", status: hostApplication.data.status });
  timeline.push({ kind: "joined", at: profile.data.created_at, title: "Joined Aasai Talk" });
  timeline.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  return {
    profile: profile.data,
    wallet: wallet.data ? { coins: wallet.data.coins, earnings_paise: seeMoney ? wallet.data.earnings_paise : null, updated_at: wallet.data.updated_at } : null,
    host_status: hostApplication.data?.status || null,
    deletion: deletion.data?.[0] || null,
    totals: seeMoney ? totals : { ...totals, spent_paise: null, earned_paise: null, withdrawn_paise: null },
    timeline: timeline.slice(0, 80),
  };
}

export async function auditLogs(admin: SupabaseClient, body: Row) {
  const actionFilter = typeof body.filter_action === "string" ? body.filter_action.trim() : "";
  const adminFilter = typeof body.filter_admin === "string" ? body.filter_admin.trim() : "";
  const entityFilter = typeof body.filter_entity === "string" ? body.filter_entity.trim() : "";
  const from = typeof body.from_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.from_date) ? body.from_date : "";
  const to = typeof body.to_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.to_date) ? body.to_date : "";
  let query = admin.from("admin_audit_logs").select("id,admin_user_id,action,entity_type,entity_id,before_state,after_state,created_at")
    .order("created_at", { ascending: false }).limit(500);
  if (actionFilter) query = query.eq("action", actionFilter);
  if (adminFilter) query = query.eq("admin_user_id", adminFilter);
  if (entityFilter) query = query.eq("entity_type", entityFilter);
  // Dates are the admin's calendar days in India.
  if (from) query = query.gte("created_at", new Date(Date.parse(`${from}T00:00:00.000Z`) - IST_OFFSET_MS).toISOString());
  if (to) query = query.lt("created_at", new Date(Date.parse(`${to}T00:00:00.000Z`) - IST_OFFSET_MS + 86400000).toISOString());
  const [{ data, error }, { data: users, error: usersError }, actions] = await Promise.all([
    query,
    admin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
    readAll((a, b) => admin.from("admin_audit_logs").select("action,entity_type,admin_user_id").order("created_at", { ascending: false }).range(a, b)),
  ]);
  if (error) throw error;
  if (usersError) throw usersError;
  const emails = new Map(users.users.map((account) => [account.id, account.email || ""]));
  return {
    items: (data || []).map((row) => ({ ...row, admin_email: emails.get(row.admin_user_id) || null })),
    filters: {
      actions: [...new Set(actions.map((row) => String(row.action)))].sort(),
      entities: [...new Set(actions.map((row) => String(row.entity_type)))].sort(),
      admins: [...new Set(actions.map((row) => String(row.admin_user_id)))]
        .map((id) => ({ id, email: emails.get(id) || id })),
    },
  };
}
