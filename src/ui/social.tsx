import { useAuth } from "@/data/auth";
import { fetchPhoneConversations, fetchPhoneMessages, markPhoneConversationRead, sendPhoneMessage, subscribeToAllPhoneMessages, subscribeToPhoneMessages, type PhoneMessage } from "@/data/chat";
import { appIsVisible, fetchPhoneCallHistory } from "@/data/call-sessions";
import { callCoinsPerMinute, callDiamondsPerMinute, callHeartsLabel, MESSAGE_COINS } from "@/data/pricing";
import {
  fetchHostEarningsSummary,
  fetchHostRating,
  fetchHostUsualHours,
  fetchPhoneHostDashboard,
  saveHostUsualHours,
  type HostDashboard,
  type HostEarningsSummary,
} from "@/data/host-dashboard";
import {
  fetchHostMaleMembers,
  type HostMaleMember,
} from "@/data/host-members";
import { fetchHostPresenceSettings } from "@/data/host-presence";
import { formatClockMinutes, formatUsualHours } from "@/data/directory";
import { fetchHostOnlineAlerts, setHostOnlineAlert } from "@/data/host-online-alerts";
import { profileLanguages } from "@/data/profile-options";
import { sendPushEvent } from "@/data/push-notifications";
import { usePhoneHostCallCapabilities } from "@/hooks/use-phone-host-call-capabilities";
import { router, useFocusEffect } from "expo-router";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Animated, Image, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from "react-native";
import { useRefreshPeople } from '../data/sample-workspace';
import {
  Avatar,
  Badge,
  Button,
  Card,
  Chip,
  Chips,
  Empty,
  Field,
  Grid,
  go,
  Icon,
  IconButton,
  LoadingCards,
  Notice,
  presenceText,
  Row,
  s,
  Section,
  Shell,
  T,
  UserCard,
  SettingsGroup,
  Setting,
  type IconName,
  useLayout,
  haptic,
  presenceColor,
  initialsOf,
  StatusPill,
} from "./components";
import { useLanguage } from "./language";
import { coins, defaultFacets, formatTalkDuration, people, personFor, useDemo } from "./store";
import { colors as c , brandGradient, space } from "./theme";
import { GradientFill, gradients } from "./gradient";

const formatCallTime = formatTalkDuration;
const formatRupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const normalizeLanguage = (language: string) => language.trim().toLocaleLowerCase();

function chatDateKey(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "unknown";
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function formatChatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  const today = new Date();
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startYesterday = startToday - 86_400_000;
  if (date.getTime() >= startToday) return "Today";
  if (date.getTime() >= startYesterday) return "Yesterday";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

function formatChatTimestamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Time unavailable";
  return `${formatChatDate(value)}, ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function HostMemberAction({
  icon,
  label,
  disabled = false,
  primary = false,
  onPress,
}: {
  icon: "message-circle" | "phone" | "video";
  label: string;
  disabled?: boolean;
  primary?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 38,
        borderRadius: 12,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: disabled ? c.surface : primary ? c.mint : c.low,
        borderWidth: 1,
        borderColor: disabled || !primary ? c.line : c.mint,
        opacity: disabled ? 0.55 : pressed ? 0.76 : 1,
      })}
    >
      <Icon
        name={icon}
        size={17}
        color={disabled ? c.muted : primary ? c.ink : c.text}
      />
    </Pressable>
  );
}

function HostMaleMemberCard({
  member,
  callOptions,
}: {
  member: HostMaleMember;
  callOptions: { online: boolean; audio: boolean; video: boolean };
}) {
  const [failedPhoto, setFailedPhoto] = useState(false);
  const memberId = `phone_${member.phone.replace(/\D/g, "")}`;
  const memberAvailable = member.availability === "Available";
  const audioAffordable = member.availableCoins >= callCoinsPerMinute("audio");
  const videoAffordable = member.availableCoins >= callCoinsPerMinute("video");
  const audioEnabled = callOptions.online && callOptions.audio && memberAvailable && audioAffordable;
  const videoEnabled = callOptions.online && callOptions.video && memberAvailable && videoAffordable;
  const availabilityLabel = memberAvailable ? "Online" : member.availability === "Busy" ? "On a call" : "Offline";
  const availabilityColor = memberAvailable ? c.success : member.availability === "Busy" ? c.warning : c.offline;
  const callHint = !callOptions.online
    ? "Go online to call"
    : !memberAvailable
      ? `${availabilityLabel} now`
      : (callOptions.audio && !audioAffordable) || (callOptions.video && !videoAffordable)
        ? "Low coin balance"
        : "";
  const meta = [member.city, member.languages.join(", ")].filter(Boolean).join(" · ") || "Member";

  return (
    <View
      style={{
        flex: 1,
        borderRadius: 18,
        overflow: "hidden",
        backgroundColor: c.low,
        borderWidth: 1,
        borderColor: c.line,
      }}
    >
      <View style={{ width: "100%", aspectRatio: 1, backgroundColor: c.high }}>
        {member.photoUrl && !failedPhoto ? (
          <Image
            source={{ uri: member.photoUrl }}
            resizeMode="cover"
            accessibilityLabel={`${member.displayName} profile photo`}
            style={StyleSheet.absoluteFill}
            onError={() => setFailedPhoto(true)}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}>
            <View
              style={{
                width: 72,
                height: 72,
                borderRadius: 36,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.surface,
              }}
            >
              <T bold size={28} color={c.mint}>{initialsOf(member.displayName)}</T>
            </View>
          </View>
        )}
        <View
          style={{
            position: "absolute",
            top: 8,
            left: 8,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 99,
            backgroundColor: c.scrim,
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: availabilityColor }} />
          <T size={10.5} bold color="#fff" numberOfLines={1}>{availabilityLabel}</T>
        </View>
        <View
          style={{
            position: "absolute",
            bottom: 8,
            right: 8,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 8,
            paddingVertical: 4,
            borderRadius: 99,
            backgroundColor: c.scrim,
          }}
        >
          <Icon name="database" size={11} color={c.coin} />
          <T size={10.5} bold color="#fff" numberOfLines={1}>{coins(member.availableCoins)}</T>
        </View>
      </View>
      <View style={{ flex: 1, padding: 11, gap: 6 }}>
        <View style={{ gap: 2 }}>
          <T size={15} bold color={c.text} numberOfLines={1}>
            {member.displayName}{member.age ? `, ${member.age}` : ""}
          </T>
          <T size={11} color={c.secondary} numberOfLines={1}>{meta}</T>
        </View>
        <T size={11.5} color={c.secondary} numberOfLines={2} style={{ minHeight: 30, lineHeight: 15 }}>
          {member.bio || "Ready to meet and chat."}
        </T>
        <View style={{ flexDirection: "row", gap: 5, height: 20, overflow: "hidden" }}>
          {member.interests.slice(0, 3).map((interest) => (
            <View
              key={interest}
              style={{
                flexShrink: 1,
                borderRadius: 99,
                backgroundColor: c.high,
                paddingHorizontal: 7,
                justifyContent: "center",
              }}
            >
              <T size={9.5} color={c.secondary} numberOfLines={1}>{interest}</T>
            </View>
          ))}
        </View>
        <View style={{ flex: 1 }} />
        <Row style={{ gap: 6 }}>
          <HostMemberAction
            icon="message-circle"
            label={`Message ${member.displayName}`}
            onPress={() => go(`/chat/${memberId}`)}
          />
          {callOptions.audio ? (
            <HostMemberAction
              icon="phone"
              label={`Audio call ${member.displayName}`}
              primary
              disabled={!audioEnabled}
              onPress={() =>
                go(`/calls/outgoing/${memberId}?type=audio&name=${encodeURIComponent(member.displayName)}`)
              }
            />
          ) : null}
          {callOptions.video ? (
            <HostMemberAction
              icon="video"
              label={`Video call ${member.displayName}`}
              disabled={!videoEnabled}
              onPress={() =>
                go(`/calls/outgoing/${memberId}?type=video&name=${encodeURIComponent(member.displayName)}`)
              }
            />
          ) : null}
        </Row>
        <T size={10} color={callOptions.online ? c.warning : c.muted} numberOfLines={1} style={{ height: 14, textAlign: "center" }}>
          {callHint}
        </T>
      </View>
    </View>
  );
}

function HostDashboardHome() {
  const auth = useAuth();
  const d = useDemo();
  const { translate } = useLanguage();
  const [dashboard, setDashboard] = useState<HostDashboard | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const loadDashboard = useCallback(() => {
    if (!auth.demoPhone) return Promise.resolve(null);
    return fetchPhoneHostDashboard(auth.demoPhone);
  }, [auth.demoPhone]);
  useFocusEffect(
    useCallback(() => {
      let focused = true;
      let loading = false;
      const refreshDashboard = async () => {
        if (loading || !auth.demoPhone) return;
        loading = true;
        try {
          const data = await loadDashboard();
          if (focused && data) {
            setDashboard(data);
            setError("");
          }
        } catch (cause) {
          if (focused)
            setError(cause instanceof Error ? cause.message : "Unable to load your host dashboard.");
        } finally {
          loading = false;
        }
      };
      void refreshDashboard();
      const interval = setInterval(() => void refreshDashboard(), 10000);
      return () => {
        focused = false;
        clearInterval(interval);
      };
    }, [auth.demoPhone, loadDashboard]),
  );
  const refresh = async () => {
    setRefreshing(true);
    try {
      const dashboardData = await loadDashboard();
      if (dashboardData) setDashboard(dashboardData);
      setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Unable to refresh your dashboard."); }
    finally { setRefreshing(false); }
  };
  const money = (paise?: number) => (dashboard && paise !== undefined ? formatRupees(paise) : "—");
  return (
    <Shell tab="Dashboard" wide refreshing={refreshing} onRefresh={refresh}>
      <View style={{ gap: 4 }}>
        <T variant="label" color={c.mint} style={{ letterSpacing: 0.8 }}>HOST DASHBOARD</T>
        <T variant="title">{d.profile.name ? `${translate("Hi")}, ${d.profile.name}` : "Welcome back"}</T>
        <T variant="callout" color={c.secondary}>
          {dashboard?.active_calls ? `${dashboard.active_calls} call${dashboard.active_calls === 1 ? "" : "s"} live now` : "Your call activity and earnings, live from your account."}
        </T>
      </View>
      {error ? <Notice error>{error}</Notice> : null}
      <Card style={{ backgroundColor: c.plum, borderColor: c.plum, gap: 6, overflow: "hidden" }}>
        <GradientFill spec={gradients.hero} />
        <T variant="label" color={c.overlayText}>AVAILABLE TO WITHDRAW</T>
        <T variant="display" color="#fff">{money(dashboard?.available_earnings_paise)}</T>
        <T size={12.5} color={c.overlayText}>You earn ₹5 per audio minute and ₹10 per video minute.</T>
        <Row style={{ marginTop: space.sm, flexWrap: "wrap" }}>
          <Button title="Withdraw earnings" icon="credit-card" size="sm" style={{ flexGrow: 1, minWidth: 150 }} onPress={() => go("/host/withdraw")} />
          <Button title="Call availability" icon="phone" size="sm" variant="secondary" style={{ flexGrow: 1, minWidth: 150 }} onPress={() => go("/profile/availability")} />
        </Row>
      </Card>
      <Section title="Today" />
      <Grid minItemWidth={150} maxColumns={4} gap={12}>
        <StatTile icon="phone-call" label="Connected calls" value={dashboard ? String(dashboard.today_calls) : "—"} detail={dashboard ? formatCallTime(dashboard.today_seconds) : "Loading…"} />
        <StatTile icon="trending-up" label="Earned today" value={money(dashboard?.today_earnings_paise)} detail="From completed calls" accent />
        <StatTile icon="phone-missed" label="Missed / declined" value={dashboard ? String(dashboard.missed_calls) : "—"} />
        <StatTile icon="radio" label="Live now" value={dashboard ? String(dashboard.active_calls) : "—"} />
      </Grid>
      <HostEarningsOverview />
      <Section title="All time" />
      <Grid minItemWidth={150} maxColumns={4} gap={12}>
        <StatTile icon="phone" label="Total calls" value={dashboard ? String(dashboard.total_calls) : "—"} />
        <StatTile icon="award" label="Total earnings" value={money(dashboard?.total_earnings_paise)} />
        <StatTile icon="download" label="Total withdrawn" value={money(dashboard?.total_withdrawn_paise)} />
        <StatTile icon="dollar-sign" label="Available" value={money(dashboard?.available_earnings_paise)} accent />
      </Grid>
      <SettingsGroup title="Host tools">
        <Setting title="Earnings & withdrawals" detail="Payout details and history" icon="credit-card" onPress={() => go("/host/withdraw")} />
        <Setting title="Call availability" detail="Choose audio and video calls" icon="phone" onPress={() => go("/profile/availability")} />
        <Setting title="Host status" detail="Application and verification" icon="settings" onPress={() => go("/host/status")} />
        <UsualHoursSetting />
      </SettingsGroup>
      <Section title="Recent activity" action="View calls" onPress={() => go("/calls")} />
      {dashboard?.recent_calls.length ? (
        <SettingsGroup>
          {dashboard.recent_calls.map((call) => {
            const contactName = call.caller_display_name || (call.caller_username ? `@${call.caller_username}` : "Caller");
            const label = call.status === "ended" ? `${call.call_type === "video" ? "Video" : "Audio"} call completed` : call.status === "missed" ? `Missed ${call.call_type} call` : "Call declined";
            return (
              <Setting
                key={call.id}
                icon={call.status === "ended" ? (call.call_type === "video" ? "video" : "phone") : "phone-missed"}
                danger={call.status !== "ended"}
                title={label}
                detail={`${contactName} · ${new Date(call.created_at).toLocaleDateString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}${call.status === "ended" ? ` · ${formatCallTime(call.duration_seconds)}` : ""}`}
                onPress={() => go(`/calls/detail/${call.id}`)}
              />
            );
          })}
        </SettingsGroup>
      ) : null}
      {dashboard && !dashboard.recent_calls.length && <Empty icon="phone" title="No calls yet" message="Your completed and missed call activity will appear here." />}
    </Shell>
  );
}

const shortDay = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

/** This week, this month, the Host's rating, and a 14-day earnings chart. */
function HostEarningsOverview() {
  const auth = useAuth();
  const [summary, setSummary] = useState<HostEarningsSummary | null>(null);
  const [rating, setRating] = useState<{ rating_avg: number | null; rating_count: number } | null>(null);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!auth.demoPhone) return;
      let focused = true;
      const load = () => {
        void fetchHostEarningsSummary(auth.demoPhone!)
          .then((data) => focused && setSummary(data))
          .catch(() => undefined);
        void fetchHostRating(auth.demoPhone!)
          .then((data) => focused && setRating(data))
          .catch(() => undefined);
      };
      load();
      const interval = setInterval(load, 60000);
      return () => {
        focused = false;
        clearInterval(interval);
      };
    }, [auth.demoPhone]),
  );
  const money = (paise?: number) => (summary && paise !== undefined ? formatRupees(paise) : "—");
  const days = summary?.days ?? [];
  const peak = Math.max(1, ...days.map((day) => day.earnings_paise));
  const shown = days.find((day) => day.date === selectedDay) ?? days[days.length - 1];
  const withdrawal = summary?.latest_withdrawal;
  const payoutText = summary && summary.pending_payout_paise > 0
    ? `${formatRupees(summary.pending_payout_paise)} is being paid out${withdrawal?.review_due_at ? ` · expected by ${new Date(withdrawal.review_due_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : ""}`
    : "";
  return (
    <>
      <Section title="Earnings" />
      <Grid minItemWidth={150} maxColumns={3} gap={12}>
        <StatTile icon="calendar" label="This week" value={money(summary?.week_paise)} detail="Since Monday" accent />
        <StatTile icon="bar-chart-2" label="This month" value={money(summary?.month_paise)} />
        <StatTile
          icon="star"
          label="Your rating"
          value={rating?.rating_avg ? `★ ${rating.rating_avg.toFixed(1)}` : "—"}
          detail={rating ? (rating.rating_avg ? `From ${rating.rating_count} ratings (last 6 months)` : `Shown after 5 ratings · ${rating.rating_count} so far`) : "Loading…"}
        />
      </Grid>
      {days.length ? (
        <Card style={{ gap: space.sm }}>
          <Row style={{ justifyContent: "space-between", alignItems: "baseline" }}>
            <T variant="label" color={c.secondary}>LAST 14 DAYS</T>
            {shown ? (
              <T size={12.5} color={c.secondary}>
                {shortDay(shown.date)} · <T size={12.5} bold color={c.text}>{formatRupees(shown.earnings_paise)}</T> · {shown.calls} call{shown.calls === 1 ? "" : "s"}
              </T>
            ) : null}
          </Row>
          <View
            accessibilityLabel={`Earnings for the last 14 days. Highest ${formatRupees(peak)}.`}
            style={{ flexDirection: "row", alignItems: "flex-end", height: 120, gap: 2 }}
          >
            {days.map((day) => {
              const active = shown?.date === day.date;
              const height = day.earnings_paise > 0 ? Math.max(4, Math.round((day.earnings_paise / peak) * 116)) : 2;
              return (
                <Pressable
                  key={day.date}
                  accessibilityRole="button"
                  accessibilityLabel={`${shortDay(day.date)}: ${formatRupees(day.earnings_paise)}, ${day.calls} calls`}
                  onPress={() => setSelectedDay(day.date)}
                  style={{ flex: 1, height: "100%", justifyContent: "flex-end" }}
                >
                  <View
                    style={{
                      height,
                      borderTopLeftRadius: 4,
                      borderTopRightRadius: 4,
                      backgroundColor: day.earnings_paise > 0 ? c.mint : c.high,
                      opacity: day.earnings_paise > 0 && !active ? 0.55 : 1,
                    }}
                  />
                </Pressable>
              );
            })}
          </View>
          <Row style={{ justifyContent: "space-between" }}>
            <T size={11} color={c.muted}>{shortDay(days[0].date)}</T>
            <T size={11} color={c.muted}>Today</T>
          </Row>
        </Card>
      ) : null}
      {payoutText ? <Notice tone="info" title="Payout in progress">{payoutText}</Notice> : null}
    </>
  );
}

const HOUR_STEP = 30;
const stepMinutes = (value: number, delta: number) => (value + delta + 1440) % 1440;

/** Hosts tell members when they're usually online (India time). */
function UsualHoursSetting() {
  const auth = useAuth();
  const [hours, setHours] = useState<{ start: number | null; end: number | null } | null>(null);
  const [editing, setEditing] = useState<{ start: number; end: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!auth.demoPhone) return;
    void fetchHostUsualHours(auth.demoPhone).then(setHours).catch(() => undefined);
  }, [auth.demoPhone]);
  const save = async (start: number | null, end: number | null) => {
    if (!auth.demoPhone) return;
    setSaving(true);
    setError("");
    try {
      await saveHostUsualHours(auth.demoPhone, start, end);
      setHours({ start, end });
      setEditing(null);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "We couldn't save your hours.");
    } finally {
      setSaving(false);
    }
  };
  const label = hours ? formatUsualHours(hours.start, hours.end) : "";
  const stepper = (title: string, value: number, onChange: (next: number) => void) => (
    <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
      <T size={15}>{title}</T>
      <Row style={{ gap: space.sm, alignItems: "center" }}>
        <IconButton icon="minus" label={`${title} earlier`} onPress={() => onChange(stepMinutes(value, -HOUR_STEP))} />
        <T size={16} bold style={{ minWidth: 76, textAlign: "center" }}>{formatClockMinutes(value)}</T>
        <IconButton icon="plus" label={`${title} later`} onPress={() => onChange(stepMinutes(value, HOUR_STEP))} />
      </Row>
    </Row>
  );
  return (
    <>
      <Setting
        title="Usual online hours"
        detail={label ? label.replace("Usually online ", "") : "Tell members when to find you"}
        icon="clock"
        onPress={() => setEditing({ start: hours?.start ?? 20 * 60, end: hours?.end ?? 23 * 60 })}
      />
      <Modal transparent visible={!!editing} animationType="fade" onRequestClose={() => setEditing(null)}>
        <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: c.scrim }}>
          {editing ? (
            <View style={{ backgroundColor: c.low, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: space.lg, gap: space.md, width: "100%", maxWidth: 520, alignSelf: "center" }}>
              <T size={20} bold>Usual online hours</T>
              <T size={13} color={c.secondary}>Members see this on your profile when you're offline. India time.</T>
              {stepper("From", editing.start, (start) => setEditing({ ...editing, start }))}
              {stepper("To", editing.end, (end) => setEditing({ ...editing, end }))}
              {error ? <Notice error>{error}</Notice> : null}
              <Row style={{ gap: space.sm }}>
                {hours?.start != null ? (
                  <Button title="Clear" variant="ghost" style={{ flex: 1 }} disabled={saving} onPress={() => void save(null, null)} />
                ) : null}
                <Button title="Cancel" variant="secondary" style={{ flex: 1 }} disabled={saving} onPress={() => setEditing(null)} />
                <Button title={saving ? "Saving…" : "Save"} style={{ flex: 1 }} disabled={saving || editing.start === editing.end} onPress={() => void save(editing.start, editing.end)} />
              </Row>
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

function StatTile({ icon, label, value, detail, accent }: { icon: IconName; label: string; value: string; detail?: string; accent?: boolean }) {
  return (
    <Card style={{ gap: 6, padding: 14, minHeight: 112 }}>
      <View style={{ width: 32, height: 32, borderRadius: 10, backgroundColor: accent ? c.successSurface : c.high, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={16} color={accent ? c.success : c.mint} />
      </View>
      <T variant="label" color={c.secondary}>{label}</T>
      <T variant="title" color={accent ? c.success : c.text}>{value}</T>
      {detail ? <T variant="caption" color={c.muted}>{detail}</T> : null}
    </Card>
  );
}

function HostDirectoryUnavailable({ title = "Host dashboard" }: { title?: string }) {
  return (
    <Shell title={title}>
      <Card style={{ gap: 12 }}>
        <View
          style={{
            width: 46,
            height: 46,
            borderRadius: 23,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: c.high,
          }}
        >
          <Icon name="phone-call" color={c.mint} size={22} />
        </View>
        <T size={20} bold>Hosts receive calls</T>
        <T color={c.secondary}>
          Member search is available to male accounts. Approved Hosts can use
          the Explore tab to find online members and start calls.
        </T>
        <Button title="Go to Host dashboard" onPress={() => go("/explore")} />
      </Card>
    </Shell>
  );
}

function HostAccountClosedHome({ removed }: { removed: boolean }) {
  return (
    <Shell tab="Dashboard">
      <Card style={[{ borderWidth: 0, gap: 14, overflow: "hidden" }, brandGradient(true)] as never}>
        <GradientFill spec={gradients.brandDark} />
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ backgroundColor: c.champagne, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
            <T mono size={10} bold color={c.deep}>HOST ACCOUNT</T>
          </View>
          <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.12)" }}>
            <Icon name={removed ? "x-circle" : "pause-circle"} color={c.champagne} size={21} />
          </View>
        </Row>
        <View style={{ gap: 5 }}>
          <T variant="title" color="#ffffff">{removed ? "Your Host account has been removed" : "Your Host account is inactive"}</T>
          <T size={13} color={c.overlayText}>
            {removed
              ? "Our team has removed this Host account. You can't receive calls or appear in Explore."
              : "Our team has paused this Host account. While it is inactive you can't receive calls and members can't see you in Explore."}
          </T>
        </View>
        <Row style={{ flexWrap: "wrap", gap: 7 }}>
          {["No incoming calls", "Hidden from Explore"].map((item) => (
            <View key={item} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.12)" }}><T mono size={11} color="#ffffff">{item}</T></View>
          ))}
        </Row>
        <Button title="Contact support" icon="help-circle" onPress={() => go("/settings/help")} />
      </Card>
      <Card>
        <T size={18} bold>What you can do</T>
        <T color={c.secondary}>
          {removed
            ? "If you think this is a mistake, contact support. Please don't create a new Host application — our team can restore your existing account and its history."
            : "Contact support to find out why and to ask for your account to be reactivated. Your earnings and history are kept safe. This screen updates on its own once your account is active again."}
        </T>
      </Card>
    </Shell>
  );
}

function HostJourneyHome() {
  const d = useDemo();
  if (d.hostStatus === "inactive" || d.hostStatus === "archived")
    return <HostAccountClosedHome removed={d.hostStatus === "archived"} />;
  const pending = d.hostStatus === "pending";
  return (
    <Shell tab="Dashboard">
      <Card style={[{ borderWidth: 0, gap: 14, overflow: "hidden" }, brandGradient(true)] as never}>
        <GradientFill spec={gradients.brandDark} />
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ backgroundColor: c.champagne, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 }}>
            <T mono size={10} bold color={c.deep}>HOST DASHBOARD</T>
          </View>
          <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.12)" }}>
            <Icon name={pending ? "clock" : "star"} color={c.champagne} size={21} />
          </View>
        </Row>
        <View style={{ gap: 5 }}>
          <T variant="title" color="#ffffff">{pending ? "Your Host application is under review" : "Start your Host journey"}</T>
          <T size={13} color={c.overlayText}>
            {pending
              ? "We are checking your details. We’ll notify you as soon as your Host account is ready."
              : "Complete your verification to receive calls and earn through audio and video conversations."}
          </T>
        </View>
        <Row style={{ flexWrap: "wrap", gap: 7 }}>
          {(pending ? ["Application submitted", "Review in progress"] : ["Profile verification", "Secure payouts", "Flexible hours"]).map((item) => (
            <View key={item} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.12)" }}><T mono size={11} color="#ffffff">{item}</T></View>
          ))}
        </Row>
        <Button title={pending ? "View application status" : "Complete Host application"} icon={pending ? "clock" : "arrow-right"} onPress={() => go(pending ? "/host/status" : "/host/apply")} />
      </Card>
      <Card>
        <T size={18} bold>{pending ? "What happens next" : "Become ready to receive calls"}</T>
        <T color={c.secondary}>
          {pending
            ? "Our team will verify your profile and payout details. Once approved, your dashboard, earnings, and Host call tools will unlock here."
            : "Add the required Host details, a profile photo, verification documents, and a payout method. You can check your progress any time."}
        </T>
      </Card>
      <Button title="Need help? Contact support" variant="secondary" icon="help-circle" onPress={() => go("/settings/help")} />
    </Shell>
  );
}

export function HostExplore() {
  const auth = useAuth();
  const d = useDemo();
  const [members, setMembers] = useState<HostMaleMember[]>([]);
  const [callOptions, setCallOptions] = useState({
    online: false,
    audio: false,
    video: false,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!auth.demoPhone || d.hostStatus !== "approved") return;
    const [onlineMembers, settings] = await Promise.all([
      fetchHostMaleMembers(),
      fetchHostPresenceSettings(await auth.getIdentityToken()),
    ]);
    setMembers(onlineMembers);
    setCallOptions({
      online: settings.acceptingCalls,
      audio: settings.canAcceptAudioCalls && settings.acceptingAudioCalls,
      video: settings.canAcceptVideoCalls && settings.acceptingVideoCalls,
    });
    setError("");
  }, [auth.demoPhone, auth.getIdentityToken, d.hostStatus]);

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      let loadingRequest = false;
      const refreshMembers = async () => {
        if (!focused || loadingRequest) return;
        loadingRequest = true;
        try {
          await load();
        } catch (cause) {
          if (focused)
            setError(
              cause instanceof Error
                ? cause.message
                : "Unable to load members.",
            );
        } finally {
          loadingRequest = false;
          if (focused) setLoading(false);
        }
      };
      setLoading(true);
      void refreshMembers();
      const interval = setInterval(() => void refreshMembers(), 10000);
      return () => {
        focused = false;
        clearInterval(interval);
      };
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to refresh members.",
      );
    } finally {
      setRefreshing(false);
    }
  };

  if (d.hostStatus !== "approved") {
    return (
      <Shell title="Explore">
        <Notice error>An approved Host account is required to view members.</Notice>
        <Button title="Go to Host dashboard" onPress={() => go("/explore")} />
      </Shell>
    );
  }

  return (
    <Shell
      tab="Explore"
      wide
      refreshing={refreshing}
      onRefresh={refresh}
      onHostAvailabilityChange={(online) =>
        setCallOptions((current) => (current.online === online ? current : { ...current, online }))
      }
    >
      <Row style={{ justifyContent: "space-between", alignItems: "center", paddingHorizontal: 2 }}>
        <View style={{ gap: 1 }}>
          <T size={21} bold>Discover</T>
          <T size={12} color={c.secondary}>
            {members.length ? `${members.length} members` : "Find someone to talk to"}
          </T>
        </View>
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 14,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: c.high,
          }}
        >
          <Icon name="users" size={18} color={c.mint} />
        </View>
      </Row>
      {!callOptions.online ? (
        <Notice tone="warning" title="You are offline">
          Turn on the Online switch at the top of the screen to call members.
          You can still send messages while offline.
        </Notice>
      ) : null}
      {error ? <Notice error>{error}</Notice> : null}
      {loading ? (
        <LoadingCards count={3} />
      ) : members.length ? (
        <Grid minItemWidth={160} maxColumns={5} gap={12}>
          {members.map((member) => (
            <HostMaleMemberCard
              key={member.phone}
              member={member}
              callOptions={callOptions}
            />
          ))}
        </Grid>
      ) : (
        <Empty
          icon="users"
          title="No members to show"
          message="Eligible male members will appear here with their online status and available coin balances."
          action="Refresh"
          onPress={() => void refresh()}
        />
      )}
    </Shell>
  );
}

/** Hosts the member called recently, one tap from Explore. */
function CallAgainRow() {
  const auth = useAuth();
  const d = useDemo();
  const [hostIds, setHostIds] = useState<string[]>([]);
  useFocusEffect(
    useCallback(() => {
      if (!auth.demoPhone || d.profile.gender !== "Male") return;
      let focused = true;
      void fetchPhoneCallHistory(auth.demoPhone)
        .then((rows) => {
          if (!focused) return;
          const ids: string[] = [];
          for (const row of rows) {
            if (!row.counterpart_is_host) continue;
            const id = `phone_${row.other_phone.replace(/\D/g, "")}`;
            if (!ids.includes(id)) ids.push(id);
            if (ids.length >= 8) break;
          }
          setHostIds(ids);
        })
        .catch(() => undefined);
      return () => {
        focused = false;
      };
    }, [auth.demoPhone, d.profile.gender]),
  );
  const hosts = hostIds
    .map((id) => people.find((person) => person.id === id))
    .filter((person): person is NonNullable<typeof person> => !!person && !d.blocked.includes(person.id));
  if (!hosts.length) return null;
  return (
    <View style={{ gap: space.sm }}>
      <T variant="label" color={c.secondary}>CALL AGAIN</T>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.md, paddingRight: space.md }}>
        {hosts.map((person) => (
          <Pressable
            key={person.id}
            accessibilityRole="button"
            accessibilityLabel={`${person.name}, ${person.status}. Open profile`}
            onPress={() => go(`/user/${person.id}`)}
            style={{ alignItems: "center", gap: 4, width: 68 }}
          >
            <View>
              <Avatar person={person} size={56} />
              <View
                style={{
                  position: "absolute", right: 1, bottom: 1, width: 14, height: 14, borderRadius: 7,
                  borderWidth: 2, borderColor: c.background,
                  backgroundColor: person.status === "Available" ? c.success : person.status === "Busy" ? c.warning : c.muted,
                }}
              />
            </View>
            <T size={12} numberOfLines={1} style={{ maxWidth: 68 }}>{person.name}</T>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

export function Discovery({ mode = "explore" }: { mode?: string }) {
  const d = useDemo();
  const refreshPeople = useRefreshPeople();
  const isHostAccount = d.profile.gender === "Female";
  const isHost = isHostAccount && d.hostStatus === "approved";
  const wideLayout = useWindowDimensions().width >= 768;
  const [refreshing, setRefreshing] = useState(false);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [newlyAvailableCount, setNewlyAvailableCount] = useState(0);
  const knownAvailableRef = useRef<Set<string> | null>(null);
  const availabilityNoticeY = useRef(new Animated.Value(-72)).current;
  const searching = mode === "search";
  const favorites = mode === "favorites";
  useEffect(() => {
    if ((mode !== "search" && mode !== "explore" && mode !== "favorites") || isHostAccount)
      return;
    let mounted = true;
    let loading = false;
    const refreshDirectoryPresence = async (force = false) => {
      if (!mounted || loading || (!force && !appIsVisible())) return;
      loading = true;
      try {
        // This updates every visible status (available, busy, and offline),
        // not just new people. It keeps separate browser sessions in sync.
        const directory = await refreshPeople();
        if (!mounted) return;
        const availableNow = new Set(
          directory
            .filter((person) => person.status === "Available")
            .map((person) => person.id),
        );
        const known = knownAvailableRef.current;
        knownAvailableRef.current = availableNow;
        if (!known) return;
        const additions = [...availableNow].filter((id) => !known.has(id));
        if (!additions.length) return;
        setNewlyAvailableCount(additions.length);
        Animated.timing(availabilityNoticeY, {
          toValue: 0,
          duration: 260,
          useNativeDriver: true,
        }).start();
      } catch (error) {
        console.warn("Unable to refresh people presence:", error);
      } finally {
        loading = false;
        if (mounted) setDirectoryLoading(false);
      }
    };
    void refreshDirectoryPresence(true);
    const interval = setInterval(() => void refreshDirectoryPresence(), 10000);
    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [availabilityNoticeY, isHostAccount, mode, refreshPeople]);
  const refreshPeopleList = useCallback(async () => {
    setRefreshing(true);
    try {
      d.refreshSlabs();
      const directory = await refreshPeople();
      knownAvailableRef.current = new Set(
        directory
          .filter((person) => person.status === "Available")
          .map((person) => person.id),
      );
      setNewlyAvailableCount(0);
      Animated.timing(availabilityNoticeY, {
        toValue: -72,
        duration: 180,
        useNativeDriver: true,
      }).start();
    } finally {
      setRefreshing(false);
    }
  }, [availabilityNoticeY, d, refreshPeople]);
  if (isHost && mode === "explore") return <HostDashboardHome />;
  if (isHostAccount && mode === "explore") return <HostJourneyHome />;
  if (isHostAccount) return <HostDirectoryUnavailable title={searching ? "Search people" : favorites ? "Favorites" : "Host dashboard"} />;
  const preferredLanguages = [...new Set(
    d.profile.languages
      .map(normalizeLanguage)
      .filter(Boolean),
  )];
  const quickLanguageFilters = d.profile.gender === "Male" && preferredLanguages.length > 0
    ? [...new Set(d.profile.languages.map((language) => language.trim()).filter(Boolean))]
    : [...profileLanguages];
  const quickFilters = ["All", "Available", ...quickLanguageFilters];
  const activeQuickFilter = quickFilters.includes(d.filter) ? d.filter : "All";
  const hasPreferredLanguageMatch =
    d.profile.gender !== "Male" ||
    preferredLanguages.length === 0 ||
    d.people.some((person) =>
      person.languages.some((language) =>
        preferredLanguages.includes(normalizeLanguage(language)),
      ),
    );
  const result = d.people.filter(
    (p) =>
      !d.blocked.includes(p.id) &&
      (d.profile.gender !== "Male" ||
        preferredLanguages.length === 0 ||
        p.languages.some((language) =>
          preferredLanguages.includes(normalizeLanguage(language)),
        )) &&
      (!favorites || d.favorites.includes(p.id)) &&
      (d.facets.availability === "All" || p.status === d.facets.availability) &&
      (d.facets.language === "All" ||
        p.languages.some((language) =>
          normalizeLanguage(language) === normalizeLanguage(d.facets.language),
        )) &&
      (d.facets.gender === "All" || p.gender === d.facets.gender) &&
      (d.facets.interest === "All" ||
        p.interests.some((x) =>
          x.toLowerCase().includes(d.facets.interest.toLowerCase()),
        )) &&
      (!d.facets.minAge || p.age >= Number(d.facets.minAge)) &&
      (!d.facets.maxAge || p.age <= Number(d.facets.maxAge)) &&
      (!d.paid || !d.facets.maxPrice || Number(d.facets.maxPrice) >= 5) &&
      (mode !== "explore" ||
        activeQuickFilter === "All" ||
        (activeQuickFilter === "Available"
          ? p.status === "Available"
          : p.languages.some(
              (language) => normalizeLanguage(language) === normalizeLanguage(activeQuickFilter),
            ))) &&
      (!searching ||
        `${p.name} ${p.bio} ${p.city}`
          .toLowerCase()
          .includes(d.search.toLowerCase())),
  );
  return (
    <Shell
      title={searching ? "Search people" : favorites ? "Favorites" : undefined}
      tab={mode === "explore" ? "Explore" : undefined}
      wide
      refreshing={refreshing}
      onRefresh={
        mode === "explore"
          ? refreshPeopleList
          : undefined
      }
    >
      <>
      {mode === "explore" ? <CallAgainRow /> : null}
      {newlyAvailableCount > 0 && (
        <Animated.View
          style={{
            transform: [{ translateY: availabilityNoticeY }],
            opacity: availabilityNoticeY.interpolate({
              inputRange: [-72, 0],
              outputRange: [0, 1],
            }),
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh to see newly available people"
            onPress={refreshPeopleList}
            style={{
              backgroundColor: c.low,
              borderColor: c.line,
              borderWidth: 1,
              borderRadius: 20,
              padding: 12,
            }}
          >
            <Row style={{ justifyContent: "space-between" }}>
              <Row style={{ flex: 1 }}>
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: c.high,
                  }}
                >
                  <Icon name="heart" color={c.mint} size={18} />
                </View>
                <View style={{ flex: 1, gap: 1 }}>
                  <T bold size={14}>
                    Fresh faces are ready to chat
                  </T>
                  <T size={12} color={c.secondary}>Tap to see who’s online</T>
                </View>
              </Row>
              <View
                style={{
                  backgroundColor: c.mint,
                  borderRadius: 14,
                  paddingHorizontal: 11,
                  paddingVertical: 8,
                }}
              >
                <T bold size={12} color={c.ink}>
                  Show
                </T>
              </View>
            </Row>
          </Pressable>
        </Animated.View>
      )}
      {searching && (
        <Field
          label="Search"
          placeholder="Name, city, or something in common"
          value={d.search}
          onChange={d.setSearch}
        />
      )}
      <Section
        title={
          favorites
            ? "Your favorite people"
            : searching
              ? `${result.length} matches`
              : "People to meet"
        }
        action={favorites ? undefined : "Filters"}
        actionIcon={favorites ? undefined : "sliders"}
        onPress={() => go("/filters")}
      />
      {d.profile.gender === "Male" && preferredLanguages.length > 0 && (
        <T size={12} color={c.secondary}>
          Hosts speaking {d.profile.languages.join(", ")}
        </T>
      )}
      {mode === "explore" && <Chips compact items={quickFilters} selected={activeQuickFilter} onChange={d.setFilter} />}
      {directoryLoading ? <LoadingCards count={mode === "explore" ? 4 : 3} /> : mode === "explore" ? (
        <Grid minItemWidth={240} maxColumns={4}>
          {result.map((p, index) => (
            <UserCard key={p.id} person={p} grid index={index} />
          ))}
        </Grid>
      ) : (
        <Grid minItemWidth={340} maxColumns={2} gap={12}>
          {result.map((p) => <UserCard key={p.id} person={p} />)}
        </Grid>
      )}
      {!directoryLoading && !result.length && (
        <Empty
          title={
            favorites
              ? "Keep good company close"
              : !hasPreferredLanguageMatch
                ? "No matching Hosts"
                : "No people found"
          }
          message={
            favorites
              ? "Tap a heart on someone’s profile to find them here."
              : !hasPreferredLanguageMatch
                ? `No Hosts speak your selected languages (${d.profile.languages.join(", ")}). Update your languages in your profile to see more Hosts.`
              : "Try another search or clear your filters."
          }
          action={
            favorites
              ? undefined
              : !hasPreferredLanguageMatch
                ? "Edit languages"
                : "Clear filters"
          }
          onPress={() => {
            if (!favorites && !hasPreferredLanguageMatch) {
              go("/profile/edit");
              return;
            }
            d.setFilter("All");
            d.setSearch("");
            d.setFacets(defaultFacets);
          }}
          icon="users"
        />
      )}
      </>
    </Shell>
  );
}
type FilterOption = { label: string; value: string };

function FilterGroup({
  title,
  options,
  selected,
  onChange,
}: {
  title: string;
  options: FilterOption[];
  selected: string;
  onChange: (value: string) => void;
}) {
  return (
    <Card style={{ gap: 12, backgroundColor: c.low, borderRadius: 24 }}>
      <T size={16} bold>{title}</T>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {options.map((option) => (
          <Chip
            key={option.value}
            title={option.label}
            selected={selected === option.value}
            onPress={() => onChange(option.value)}
          />
        ))}
      </View>
    </Card>
  );
}

export function Filters() {
  const d = useDemo();
  if (d.profile.gender === "Female") return <HostDirectoryUnavailable title="Filters" />;
  return <FiltersContent />;
}

function FiltersContent() {
  const d = useDemo();
  const [draft, setDraft] = useState(d.facets);
  const [error, setError] = useState("");
  const choose = (key: keyof typeof draft, value: string) =>
    setDraft((x) => ({ ...x, [key]: value }));
  return (
    <Shell title="Filters">
      <View style={{ gap: 6 }}>
        <T size={24} bold>Find your people</T>
        <T color={c.secondary}>Choose what matters to you, then view matching people.</T>
      </View>
      <FilterGroup
        title="Availability"
        options={[
          { label: "All", value: "All" },
          { label: "Online", value: "Available" },
          { label: "Busy", value: "Busy" },
          { label: "Offline", value: "Offline" },
        ]}
        selected={draft.availability}
        onChange={(v) => choose("availability", v)}
      />
      <FilterGroup
        title="Language"
        options={["All", "Hindi", "English", "Kannada", "Tamil"].map((value) => ({ label: value, value }))}
        selected={draft.language}
        onChange={(v) => choose("language", v)}
      />
      <FilterGroup
        title="Looking for"
        options={[
          { label: "Everyone", value: "All" },
          { label: "Women", value: "Female" },
          { label: "Men", value: "Male" },
        ]}
        selected={draft.gender}
        onChange={(v) => choose("gender", v)}
      />
      <Card style={{ gap: 12 }}>
        <T size={16} bold>Age range</T>
        <Row style={{ alignItems: "flex-start" }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Field
              label="Minimum age"
              numeric
              value={draft.minAge}
              onChange={(v) => choose("minAge", v)}
            />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Field
              label="Maximum age"
              numeric
              value={draft.maxAge}
              onChange={(v) => choose("maxAge", v)}
            />
          </View>
        </Row>
      </Card>
      <FilterGroup
        title="Interests"
        options={["All", "Music", "Poetry", "Travel", "Books", "Coffee"].map((value) => ({ label: value, value }))}
        selected={draft.interest}
        onChange={(v) => choose("interest", v)}
      />
      {d.paid && (
        <Card>
          <Field
            label="Maximum audio price per minute (₹)"
            numeric
            value={draft.maxPrice}
            onChange={(v) => choose("maxPrice", v)}
          />
        </Card>
      )}
      {error && <Notice error>{error}</Notice>}
      <View style={{ gap: 10, paddingTop: 2 }}>
        <Button
          title="Show results"
          onPress={() => {
            if (
              (draft.minAge &&
                (!Number.isFinite(Number(draft.minAge)) ||
                  Number(draft.minAge) < 0)) ||
              (draft.maxAge && Number(draft.maxAge) < Number(draft.minAge || 0))
            )
              return setError(
                "Enter a valid age range, with maximum age at least the minimum.",
              );
            d.setFacets(draft);
            d.setFilter("All");
            router.replace("/search" as never);
          }}
        />
        <Button
          title="Reset filters"
          variant="secondary"
          onPress={() => {
            setDraft(defaultFacets);
            setError("");
          }}
        />
      </View>
    </Shell>
  );
}
/** The member's "tell me when this Host is online" alert for one Host. */
function useHostOnlineAlert(hostPhone: string, enabled: boolean) {
  const auth = useAuth();
  const [on, setOn] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!enabled || !hostPhone || !auth.demoPhone) return;
    let active = true;
    void fetchHostOnlineAlerts(auth.demoPhone)
      .then((hosts) => {
        if (!active) return;
        setOn(hosts.includes(hostPhone));
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [auth.demoPhone, enabled, hostPhone]);
  const toggle = async () => {
    if (!auth.demoPhone || busy) return;
    const next = !on;
    setBusy(true);
    setError("");
    try {
      await setHostOnlineAlert(auth.demoPhone, hostPhone, next);
      setOn(next);
      haptic("success");
    } catch (toggleError) {
      setError(toggleError instanceof Error ? toggleError.message : "We couldn’t update the alert. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return { on, ready, busy, error, toggle };
}

export function UserProfile({ id }: { id: string }) {
  const d = useDemo();
  const p = personFor(id);
  const hostPhone = id.startsWith("phone_")
    ? `+${id.slice("phone_".length)}`
    : "";
  const callCapabilities = usePhoneHostCallCapabilities(hostPhone);
  const onlineAlert = useHostOnlineAlert(hostPhone, d.profile.gender === "Male");
  if (d.profile.gender === "Female") return <HostDirectoryUnavailable title="Host dashboard" />;
  const blocked = d.blocked.includes(id);
  const isApprovedHost = d.hostStatus === "approved";
  return (
    <Shell title={p.name}>
      <View style={{ alignItems: "center", gap: space.sm, paddingTop: space.sm }}>
        <View style={{ width: "100%", maxWidth: 360, aspectRatio: 1, borderRadius: 28, overflow: "hidden", backgroundColor: c.high, alignItems: "center", justifyContent: "center" }}>
          {p.photo ? (
            <Image source={{ uri: p.photo }} resizeMode="cover" accessibilityLabel={`${p.name} profile photo`} style={StyleSheet.absoluteFill} />
          ) : (
            <Avatar person={p} size={140} />
          )}
          <View style={{ position: "absolute", top: 14, left: 14 }}>
            <StatusPill status={blocked ? "Offline" : p.status} onPhoto />
          </View>
        </View>
        <T variant="title" style={{ marginTop: space.sm }}>
          {p.name}{p.age ? `, ${p.age}` : ""}
        </T>
        <T variant="callout" color={c.secondary} style={{ textAlign: "center" }}>
          {[p.city, ...p.languages].filter(Boolean).join(" · ")}
        </T>
        {p.ratingAvg ? (
          <T size={14} bold color={c.text} accessibilityLabel={`Rated ${p.ratingAvg.toFixed(1)} out of 5 by ${p.ratingCount} members`}>
            ★ {p.ratingAvg.toFixed(1)} <T size={13} color={c.secondary}>· {p.ratingCount} ratings</T>
          </T>
        ) : null}
        {p.status !== "Available" && formatUsualHours(p.usualOnlineStart, p.usualOnlineEnd) ? (
          <T size={13} color={c.secondary}>{formatUsualHours(p.usualOnlineStart, p.usualOnlineEnd)}</T>
        ) : null}
        {blocked ? <Badge text="Blocked" tone="error" /> : null}
      </View>
      {!blocked && (
        <>
          {!isApprovedHost && p.status === "Available" && callCapabilities &&
            (callCapabilities.audio || callCapabilities.video) && <Row>
            {callCapabilities.audio && <Button
              title={`Audio · ${callHeartsLabel("audio")}`}
              icon="phone"
              style={{ flex: 1 }}
              onPress={() => go(`/calls/outgoing/${id}?type=audio`)}
            />}
            {callCapabilities.video && <Button
              title={`Video · ${callHeartsLabel("video")}`}
              icon="video"
              variant="secondary"
              style={{ flex: 1 }}
              onPress={() => go(`/calls/outgoing/${id}?type=video`)}
            />}
          </Row>}
          {!isApprovedHost && p.status === "Available" && callCapabilities &&
            !callCapabilities.audio && !callCapabilities.video && (
              <Notice tone="info" title="Calls are paused">This Host isn’t accepting calls right now. You can still send a message.</Notice>
            )}
          {!isApprovedHost && p.status !== "Available" && (
            <Notice
              tone={p.status === "Busy" ? "warning" : "info"}
              title={p.status === "Busy" ? "Host is on another call" : "Host is offline"}
              actions={onlineAlert.ready ? (
                <Button
                  title={onlineAlert.on ? "Online alert is on" : "Notify me when online"}
                  icon={onlineAlert.on ? "bell-off" : "bell"}
                  size="sm"
                  variant={onlineAlert.on ? "secondary" : "primary"}
                  disabled={onlineAlert.busy}
                  onPress={() => void onlineAlert.toggle()}
                />
              ) : undefined}
            >
              {onlineAlert.on
                ? "We’ll send you a notification when this Host comes online. Tap again to stop."
                : "Send a message, or get a notification when they’re available."}
            </Notice>
          )}
          {onlineAlert.error ? <Notice error>{onlineAlert.error}</Notice> : null}
          <Button
            title="Send a message"
            icon="message-circle"
            variant="secondary"
            onPress={() => go(`/chat/${id}`)}
          />
          {d.paid && !isApprovedHost && (
            <T variant="caption" color={c.muted} style={{ textAlign: "center" }}>
              {`Calls are billed per started minute: audio ${callDiamondsPerMinute("audio")} hearts (${callCoinsPerMinute("audio")} coins), video ${callDiamondsPerMinute("video")} hearts (${callCoinsPerMinute("video")} coins).`}
            </T>
          )}
        </>
      )}
      {p.bio || p.interests.length ? (
        <Card>
          <T variant="headline">About me</T>
          {p.bio ? <T color={c.secondary}>{p.bio}</T> : null}
          {p.interests.length ? (
            <Row style={{ flexWrap: "wrap", gap: 6 }}>
              {p.interests.map((x) => (
                <Chip key={x} title={x} />
              ))}
            </Row>
          ) : null}
        </Card>
      ) : null}
      <SettingsGroup>
        <Setting
          title={d.favorites.includes(id) ? "Remove from favorites" : "Add to favorites"}
          icon="heart"
          onPress={() => d.toggleFavorite(id)}
        />
        {onlineAlert.ready && !isApprovedHost ? (
          <Setting
            title={onlineAlert.on ? "Turn off online alerts" : "Notify me when online"}
            detail={onlineAlert.on ? "You get a notification when this Host comes online" : undefined}
            icon={onlineAlert.on ? "bell-off" : "bell"}
            onPress={() => void onlineAlert.toggle()}
          />
        ) : null}
        <Setting title="Report a concern" icon="flag" onPress={() => go(`/report/${id}`)} />
        <Setting
          title={blocked ? "Unblock" : "Block"}
          icon={blocked ? "user-check" : "user-x"}
          danger={!blocked}
          onPress={() => go(`/block/${id}`)}
        />
      </SettingsGroup>
    </Shell>
  );
}
type ConversationItem = { otherPhone: string; text: string; time: string; username?: string | null; displayName?: string | null; avatarUrl?: string | null; isHost?: boolean };
/** Loads and keeps the member's conversation list fresh. */
function useConversations(enabled = true) {
  const auth = useAuth();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  useEffect(() => {
    if (!enabled || !auth.demoPhone) {
      setLoading(false);
      return;
    }
    const phone = auth.demoPhone;
    const loadConversations = async () => {
      try {
        const rows = await fetchPhoneConversations(phone);
        setLoadError("");
        setConversations(rows.map((row) => ({
          otherPhone: row.other_phone,
          text: row.last_text,
          time: formatChatTimestamp(row.last_created_at),
          username: row.other_username,
          displayName: row.other_display_name,
          avatarUrl: row.other_avatar_url,
          isHost: row.other_is_host,
        })));
      } catch (error) {
        console.error("Failed to load conversations:", error);
        setLoadError("We couldn't load your conversations. Please check your connection.");
      } finally {
        setLoading(false);
      }
    };
    void loadConversations();
    const refresh = setInterval(() => { void loadConversations(); }, 5000);
    const unsubscribe = subscribeToAllPhoneMessages(phone, () => { void loadConversations(); });
    return () => { clearInterval(refresh); unsubscribe(); };
  }, [auth.demoPhone, enabled]);
  return { loading, loadError, conversations };
}

function ConversationList({ selectedId, padded = false }: { selectedId?: string; padded?: boolean }) {
  const d = useDemo();
  const { loading, loadError, conversations } = useConversations();
  const [query, setQuery] = useState("");
  const list = conversations
    .map((conversation) => ({
      conversation,
      person: people.find((item) => item.id === `phone_${conversation.otherPhone.replace("+", "")}`) ?? {
        id: `phone_${conversation.otherPhone.replace("+", "")}`,
        name: d.hostStatus === "approved"
          ? conversation.displayName || (conversation.username ? `@${conversation.username}` : "Caller")
          : conversation.isHost
            ? conversation.displayName || "Host"
            : conversation.username ? `@${conversation.username}` : "Conversation",
        age: 0,
        gender: "",
        city: "",
        languages: [],
        interests: [],
        bio: "",
        status: "Available" as const,
        color: c.mint,
        ...(conversation.avatarUrl ? { photo: conversation.avatarUrl } : {}),
      },
    }))
    .filter((item) => item.person.name.toLowerCase().includes(query.toLowerCase()));
  return (
    <View style={{ gap: space.md, padding: padded ? space.lg : 0 }}>
      {padded ? <T variant="title">Messages</T> : null}
      <Field
        label="Search conversations"
        placeholder="Find a conversation"
        value={query}
        onChange={setQuery}
      />
      {loadError ? <Notice tone="error">{loadError}</Notice> : null}
      {loading ? <LoadingCards count={3} /> : list.length ? (
        <SettingsGroup>
          {list.map(({ person, conversation }) => {
            const personId = `phone_${conversation.otherPhone.replace("+", "")}`;
            const selected = selectedId === personId;
            return (
              <Pressable
                key={conversation.otherPhone}
                accessibilityRole="button"
                accessibilityLabel={`Open conversation with ${person.name}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (selectedId) router.replace(`/chat/${personId}` as never);
                  else go(`/chat/${personId}`);
                }}
                style={(state) => {
                  const { pressed, hovered } = state as typeof state & { hovered?: boolean };
                  return {
                    paddingHorizontal: 14,
                    paddingVertical: 12,
                    backgroundColor: selected ? c.high : pressed || hovered ? c.surface : "transparent",
                    ...(Platform.OS === "web" ? { cursor: "pointer" } : {}),
                  };
                }}
              >
                <Row style={{ gap: space.md }}>
                  <Avatar person={person} size={48} />
                  <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                    <Row style={{ justifyContent: "space-between", gap: space.sm }}>
                      <T bold size={15} numberOfLines={1} style={{ flex: 1 }}>{person.name}</T>
                      <T size={11.5} color={c.muted}>{conversation.time}</T>
                    </Row>
                    <T size={13} color={c.secondary} numberOfLines={1}>
                      {conversation.text}
                    </T>
                  </View>
                </Row>
              </Pressable>
            );
          })}
        </SettingsGroup>
      ) : null}
      {!loading && !loadError && !list.length && (
        <Empty
          title={query.trim() ? "No conversations found" : "Start with a hello"}
          message={query.trim() ? "Try another name to find your conversation." : "Your conversations will appear here."}
          action={query.trim() ? "Clear search" : "Explore people"}
          onPress={() => query.trim() ? setQuery("") : go("/explore")}
        />
      )}
    </View>
  );
}

export function Conversations() {
  const { isDesktop } = useLayout();
  if (isDesktop) {
    return (
      <Shell tab="Messages" scroll={false} aside={<ScrollView><ConversationList padded selectedId="" /></ScrollView>}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <Empty icon="message-square" title="Your messages" message="Choose a conversation on the left to start chatting." />
        </View>
      </Shell>
    );
  }
  return (
    <Shell tab="Messages">
      <ConversationList />
    </Shell>
  );
}
export function Chat({ id }: { id: string }) {
  const { translate } = useLanguage();
  const { isDesktop } = useLayout();
  const d = useDemo();
  const { refreshUnreadMessageCount, refreshUnreadNotificationCount, setOpenChatPhone } = d;
  const auth = useAuth();
  const p = personFor(id);
  const hostPhone = id.startsWith("phone_")
    ? `+${id.slice("phone_".length)}`
    : "";
  const callCapabilities = usePhoneHostCallCapabilities(hostPhone);
  const isApprovedHost = d.hostStatus === "approved";
  const [hostCaller, setHostCaller] = useState<{
    name: string;
    photo?: string;
    status?: "Available" | "Busy" | "Offline";
  }>({ name: "" });
  const chatPerson = isApprovedHost
    ? { ...p, name: hostCaller.name || "Member", photo: hostCaller.photo }
    : p;
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [liveMessages, setLiveMessages] = useState<PhoneMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [chatError, setChatError] = useState("");
  const blocked = d.blocked.includes(id);
  const text = d.drafts[id] || "";
  const otherPhone = id.startsWith("phone_") ? `+${id.slice("phone_".length)}` : "";
  useEffect(() => {
    if (!isApprovedHost || !auth.demoPhone || !otherPhone) {
      setHostCaller({ name: "" });
      return;
    }
    let active = true;
    const digits = otherPhone.replace(/\D/g, "");
    const loadMember = async () => {
      const [members, rows] = await Promise.all([
        fetchHostMaleMembers().catch(() => [] as Awaited<ReturnType<typeof fetchHostMaleMembers>>),
        fetchPhoneConversations(auth.demoPhone!).catch(() => [] as Awaited<ReturnType<typeof fetchPhoneConversations>>),
      ]);
      if (!active) return;
      const member = members.find((item) => item.phone.replace(/\D/g, "") === digits);
      const row = rows.find((item) => item.other_phone === otherPhone);
      setHostCaller({
        name:
          member?.displayName?.trim() ||
          row?.other_display_name?.trim() ||
          (row?.other_username ? `@${row.other_username}` : ""),
        photo: member?.photoUrl || row?.other_avatar_url || undefined,
        status: member?.availability,
      });
    };
    void loadMember();
    // Keep the member's online status current while the chat is open.
    const timer = setInterval(() => void loadMember(), 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [auth.demoPhone, isApprovedHost, otherPhone]);
  useEffect(() => {
    if (!auth.demoPhone || !otherPhone) {
      setMessagesLoading(false);
      return;
    }
    let active = true;
    setOpenChatPhone(otherPhone);
    let firstLoad = true;
    const loadMessages = () => fetchPhoneMessages(auth.demoPhone!, otherPhone)
      .then(async (messages) => {
        if (!active) return;
        setLiveMessages(messages);
        setLoadError("");
        const hasUnread = messages.some(
          (message) => message.recipient_phone === auth.demoPhone && !message.read_at,
        );
        if (!firstLoad && !hasUnread) return;
        firstLoad = false;
        await markPhoneConversationRead(auth.demoPhone!, otherPhone);
        if (active) {
          void refreshUnreadMessageCount();
          void refreshUnreadNotificationCount();
        }
      })
      .catch((error) => {
        if (active)
          setLoadError(
            error instanceof Error && error.message
              ? "We couldn’t refresh this conversation. Retrying…"
              : "Unable to load messages.",
          );
      })
      .finally(() => { if (active) setMessagesLoading(false); });
    void loadMessages();
    const refreshTimer = setInterval(() => { void loadMessages(); }, 5000);
    const unsubscribe = subscribeToPhoneMessages(auth.demoPhone, otherPhone, (message) => {
      setLiveMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
      if (message.recipient_phone === auth.demoPhone) {
        void markPhoneConversationRead(auth.demoPhone!, otherPhone)
          .then(() => {
            void refreshUnreadMessageCount();
            void refreshUnreadNotificationCount();
          })
          .catch((error) => console.warn("Unable to mark incoming message as read:", error));
      }
    });
    return () => { active = false; setOpenChatPhone(null); clearInterval(refreshTimer); unsubscribe(); };
  }, [auth.demoPhone, otherPhone, refreshUnreadMessageCount, refreshUnreadNotificationCount, setOpenChatPhone]);
  const paysPerMessage = d.profile.gender === "Male" && !isApprovedHost;
  const outOfCoins = paysPerMessage && d.balance < MESSAGE_COINS;
  const send = () => {
    if (!text.trim() || blocked || sendingRef.current) return;
    if (outOfCoins) {
      setChatError("You need at least 1 coin to send a message. Recharge your wallet to continue.");
      return;
    }
    if (text.trim().length > 500) {
      setChatError("Messages can be up to 500 characters.");
      return;
    }
    if (!auth.demoPhone || !otherPhone) {
      setChatError("This conversation is not connected to a phone account.");
      return;
    }
    const body = text.trim();
    setChatError("");
    sendingRef.current = true;
    setSending(true);
    d.setDrafts((v) => ({ ...v, [id]: "" }));
    void sendPhoneMessage(auth.demoPhone, otherPhone, body)
      .then(({ message, remainingCoins, coinsCharged }) => {
        d.setBalance(remainingCoins);
        setLiveMessages((current) => current.some((item) => item.id === message.id) ? current : [...current, message]);
        void auth.getIdentityToken()
          .then((idToken) => sendPushEvent(idToken, "message", message.id))
          .catch((error) => console.warn("Unable to send message push:", error));
        if (coinsCharged > 0) {
          void auth.getIdentityToken()
            .then((idToken) => sendPushEvent(idToken, "wallet", message.id, "message"))
            .catch((error) => console.warn("Unable to send message wallet push:", error));
        }
      })
      .catch((error) => {
        // Put the failed message back, unless something new was typed meanwhile.
        d.setDrafts((v) => (v[id] ? v : { ...v, [id]: body }));
        const detail = error instanceof Error ? error.message : "";
        setChatError(
          /insufficient coins/i.test(detail)
            ? "You need at least 1 coin to send a message. Recharge your wallet to continue."
            : detail || "Message could not be sent.",
        );
      })
      .finally(() => {
        sendingRef.current = false;
        setSending(false);
      });
  };
  const hostViewStatus = hostCaller.status;
  return (
    <Shell
      title="Conversation"
      scrollToEndToken={liveMessages.at(-1)?.id}
      aside={isDesktop ? <ScrollView><ConversationList padded selectedId={id} /></ScrollView> : undefined}
      stickyContentHeader={
        <Row style={{ gap: space.md }}>
          <Avatar person={chatPerson} size={42} />
          <View style={{ flex: 1, minWidth: 0 }}>
            {isApprovedHost ? (
              <T bold size={16} numberOfLines={1}>
                {chatPerson.name}
              </T>
            ) : (
              <Pressable onPress={() => go(`/user/${id}`)}>
                <T bold size={16} numberOfLines={1}>{p.name}</T>
              </Pressable>
            )}
            {blocked ? (
              <T size={12} color={c.danger}>Blocked</T>
            ) : (
              isApprovedHost ? (
                hostViewStatus ? (
                  <Row style={{ gap: 6 }}>
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: presenceColor(hostViewStatus) }} />
                    <T size={12} color={c.secondary}>
                      {hostViewStatus === "Available" ? "Online" : hostViewStatus === "Busy" ? "On a call" : "Offline"}
                    </T>
                  </Row>
                ) : null
              ) : (
                <Row style={{ gap: 6 }}>
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: presenceColor(p.status) }} />
                  <T size={12} color={c.secondary}>{presenceText(p.status)}</T>
                </Row>
              )
            )}
          </View>
          {!isApprovedHost && !blocked && callCapabilities?.audio === true && <IconButton
            plain
            icon="phone"
            label="Audio call"
            onPress={() => go(`/calls/outgoing/${id}?type=audio`)}
          />}
          {!isApprovedHost && !blocked && callCapabilities?.video === true && <IconButton
            plain
            icon="video"
            label="Video call"
            onPress={() => go(`/calls/outgoing/${id}?type=video`)}
          />}
          {!blocked && <IconButton
            plain
            icon="shield"
            label="Safety options"
            onPress={() => go(`/report/${id}`)}
          />}
        </Row>
      }
      footer={
        blocked ? (
          <Notice error>
            You blocked this person. Unblock them to continue.
          </Notice>
        ) : (
          <View style={{ gap: 6 }}>
            <Row style={{ alignItems: "flex-end", gap: space.sm }}>
              <View style={{ flex: 1, backgroundColor: c.low, borderRadius: 24, borderWidth: 1, borderColor: c.line, paddingHorizontal: 4 }}>
                <TextInput
                  accessibilityLabel={translate("Message")}
                  placeholder={translate("Type a message…")}
                  placeholderTextColor={c.muted}
                  value={text}
                  onChangeText={(v) => d.setDrafts((x) => ({ ...x, [id]: v }))}
                  multiline
                  maxLength={500}
                  onKeyPress={(event) => {
                    // Enter sends on desktop web; Shift+Enter adds a new line.
                    const native = event.nativeEvent as { key: string; shiftKey?: boolean };
                    if (Platform.OS === "web" && native.key === "Enter" && !native.shiftKey) {
                      (event as unknown as { preventDefault: () => void }).preventDefault();
                      send();
                    }
                  }}
                  style={[
                    s.input,
                    {
                      flex: undefined,
                      minHeight: 46,
                      paddingHorizontal: 14,
                      paddingVertical: Platform.OS === "web" ? 12 : 11,
                      lineHeight: 21,
                      textAlignVertical: "center",
                      maxHeight: 120,
                    },
                    Platform.OS === "web" ? ({ outlineStyle: "none" } as never) : null,
                  ]}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send message"
                disabled={!text.trim() || sending}
                accessibilityState={{ disabled: !text.trim() || sending, busy: sending }}
                onPress={() => {
                  haptic();
                  send();
                }}
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: text.trim() && !sending ? c.mint : c.highest,
                }}
              >
                <Icon name="send" size={19} color={c.ink} />
              </Pressable>
            </Row>
            {outOfCoins ? (
              <Pressable accessibilityRole="button" onPress={() => go("/wallet")} style={{ alignSelf: "center" }}>
                <T variant="caption" bold color={c.mint}>Out of coins · Tap to recharge</T>
              </Pressable>
            ) : paysPerMessage ? (
              <T variant="caption" color={c.muted} style={{ textAlign: "center" }}>
                {`Each message costs ${MESSAGE_COINS} coin · Balance ${d.balance.toLocaleString("en-IN")} coins`}
              </T>
            ) : null}
          </View>
        )
      }
    >
      {loadError ? <Notice tone="warning">{loadError}</Notice> : null}
      {chatError ? (
        <Notice error>
          {chatError}
        </Notice>
      ) : null}
      {chatError && /recharge/i.test(chatError) ? (
        <Button title="Recharge wallet" icon="credit-card" size="sm" onPress={() => go("/wallet")} />
      ) : null}
      {messagesLoading ? <LoadingCards count={3} /> : liveMessages.map((m, index) => {
        const mine = m.sender_phone === auth.demoPhone;
        const previous = liveMessages[index - 1];
        const showDate = index === 0 || chatDateKey(previous.created_at) !== chatDateKey(m.created_at);
        const grouped = !showDate && previous?.sender_phone === m.sender_phone;
        return (
          <Fragment key={m.id}>
            {showDate && (
              <View style={{ alignSelf: "center", marginVertical: space.sm, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, backgroundColor: c.high }}>
                <T size={11.5} mono color={c.secondary}>{formatChatDate(m.created_at)}</T>
              </View>
            )}
            <View
              style={{
                alignSelf: mine ? "flex-end" : "flex-start",
                maxWidth: "82%",
                marginTop: grouped ? -6 : 0,
              }}
            >
              <View
                style={{
                  paddingHorizontal: 14,
                  paddingTop: 9,
                  paddingBottom: 7,
                  borderRadius: 20,
                  borderBottomRightRadius: mine ? 6 : 20,
                  borderBottomLeftRadius: mine ? 20 : 6,
                  backgroundColor: mine ? c.mint : c.low,
                  borderWidth: mine ? 0 : 1,
                  borderColor: c.line,
                  gap: 2,
                }}
              >
                <T size={15} color={mine ? c.ink : c.text} style={{ lineHeight: 21 }}>{m.text}</T>
                <T size={10.5} color={mine ? "rgba(255,255,255,0.75)" : c.muted} style={{ alignSelf: "flex-end" }}>
                  {new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </T>
              </View>
            </View>
          </Fragment>
        );
      })}
      {!messagesLoading && !liveMessages.length && !chatError && !loadError ? (
        <Empty icon="message-circle" title="Say hello" message={paysPerMessage ? `Start the conversation. Each message costs ${MESSAGE_COINS} coin.` : "Start the conversation."} />
      ) : null}
      {d.later && (
        <Button
          title="Rate call later"
          variant="secondary"
          onPress={() => go(`/rate/${id}`)}
        />
      )}
    </Shell>
  );
}
