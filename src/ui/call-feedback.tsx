import { useAuth } from "@/data/auth";
import { submitCallFeedback, type CallIssue } from "@/data/call-feedback";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, View } from "react-native";
import { Button, Chip, go, haptic, T } from "./components";
import { personFor, useDemo } from "./store";
import { colors as c, space } from "./theme";

const phoneCallId = (value: string) => /^[0-9a-f-]{36}$/.test(value);
// Very short calls (wrong tap, instant hang-up) don't ask for feedback.
const MIN_SECONDS_FOR_FEEDBACK = 20;

const ISSUES: { key: CallIssue; label: string; video?: boolean }[] = [
  { key: "audio", label: "Poor sound" },
  { key: "video", label: "Poor video", video: true },
  { key: "dropped", label: "Call dropped" },
  { key: "behaviour", label: "Rude or unsafe" },
  { key: "other", label: "Something else" },
];

type EndedCall = { id: string; person: string; type: "audio" | "video" };

/**
 * After a connected call ends, asks how it went. Members rate the Host with
 * stars; Hosts say whether the call quality was good. Either can skip.
 */
export function CallFeedbackPrompt() {
  const d = useDemo();
  const auth = useAuth();
  const lastConnected = useRef<(EndedCall & { seconds: number }) | null>(null);
  const [ended, setEnded] = useState<EndedCall | null>(null);
  const [rating, setRating] = useState(0);
  const [quality, setQuality] = useState<"good" | "poor" | null>(null);
  const [issues, setIssues] = useState<CallIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const isMember = d.profile.gender === "Male";
  const isHost = d.hostStatus === "approved";

  useEffect(() => {
    const active = d.active;
    if (active && active.status === "Connected" && phoneCallId(active.id)) {
      lastConnected.current = { id: active.id, person: active.person, type: active.type, seconds: active.seconds };
      return;
    }
    if (!active && lastConnected.current) {
      const call = lastConnected.current;
      lastConnected.current = null;
      if (call.seconds >= MIN_SECONDS_FOR_FEEDBACK && (isMember || isHost)) {
        setRating(0);
        setQuality(null);
        setIssues([]);
        setError("");
        setEnded({ id: call.id, person: call.person, type: call.type });
      }
    }
  }, [d.active, isHost, isMember]);

  if (!ended) return null;
  const person = personFor(ended.person);
  const close = () => setEnded(null);
  const poor = isMember ? rating > 0 && rating <= 3 : quality === "poor";
  const canSubmit = isMember ? rating > 0 : quality !== null;
  const submit = async () => {
    if (!auth.demoPhone || !canSubmit || saving) return;
    setSaving(true);
    setError("");
    try {
      await submitCallFeedback(auth.demoPhone, ended.id, {
        rating: isMember ? rating : null,
        quality: isMember ? (rating >= 4 ? "good" : issues.length ? "poor" : null) : quality,
        issues: poor ? issues : [],
      });
      haptic("success");
      const reportPerson = issues.includes("behaviour") ? ended.person : null;
      close();
      if (reportPerson) go(`/report/${reportPerson}`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "We couldn't save your feedback. Please try again.");
    } finally {
      setSaving(false);
    }
  };
  const toggleIssue = (key: CallIssue) =>
    setIssues((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));

  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: c.scrim }}>
        <View
          accessibilityViewIsModal
          style={{ backgroundColor: c.low, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: space.lg, gap: space.md, width: "100%", maxWidth: 520, alignSelf: "center" }}
        >
          <T size={20} bold>
            {isMember ? `How was your call with ${person.name}?` : "How was the call quality?"}
          </T>
          {isMember ? (
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "center", paddingVertical: space.sm }} accessibilityRole="radiogroup">
              {[1, 2, 3, 4, 5].map((star) => (
                <Pressable
                  key={star}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: rating === star }}
                  accessibilityLabel={`${star} star${star === 1 ? "" : "s"}`}
                  hitSlop={6}
                  onPress={() => {
                    haptic("selection");
                    setRating(star);
                  }}
                  style={{ padding: 4 }}
                >
                  <T size={38} color={star <= rating ? "#F2B01E" : c.highest}>★</T>
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={{ flexDirection: "row", gap: space.sm }}>
              <Button title="Good" icon="thumbs-up" variant={quality === "good" ? "primary" : "secondary"} style={{ flex: 1 }} onPress={() => setQuality("good")} />
              <Button title="Poor" icon="thumbs-down" variant={quality === "poor" ? "primary" : "secondary"} style={{ flex: 1 }} onPress={() => setQuality("poor")} />
            </View>
          )}
          {poor ? (
            <View style={{ gap: space.sm }}>
              <T size={14} color={c.secondary}>What went wrong?</T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {ISSUES.filter((issue) => !issue.video || ended.type === "video").map((issue) => (
                  <Chip key={issue.key} title={issue.label} selected={issues.includes(issue.key)} onPress={() => toggleIssue(issue.key)} />
                ))}
              </View>
              {issues.includes("behaviour") ? (
                <T size={12} color={c.secondary}>After you send this, you can report what happened to our safety team.</T>
              ) : null}
            </View>
          ) : null}
          {isMember ? (
            <T size={12} color={c.muted}>Your rating is anonymous. Hosts only see their average.</T>
          ) : null}
          {error ? <T size={13} color={c.danger}>{error}</T> : null}
          <View style={{ flexDirection: "row", gap: space.sm }}>
            <Button title="Skip" variant="secondary" style={{ flex: 1 }} onPress={close} disabled={saving} />
            <Button title={saving ? "Sending…" : "Send"} style={{ flex: 1 }} onPress={() => void submit()} disabled={!canSubmit || saving} />
          </View>
        </View>
      </View>
    </Modal>
  );
}
