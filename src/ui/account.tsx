import { androidCallScreenReady } from "@/data/android-incoming-calls";
import { prepareCallAudio } from "@/data/call-sounds";
import { useAuth } from "@/data/auth";
import {
    fetchHostCallAvailability,
    fetchHostPresenceSettings,
    setHostCallAvailability,
    setHostCallPreference,
    setHostLastSeenVisibility,
} from "@/data/host-presence";
import { fetchPhoneCallNotifications, markPhoneCallNotificationRead, type PhoneCallNotification } from "@/data/call-sessions";
import { fetchPhoneConversations, fetchPhoneMessageNotifications, subscribeToAllPhoneMessages, type PhoneMessageNotification } from "@/data/chat";
import { fetchHostMaleMembers } from "@/data/host-members";
import { clearAllPhoneNotifications, fetchDismissedPhoneAnnouncementIds } from "@/data/phone-notifications";
import {
    cancelPhoneAccountDeletion,
    fetchPhoneAccountDeletionStatus,
    requestPhoneAccountDeletion,
    setPhoneBlock,
    type PhoneDeletionReason,
    type PhoneDeletionRequestStatus,
} from "@/data/phone-safety";
import {
    fetchHostPayoutNotifications,
    markHostPayoutNotificationRead,
    type HostPayoutNotification,
} from "@/data/host-payouts";
import {
  fetchPushPreferences,
  getBrowserCallPushStatus,
  registerBrowserCallPush,
  unregisterBrowserCallPush,
  type BrowserCallPushStatus,
  registerPushDevice,
  requestBrowserCallPushPermission,
  sendAndroidCallPushTest,
  sendBrowserCallPushTest,
  showPushTestNotification,
  updatePushPreferences,
} from "@/data/push-notifications";
import { saveDemoProfile, saveOwnProfile } from "@/data/profile";
import { profileInterests, profileLanguages } from "@/data/profile-options";
import { createSupportTicket, fetchSupportTickets, replyToSupportTicket, type SupportTicket } from "@/data/support-tickets";
import DateTimePicker from "@react-native-community/datetimepicker";
import { router, useLocalSearchParams } from "expo-router";
import { createElement, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Linking, Platform, Pressable, TextInput, View } from "react-native";
import { AuthButton, AuthField, AuthFrame, AuthText, OtpBoxes } from "./auth-design";
import {
    Avatar,
    Badge,
    Button,
    Card,
    Chip,
    Chips,
    Empty,
    Field,
    go,
    Icon,
    LoadingCards,
    Notice,
    Row,
    Section,
    Setting,
    Shell,
    T,
  SettingsGroup,
} from "./components";
import { PhotoPicker } from "./photo-picker";
import { people, personFor, useDemo } from "./store";
import { colors as c, feedback, space } from "./theme";
import { Welcome } from "./welcome";
import { priorityIndianLanguages, useLanguage } from "./language";
import { policyFallbacks } from "@/data/policy-content";
import { ExternalLink } from "@/components/external-link";

const INSTAGRAM_SUPPORT_URL = "https://www.instagram.com/aasai_talk/";

function latestEligibleBirthday() {
  const date = new Date();
  date.setFullYear(date.getFullYear() - 18);
  return date;
}

function dateInputValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function isEligibleBirthday(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const birthday = new Date(year, month - 1, day);
  if (birthday.getFullYear() !== year || birthday.getMonth() !== month - 1 || birthday.getDate() !== day)
    return false;
  return birthday <= latestEligibleBirthday();
}

function otpErrorMessage(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code.toLowerCase()
      : "";
  const providerError = `${code} ${detail}`.toLowerCase();
  if (/active admin phone-change request|phone-change request.*expired/.test(providerError))
    return "This admin request has expired. Ask the administrator to send a new phone-change request.";
  if (/phone_provider_disabled|provider.*disabled|phone.*disabled/i.test(providerError)) {
    return "Phone sign-in is not available right now. Please try again later.";
  }
  if (/too-many-requests|quota-exceeded|throttl|rate.?limit/i.test(providerError)) {
    return "Too many attempts were made. Please wait a little, then try again.";
  }
  if (/invalid-phone-number|invalid phone/i.test(providerError)) {
    return "Enter a valid mobile number with the +91 country code.";
  }
  if (/network-request-failed|network error|fetch failed/i.test(providerError)) {
    return "We could not send the code. Check your connection and try again.";
  }
  return "We could not send a verification code. Please try again.";
}

function otpVerificationErrorMessage(error: unknown) {
  const detail = error instanceof Error ? error.message : String(error);
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code.toLowerCase()
      : "";
  const providerError = `${code} ${detail}`.toLowerCase();
  if (/active admin phone-change request|phone-change request.*expired/.test(providerError))
    return "This admin request has expired. Ask the administrator to send a new phone-change request.";
  if (
    /phone identity must match the verified session/.test(providerError)
  )
    return "The verified phone does not match this account. Start again and use the same mobile number.";
  if (
    /otp_expired|invalid_credentials|invalid[_ -]otp|invalid[_ -]token|code.*(expired|invalid)|token.*(expired|invalid)/i.test(
      providerError,
    )
  )
    return "That code is invalid or expired. If you requested another code, use the most recent one.";
  if (
    /over[_ -]sms[_ -]send[_ -]rate[_ -]limit|over[_ -]request[_ -]rate[_ -]limit|too many|rate.?limit/i.test(
      providerError,
    )
  )
    return "Too many verification attempts. Wait a little, then request a new code.";
  if (/network|fetch failed|request_timeout/i.test(providerError))
    return "We could not verify the code. Check your connection and try again.";
  return "We could not verify this code. Please try again or request a new code.";
}

function accountDeletionErrorMessage(error: unknown) {
  const detail = error instanceof Error ? error.message : "";
  if (
    detail === "A valid Supabase phone session is required." ||
    detail === "Phone sign-in is required." ||
    detail === "You must be signed in to continue."
  )
    return "Your sign-in session is no longer valid. Sign in again with the phone number for the account you want to delete.";
  if (detail === "A verified Indian phone identity is required.")
    return "Sign in with the verified Indian phone number for the account you want to delete.";
  if (
    detail ===
    "A registered Aasai Talk account was not found for this verified number."
  )
    return "We could not find a completed account for this verified number.";
  return "We could not submit your deletion request. Please try again.";
}

function logPhoneVerificationFailure(
  stage: "send" | "resend" | "verify",
  error: unknown,
) {
  const code =
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : "unknown";
  console.error(`Phone verification ${stage} failed`, { code });
}

function OnboardingProgress({ step, label }: { step: number; label: string }) {
  return (
    <View style={{ gap: 8, paddingTop: 8 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <T mono size={11} color={c.mint} bold>
          STEP {step} OF 6
        </T>
        <T mono size={11} color={c.secondary}>
          {label}
        </T>
      </Row>
      <View style={{ height: 7, borderRadius: 99, backgroundColor: c.high }}>
        <View
          style={{
            width: `${(step / 6) * 100}%`,
            height: 7,
            borderRadius: 99,
            backgroundColor: c.mint,
          }}
        />
      </View>
    </View>
  );
}

function AgreementCheckbox({
  checked,
  label,
  onPress,
}: {
  checked: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 16,
        borderWidth: 1.5,
        borderColor: checked ? c.mint : c.line,
        backgroundColor: checked ? c.high : c.low,
        opacity: pressed ? 0.72 : 1,
      })}
    >
      <View
        style={{
          width: 23,
          height: 23,
          borderRadius: 7,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 2,
          borderColor: checked ? c.mint : c.secondary,
          backgroundColor: checked ? c.mint : "transparent",
        }}
      >
        {checked && <Icon name="check" size={16} color={c.ink} />}
      </View>
      <T bold size={14} style={{ flex: 1 }}>
        {label}
      </T>
    </Pressable>
  );
}

export function Auth({ mode }: { mode: string }) {
  const d = useDemo();
  const auth = useAuth();
  const params = useLocalSearchParams<{ phone?: string }>();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(60);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode !== "otp" || resendSeconds <= 0) return;
    const timer = setTimeout(
      () => setResendSeconds((value) => value - 1),
      1000,
    );
    return () => clearTimeout(timer);
  }, [mode, resendSeconds]);
  const [gender, setGender] = useState(d.profile.gender);
  const [dob, setDob] = useState(d.profile.dob);
  const [showDate, setShowDate] = useState(false);
  const [guidelinesAccepted, setGuidelinesAccepted] = useState(false);
  const [adultAgeConfirmed, setAdultAgeConfirmed] = useState(false);
  const otpInput = useRef<TextInput>(null);
  const otpPhone = params.phone || phone;
  if (mode === "splash") return <Welcome />;
  if (mode === "create-profile") return <ProfileEdit onboarding />;
  if (mode === "permissions") return <Permissions onboarding />;
  if (mode === "guidelines")
    return (
      <Shell title="Community promise" immersive>
        <OnboardingProgress step={5} label="Almost there" />
        <T size={27} bold>Help keep Aasai Talk kind.</T>
        <T color={c.secondary}>Be genuine, respect boundaries, and keep private information private.</T>
        <Card style={{ gap: 10 }}>
          <Row><Icon name="shield" color={c.mint} /><T bold>Our community standards</T></Row>
          <T size={13} color={c.secondary}>Harassment, scams, impersonation, and sexual exploitation are not allowed. You can block or report anyone at any time.</T>
          <Button title="Read community guidelines" variant="secondary" onPress={() => go("/settings/policies/community")} />
        </Card>
        <AgreementCheckbox
          checked={adultAgeConfirmed}
          label="I confirm that I am 18 years or older"
          onPress={() => setAdultAgeConfirmed((value) => !value)}
        />
        <AgreementCheckbox
          checked={guidelinesAccepted}
          label="I agree to follow the community guidelines"
          onPress={() => setGuidelinesAccepted((value) => !value)}
        />
        <T size={12} color={c.secondary}>Aasai Talk is for adults only. Both confirmations are required to create an account.</T>
        <Button title="Continue" disabled={!guidelinesAccepted || !adultAgeConfirmed} onPress={() => { d.setProfile({ ...d.profile, guidelinesAccepted: true, adultAgeConfirmed: true }); go("/auth/complete"); }} />
      </Shell>
    );
  if (mode === "photo")
    return (
      <Shell title="Add a photo" immersive>
        <OnboardingProgress step={3} label="Profile setup" />
        <View style={{ paddingVertical: 24, alignItems: "center", gap: 16 }}>
          <T size={24} bold>
            Help people recognize you.
          </T>
          <T color={c.secondary} style={{ textAlign: "center" }}>
            Choose a clear photo. You can change it later in your profile.
          </T>
        </View>
        <PhotoPicker uri={d.photo} onChange={d.setPhoto} />
        <Button title="Continue" disabled={!d.photo} onPress={() => go("/auth/gender")} />
        <Button
          title="Back to profile"
          variant="secondary"
          onPress={() => go("/auth/create-profile")}
        />
      </Shell>
    );
  if (mode === "gender")
    return (
      <Shell title="Tell us about you" immersive>
        <OnboardingProgress step={4} label="66% complete" />
        <T size={30} bold>
          Select your gender
        </T>
        <T color={c.secondary}>
          This helps tailor your profile. It never creates a special role.
        </T>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {[
            ["Female", "User profile"],
            ["Male", "User profile"],
          ].map(([title, detail]) => {
            const selected = gender === title;
            return (
              <Pressable
                key={title}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => setGender(title)}
                style={{
                  width: "47%",
                  minHeight: 144,
                  borderRadius: 22,
                  padding: 16,
                  justifyContent: "space-between",
                  backgroundColor: selected ? c.high : c.low,
                  borderWidth: selected ? 2 : 1,
                  borderColor: selected ? c.mint : c.line,
                }}
              >
                <Icon
                  name={
                    title === "Female"
                      ? "user"
                      : title === "Male"
                        ? "users"
                        : "shield"
                  }
                  color={selected ? c.mint : c.secondary}
                  size={28}
                />
                <View>
                  <T bold size={17}>
                    {title}
                  </T>
                  <T size={12} color={c.secondary}>
                    {detail}
                  </T>
                </View>
              </Pressable>
            );
          })}
        </View>
        <Notice>
          Your gender is kept private and never changes your account type
          automatically.
        </Notice>
        <Button
          title="Continue"
          onPress={() => {
            d.setProfile({ ...d.profile, gender });
            go("/auth/birthday");
          }}
        />
      </Shell>
    );
  if (mode === "birthday")
    return (
      <Shell title="When's your birthday?" immersive>
        <OnboardingProgress step={5} label="85% complete" />
        <T size={24} bold>
          Confirm your age
        </T>
        <T color={c.secondary}>
          You must be at least 18 years old to use Aasai Talk.
        </T>
        <Card>
          <T bold>Enter your date of birth</T>
          {Platform.OS !== "web" && (
            <Button
              title={dob || "Choose birthday"}
              variant="secondary"
              onPress={() => setShowDate(true)}
            />
          )}
          {showDate && Platform.OS !== "web" && (
            <DateTimePicker
              mode="date"
              value={
                Number.isNaN(Date.parse(dob))
                  ? new Date(2000, 0, 1)
                  : new Date(`${dob}T12:00:00`)
              }
              maximumDate={latestEligibleBirthday()}
              onChange={(event, date) => {
                setShowDate(
                  Platform.OS === "ios" && event.type !== "dismissed",
                );
                if (event.type === "set" && date)
                  setDob(
                    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
                  );
              }}
            />
          )}
        </Card>
        {error && <Notice error>{error}</Notice>}
        <Notice>
          Your birthday is never shown publicly. It is only used to keep the
          community age-appropriate.
        </Notice>
        <Button
          title="Continue"
          onPress={() => {
            const date = new Date(`${dob}T00:00:00`);
            const today = new Date();
            const age =
              today.getFullYear() -
              date.getFullYear() -
              (today.getMonth() < date.getMonth() ||
              (today.getMonth() === date.getMonth() &&
                today.getDate() < date.getDate())
                ? 1
                : 0);
            const valid =
              !Number.isNaN(date.getTime()) &&
              `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}` ===
                dob;
            if (!valid || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || age < 18)
              return setError(
                "You need to meet the minimum age requirement to use Aasai Talk.",
              );
            d.setProfile({ ...d.profile, dob });
            go("/auth/guidelines");
          }}
        />
      </Shell>
    );
  if (mode === "complete")
    return (
      <Shell immersive>
        <View style={{ paddingVertical: 78, alignItems: "center", gap: 16 }}>
          <Icon name="check-circle" size={64} color={c.mint} />
          <T size={28} bold>
            You're all set!
          </T>
          <T color={c.secondary} style={{ textAlign: "center" }}>
            Welcome to Aasai Talk. Your profile is ready to use.
          </T>
        </View>
        <Button
          title={busy ? "Finishing setup…" : "Continue to Aasai Talk"}
          disabled={busy}
          onPress={() => {
            setError("");
            setBusy(true);
            const completedProfile = {
              ...d.profile,
              guidelinesAccepted: true,
              adultAgeConfirmed: true,
            };
            d.setProfile(completedProfile);
            void (auth.demoPhone
              ? auth.getIdentityToken().then((token) => saveDemoProfile(auth.demoPhone!, completedProfile, token))
              : auth.user
                ? saveOwnProfile(completedProfile)
                : Promise.reject(new Error("Phone session is missing.")))
              .then((saveResult) => {
                const photoResult =
                  saveResult && typeof saveResult === "object"
                    ? saveResult
                    : undefined;
                const savedPhoto = photoResult?.photo;
                if (auth.demoPhone) auth.markPhoneProfileComplete();
                if (auth.demoPhone) d.setPhoto(savedPhoto || "");
                else if (savedPhoto) d.setPhoto(savedPhoto);
                d.setProfile({
                  ...completedProfile,
                  photo: auth.demoPhone
                    ? savedPhoto || ""
                    : savedPhoto || completedProfile.photo,
                });
                router.replace("/explore");
              })
              .catch((saveError) => {
                console.error(
                  "Failed to save authenticated profile:",
                  saveError,
                );
                if (auth.demoPhone && d.photo && !/^https:\/\//i.test(d.photo))
                  d.setPhoto("");
                setError(
                  saveError instanceof Error
                    ? saveError.message
                    : "We could not save your profile. Please try again.",
                );
              })
              .finally(() => setBusy(false));
          }}
        />
        {error && <Notice error>{error}</Notice>}
      </Shell>
    );
  return (
    <AuthFrame otp={mode === "otp"} phone={otpPhone}>
      {mode === "otp" ? (
        <>
          <OtpBoxes code={code} error={Boolean(error)} onPress={() => otpInput.current?.focus()} />
          <TextInput
            ref={otpInput}
            accessibilityLabel="Verification code"
            value={code}
            onChangeText={(value) => {
              setCode(value.replace(/\D/g, "").slice(0, 6));
              setError("");
            }}
            keyboardType="number-pad"
            maxLength={6}
            autoFocus
            style={{ position: "absolute", opacity: 0, width: 1, height: 1 }}
          />
          {error ? <Notice error>{error}</Notice> : null}
          <AuthButton
            title={busy ? "Verifying…" : "Verify OTP"}
            disabled={busy}
            loading={busy}
            onPress={() => {
              if (code.length !== 6 || !otpPhone) {
                setError("Enter the six-digit verification code.");
                return;
              }
              setBusy(true);
              void auth
                .verifyOtp(otpPhone, code)
                .then((profileComplete) =>
                  router.replace(
                    profileComplete ? "/explore" : "/auth/create-profile",
                  ),
                )
                .catch((verificationError) => {
                  logPhoneVerificationFailure("verify", verificationError);
                  setError(otpVerificationErrorMessage(verificationError));
                })
                .finally(() => setBusy(false));
            }}
          />
          <AuthButton
            title={
              resendSeconds > 0
                ? `Resend in 00:${String(resendSeconds).padStart(2, "0")}`
                : sent
                  ? "Resend code"
                  : "Resend code"
            }
            variant="secondary"
            disabled={resendSeconds > 0 || busy}
            loading={busy}
            onPress={() => {
              setSent(true);
              setResendSeconds(60);
              setCode("");
              setError("");
              if (!otpPhone) return;
              setBusy(true);
              void auth
                .sendOtp(otpPhone)
                .catch((sendError) => {
                  logPhoneVerificationFailure("resend", sendError);
                  setError(otpErrorMessage(sendError));
                  setResendSeconds(0);
                })
                .finally(() => setBusy(false));
            }}
          />
          <AuthButton
            title="Change phone number"
            variant="ghost"
            onPress={() => go("/auth/login")}
          />
        </>
      ) : (
        <>
          <AuthField
            label="Mobile number (+91)"
            value={phone}
            onChange={(value) => {
              setPhone(value.replace(/\D/g, "").slice(0, 10));
              setError("");
            }}
            numeric
            placeholder="98765 43210"
            error={error}
          />
          <AuthButton
            title={busy ? "Sending code…" : "Continue with phone"}
            disabled={busy}
            loading={busy}
            icon="arrow-right"
            onPress={() => {
              if (!/^\d{10}$/.test(phone)) {
                setError("Enter a valid 10-digit mobile number.");
                return;
              }
              const formattedPhone = `+91${phone}`;
              setBusy(true);
              void auth
                .sendOtp(formattedPhone)
                .then(() => {
                  setResendSeconds(60);
                  router.push({
                    pathname: "/[...route]",
                    params: { route: ["auth", "otp"], phone: formattedPhone },
                  });
                })
                .catch((sendError) => {
                  logPhoneVerificationFailure("send", sendError);
                  setError(otpErrorMessage(sendError));
                })
                .finally(() => setBusy(false));
            }}
          />
          <AuthText size={12} color={c.muted}>
            A secure verification code will be sent to your number.
          </AuthText>
        </>
      )}
    </AuthFrame>
  );
}
/**
 * This is intentionally separate from Settings: it is the only account route
 * that may be opened without an existing session. It never accepts an account
 * identifier as proof of ownership; phone OTP must verify possession of the
 * registered phone number before the existing deletion-request flow appears.
 */
export function PublicAccountDeletion() {
  const auth = useAuth();
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const requestOtp = () => {
    if (!/^\d{10}$/.test(phone)) {
      setError("Enter the 10-digit mobile number registered with Aasai Talk.");
      return;
    }
    setBusy(true);
    setError("");
    void auth
      .sendOtp(`+91${phone}`)
      .then(() => {
        setSent(true);
        setCode("");
      })
      .catch((sendError) => setError(otpErrorMessage(sendError)))
      .finally(() => setBusy(false));
  };

  const verifyOwnership = () => {
    if (code.length !== 6) {
      setError("Enter the six-digit verification code.");
      return;
    }
    setBusy(true);
    setError("");
    void auth
      .verifyOtp(`+91${phone}`, code)
      .then(() => {
        // Keep the verified owner's session on
        // the deletion route instead of letting the normal post-login route
        // take them to Explore.
        router.replace("/settings/delete-account");
      })
      .catch((verificationError) =>
        setError(
          verificationError instanceof Error
            ? verificationError.message
            : "That code is invalid or expired. Request a new code and try again.",
        ),
      )
      .finally(() => setBusy(false));
  };

  return (
    <Shell title="Delete your Aasai Talk account" publicPage>
      <T size={24} bold>Request account deletion</T>
      <T color={c.secondary}>
        To protect your account, verify the mobile number registered with Aasai Talk. We never process a request based only on a phone number or user ID.
      </T>
      <Card style={{ backgroundColor: c.low, borderWidth: 1, borderColor: c.line, borderRadius: 18, padding: 18, gap: 10 }}>
        <T bold size={16}>How it works</T>
        <T size={13} color={c.secondary}>1. Enter your registered Indian mobile number.</T>
        <T size={13} color={c.secondary}>2. Verify the one-time code sent to that number.</T>
        <T size={13} color={c.secondary}>3. Select a reason and type DELETE to send a review request.</T>
      </Card>
      <Card style={{ backgroundColor: c.low, borderWidth: 1, borderColor: c.line, borderRadius: 18, padding: 18, gap: 12 }}>
        <T bold size={16}>Verify account ownership</T>
        {!sent ? (
          <>
            <Field
              label="Registered mobile number"
              value={phone}
              onChange={(value) => {
                setPhone(value.replace(/\D/g, "").slice(0, 10));
                setError("");
              }}
              placeholder="98765 43210"
              numeric
            />
            <Button title={busy ? "Sending code…" : "Send verification code"} disabled={busy} onPress={requestOtp} />
          </>
        ) : (
          <>
            <T size={13} color={c.secondary}>A verification code was sent to +91 {phone}. Enter it below to continue.</T>
            <Field
              label="Verification code"
              value={code}
              onChange={(value) => {
                setCode(value.replace(/\D/g, "").slice(0, 6));
                setError("");
              }}
              placeholder="6-digit code"
              numeric
            />
            <Button title={busy ? "Verifying…" : "Verify and continue"} disabled={busy} onPress={verifyOwnership} />
            <Button title="Use a different number" variant="secondary" disabled={busy} onPress={() => { setSent(false); setCode(""); setError(""); }} />
          </>
        )}
        {error ? <Notice error>{error}</Notice> : null}
      </Card>
      <Card style={{ backgroundColor: c.low, borderWidth: 1, borderColor: c.line, borderRadius: 18, padding: 18, gap: 8 }}>
        <T bold size={16}>What happens to your data</T>
        <T size={13} color={c.secondary}>After a verified request is submitted, Aasai Talk reviews it before any account deletion is completed. Your account remains active during review.</T>
        <T size={13} color={c.secondary}>When deletion is approved and processed, we remove account profile data and associated in-app content where applicable. Payment, support, safety, and fraud-prevention records may be retained only when required for legal, accounting, security, dispute-resolution, or fraud-prevention purposes.</T>
        <T size={13} color={c.secondary}>Need help? After verifying your number, you can use Help & support inside Aasai Talk.</T>
      </Card>
    </Shell>
  );
}

export function ProfileEdit({ onboarding }: { onboarding?: boolean }) {
  const d = useDemo();
  const auth = useAuth();
  const [form, setForm] = useState(() =>
    onboarding ? { ...d.profile, name: "", username: "" } : d.profile,
  );
  // Keep the selected file local until the server has published it.
  const [photo, setPhoto] = useState(() =>
    onboarding ? d.photo : d.profile.photo || "",
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [photoMessage, setPhotoMessage] = useState("");
  const [photoPublished, setPhotoPublished] = useState(false);
  const [busy, setBusy] = useState(false);
  const [avatar, setAvatar] = useState(false);
  const [showDate, setShowDate] = useState(false);
  const change = (key: keyof typeof form, value: string | string[]) => {
    setForm((v) => ({ ...v, [key]: value }));
    setSaved(false);
    setPhotoPublished(false);
  };
  return (
    <Shell title={onboarding ? "Create your profile" : "Edit profile"}>
      {onboarding && <View style={{ gap: 3, marginBottom: 2 }}><T size={22} bold>Set up your profile</T><T size={13} color={c.secondary}>Add the details people need to recognise you.</T></View>}
      <Card style={{ padding: 13, gap: 10 }}>
        <Row style={{ alignItems: "center", gap: 12 }}>
          <Avatar size={52} name={form.name} photoUrl={photo} />
          <View style={{ flex: 1, gap: 1 }}>
            <T bold size={15}>Profile photo <T size={12} color={c.secondary}>(optional)</T></T>
            <T size={12} color={c.secondary}>You can add or change this anytime.</T>
          </View>
          <Button title={photo ? "Change" : "Add photo"} variant="secondary" onPress={() => setAvatar(!avatar)} style={{ minHeight: 42, paddingHorizontal: 13 }} />
        </Row>
      </Card>
      {avatar && (
        <PhotoPicker
          uri={photo}
          disabled={busy}
          onChange={(uri) => {
            setPhoto(uri);
            setError("");
            setPhotoMessage("");
            setSaved(false);
            setPhotoPublished(false);
          }}
        />
      )}
      {(["name", "username", "city"] as const).map((key) => (
        <Field
          key={key}
          label={key[0].toUpperCase() + key.slice(1)}
          value={form[key]}
          onChange={(v) => change(key, v)}
        />
      ))}
      <Card style={{ padding: 14, gap: 8 }}>
        <T size={13} color={c.secondary}>Date of birth</T>
        {Platform.OS === "web" ? (
          createElement("input", {
            type: "date",
            value: form.dob,
            max: dateInputValue(latestEligibleBirthday()),
            "aria-label": "Date of birth",
            onChange: (event: { target: { value: string } }) => change("dob", event.target.value),
            style: {
              width: "100%",
              height: 50,
              border: `1.5px solid ${c.line}`,
              borderRadius: 14,
              padding: "0 14px",
              background: c.surface,
              color: c.text,
              fontSize: 16,
              boxSizing: "border-box",
            },
          })
        ) : (
          <Button
            title={form.dob || "Choose date of birth"}
            variant="secondary"
            onPress={() => setShowDate(true)}
          />
        )}
        {showDate && Platform.OS !== "web" && (
          <DateTimePicker
            mode="date"
            value={new Date(`${form.dob || "2000-01-01"}T12:00:00`)}
            maximumDate={latestEligibleBirthday()}
            onChange={(event, date) => {
              setShowDate(Platform.OS === "ios" && event.type !== "dismissed");
              if (event.type === "set" && date)
                change(
                  "dob",
                  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
                );
            }}
          />
        )}
      </Card>
      <Field
        label="Bio"
        value={form.bio}
        onChange={(v) => change("bio", v)}
        multiline
      />
      <Section title="Gender" />
      <Chips
        items={["Male", "Female"]}
        selected={form.gender}
        onChange={(v) => change("gender", v)}
      />
      <Section title="Languages" />
      <Row style={{ flexWrap: "wrap" }}>
        {profileLanguages.map((x) => (
          <Chip
            key={x}
            title={x}
            selected={form.languages.includes(x)}
            onPress={() =>
              change(
                "languages",
                form.languages.includes(x)
                  ? form.languages.filter((y) => y !== x)
                  : [...form.languages, x],
              )
            }
          />
        ))}
      </Row>
      <Section title="Interests" />
      <Row style={{ flexWrap: "wrap" }}>
        {profileInterests.map((x) => (
          <Chip
            key={x}
            title={x}
            selected={form.interests.includes(x)}
            onPress={() =>
              change(
                "interests",
                form.interests.includes(x)
                  ? form.interests.filter((y) => y !== x)
                  : [...form.interests, x],
              )
            }
          />
        ))}
      </Row>
      {busy && photo && !/^https:\/\//i.test(photo) ? (
        <View
          accessibilityLiveRegion="assertive"
          style={{
            gap: 13,
            padding: 18,
            borderRadius: 22,
            backgroundColor: feedback.success.background,
            borderWidth: 1,
            borderColor: feedback.success.border,
          }}
        >
          <Row style={{ alignItems: "center", gap: 12 }}>
            <View style={{ width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", backgroundColor: feedback.success.iconBackground }}>
              <ActivityIndicator color={c.success} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T bold size={16}>Securing your new photo</T>
              <T size={12} color={c.secondary}>Please keep this screen open.</T>
            </View>
          </Row>
          <View style={{ gap: 8 }}>
            {[
              "Uploading your image securely",
              "Updating your profile photo",
              "Publishing it immediately",
            ].map((step, index) => (
              <Row key={step} style={{ alignItems: "center", gap: 9 }}>
                <View style={{ width: 21, height: 21, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: index === 0 ? c.success : feedback.success.iconBackground }}>
                  <T bold size={11} color={index === 0 ? c.ink : feedback.success.accent}>{index + 1}</T>
                </View>
                <T size={13} bold={index === 0} color={index === 0 ? c.text : c.secondary}>{step}</T>
              </Row>
            ))}
          </View>
        </View>
      ) : null}
      {error.includes("nudity policy") ? (
        <View
          accessibilityLiveRegion="assertive"
          style={{
            gap: 10,
            padding: 18,
            borderRadius: 20,
            backgroundColor: feedback.error.background,
            borderWidth: 1,
            borderColor: feedback.error.border,
            borderLeftWidth: 6,
            borderLeftColor: c.error,
          }}
        >
          <Row style={{ alignItems: "center", gap: 10 }}>
            <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: feedback.error.iconBackground }}>
              <Icon name="shield" size={20} color={c.error} />
            </View>
            <T bold size={17} color={c.error}>Photo not allowed</T>
          </Row>
          <T size={14} color={feedback.error.text}>
            Explicit sexual or nude images are not allowed on Aasai Talk. Choose another clear, non-explicit photo.
          </T>
          <T size={12} color={feedback.error.text}>
            This image was not saved and is not visible to other people.
          </T>
        </View>
      ) : error ? <Notice error>{error}</Notice> : null}
      {saved && (
        <Notice
          tone={photoMessage ? "warning" : "success"}
          title="Profile updated"
        >
          {photoMessage
            ? `${photoMessage} Your other profile changes have been saved.`
            : photoPublished
              ? "Your profile and new photo are now live."
              : "Your changes have been saved."}
        </Notice>
      )}
      <Button
        title={busy ? "Saving…" : onboarding ? "Continue" : "Save changes"}
        disabled={busy}
        onPress={() => {
          const name = form.name.trim();
          const city = form.city.trim();
          if (name.length < 2 || name.length > 50 || /[\r\n]/.test(name))
            return setError("Enter a name between 2 and 50 characters.");
          if (!/^[a-zA-Z0-9_]{3,20}$/.test(form.username))
            return setError("Use a 3–20 character username with letters, numbers, or underscores.");
          if (city.length < 2 || city.length > 80 || /[\r\n]/.test(city))
            return setError("Enter a valid city.");
          const bio = form.bio.trim();
          if (bio.length > 500)
            return setError("Keep your bio to 500 characters or fewer.");
          if (!isEligibleBirthday(form.dob))
            return setError("Choose a valid date of birth. You must be 18 or older.");
          if (!["Female", "Male"].includes(form.gender))
            return setError("Choose Male or Female to continue.");
          if (!form.languages.length)
            return setError("Choose at least one language.");
          if (form.languages.length > 4)
            return setError("Choose up to 4 languages.");
          if (!form.interests.length)
            return setError("Choose at least one interest.");
          if (form.interests.length > 6)
            return setError("Choose up to 6 interests.");
          if (onboarding) {
            d.setProfile({ ...form, name, city, bio: form.bio.trim(), photo });
            setError("");
            go("/auth/guidelines");
            return;
          }
          setBusy(true);
          void (
            auth.demoPhone
              ? auth.getIdentityToken().then((token) =>
                  saveDemoProfile(
                    auth.demoPhone!,
                    { ...form, name, city, bio, photo },
                    token,
                    d.profile.photo,
                  ),
                )
              : auth.user
                ? saveOwnProfile({ ...form, name, city, bio: form.bio.trim() })
                : Promise.reject(new Error("Phone session is missing."))
          )
            .then((saveResult) => {
              const photoResult =
                saveResult && typeof saveResult === "object"
                  ? saveResult
                  : undefined;
              const savedPhoto = photoResult?.photo || d.profile.photo || "";
              d.setPhoto(savedPhoto);
              setPhoto(savedPhoto);
              d.setProfile({ ...form, name, city, bio: form.bio.trim(), photo: savedPhoto });
              setPhotoMessage(photoResult?.photoMessage || "");
              setPhotoPublished(photoResult?.photoStatus === "published");
              setError("");
              setSaved(true);
            })
            .catch((saveError) => {
              console.error("Failed to save profile:", saveError);
              // A failed upload or profile save must not leave the local file
              // URI in the editor or global profile state.
              const savedPhoto = d.profile.photo || "";
              setPhoto(savedPhoto);
              d.setPhoto(savedPhoto);
              setPhotoMessage("");
              setPhotoPublished(false);
              setError(
                saveError instanceof Error
                  ? saveError.message
                  : "We could not save your profile. Check your details and try again.",
              );
            })
            .finally(() => setBusy(false));
        }}
      />
    </Shell>
  );
}
export function Profile() {
  const d = useDemo();
  const auth = useAuth();
  const approvedHost = d.hostStatus === "approved";
  const inCall = d.active?.status === "Connected" || d.active?.status === "Ringing";
  // The host Online switch (accepting calls), not app presence.
  const [acceptingCalls, setAcceptingCalls] = useState<boolean | null>(null);
  useEffect(() => {
    if (!approvedHost || !auth.demoPhone) return;
    let active = true;
    const load = async () => {
      try {
        const online = await fetchHostCallAvailability(await auth.getIdentityToken());
        if (active) setAcceptingCalls(online);
      } catch (error) {
        console.warn("Unable to load call availability:", error);
      }
    };
    void load();
    const interval = setInterval(() => void load(), 10000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [approvedHost, auth.demoPhone, auth.getIdentityToken]);
  return (
    <Shell title="My profile">
      <View style={{ alignItems: "center", gap: 6, paddingVertical: space.md }}>
        <Avatar size={96} />
        <T variant="title" style={{ marginTop: space.sm }}>
          {d.profile.name}
        </T>
        <T variant="callout" color={c.muted}>@{d.profile.username}</T>
        {approvedHost && acceptingCalls !== null && (
          <View>
            <Badge
              text={inCall ? "Busy on another call" : acceptingCalls ? "Online" : "Offline"}
              tone={inCall ? "warning" : acceptingCalls ? "success" : "info"}
            />
          </View>
        )}
        <Button
          title="Edit profile"
          icon="edit-2"
          variant="secondary"
          size="sm"
          style={{ marginTop: space.sm, minWidth: 160 }}
          onPress={() => go("/profile/edit")}
        />
      </View>
      {d.profile.bio || d.profile.languages.length || d.profile.interests.length ? (
        <Card>
          {d.profile.bio ? <T color={c.secondary}>{d.profile.bio}</T> : null}
          <Row style={{ flexWrap: "wrap", gap: 6 }}>
            {[...d.profile.languages, ...d.profile.interests].map((x) => (
              <Chip key={x} title={x} />
            ))}
          </Row>
        </Card>
      ) : null}
      <SettingsGroup title="Activity">
        {approvedHost ? (
          <Setting
            title="Call availability"
            detail={acceptingCalls === null ? "Choose audio and video calls" : acceptingCalls ? "Online · receiving calls" : "Offline · not receiving calls"}
            icon="radio"
            onPress={() => go("/profile/availability")}
          />
        ) : null}
        {d.profile.gender !== "Female" ? (
          <Setting title="Favorites" icon="heart" onPress={() => go("/favorites")} />
        ) : null}
        <Setting title="Call history" icon="phone" onPress={() => go("/calls")} />
        {d.paid && d.hostStatus !== "approved" ? (
          <Setting title="Wallet" detail={`${d.balance.toLocaleString("en-IN")} coins`} icon="credit-card" onPress={() => go("/wallet")} />
        ) : null}
        <Setting title="Notifications" icon="bell" onPress={() => go("/notifications")} />
      </SettingsGroup>
      <SettingsGroup>
        <Setting title="Settings" icon="settings" onPress={() => go("/settings")} />
      </SettingsGroup>
    </Shell>
  );
}
export function Permissions({ onboarding }: { onboarding?: boolean }) {
  const [settingsError, setSettingsError] = useState("");
  const permissions = [
    ["mic", "Microphone", "Asked only when you start an audio or video call."],
    ["video", "Camera", "Asked only when you start or accept a video call."],
    ["bell", "Notifications", "Optional. Turn these on when you want call and message alerts."],
    ["image", "Photos and media", "Asked only when you choose a profile picture or share media."],
  ] as const;
  return (
    <Shell
      title={onboarding ? "Make room for conversations" : "App permissions"}
    >
      {onboarding && <OnboardingProgress step={5} label="One quick note" />}
      <T size={24} bold>Permissions, when you need them.</T>
      <T color={c.secondary}>
        You can set up your account now. Aasai Talk asks for access only when you choose a feature that needs it.
      </T>
      <Card style={{ gap: 14 }}>
        {permissions.map(([icon, title, detail]) => (
          <Row key={title} style={{ alignItems: "flex-start", gap: 12 }}>
            <View style={{ width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: c.high }}>
              <Icon name={icon} color={c.mint} size={19} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
              <T bold>{title}</T>
              <T size={12.5} color={c.secondary}>{detail}</T>
            </View>
          </Row>
        ))}
      </Card>
      {Platform.OS === "web" ? (
        <Notice>
          Manage permissions in your settings.
        </Notice>
      ) : (
        <>
          <Notice>You can change an allowed permission anytime in your settings.</Notice>
          {!onboarding && (
            <Button
              title="Open settings"
              icon="settings"
              variant="secondary"
              onPress={() => {
                setSettingsError("");
                void Linking.openSettings().catch((error: unknown) =>
                  setSettingsError(
                    error instanceof Error
                      ? error.message
                      : "Unable to open settings. Open Aasai Talk settings to manage permissions.",
                  ),
                );
              }}
            />
          )}
          {settingsError ? <Notice error>{settingsError}</Notice> : null}
        </>
      )}
      {onboarding && (
        <Button
          title="Continue"
          onPress={() => go("/auth/guidelines")}
        />
      )}
    </Shell>
  );
}
export function Settings({
  mode = "settings",
  policy,
}: {
  mode?: string;
  policy?: string;
}) {
  const d = useDemo();
  const auth = useAuth();
  const { language, languageLabel, setLanguage } = useLanguage();
  const [message, setMessage] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [question, setQuestion] = useState("");
  const [deleteReason, setDeleteReason] = useState("");
  const [otherDeleteReason, setOtherDeleteReason] = useState("");
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  // undefined = still loading; null = no request on file.
  const [deletionStatus, setDeletionStatus] = useState<PhoneDeletionRequestStatus | null | undefined>(undefined);
  useEffect(() => {
    if (mode !== "delete-account" || !auth.demoPhone) return;
    let active = true;
    void auth
      .getIdentityToken()
      .then(fetchPhoneAccountDeletionStatus)
      .then((status) => { if (active) setDeletionStatus(status); })
      .catch((error) => {
        console.warn("Unable to load account-deletion status:", error);
        if (active) setDeletionStatus(null);
      });
    return () => { active = false; };
  }, [mode, auth.demoPhone, auth.getIdentityToken]);
  const [refreshing, setRefreshing] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState("");
  const [browserAlerts, setBrowserAlerts] = useState<BrowserCallPushStatus | null>(null);
  useEffect(() => {
    if (mode !== "notifications" || Platform.OS !== "web" || !auth.demoPhone) return;
    let active = true;
    void getBrowserCallPushStatus()
      .then(async (status) => {
        if (!active) return;
        setBrowserAlerts(status);
        // Keep this browser's subscription current on the server.
        if (status === "on") await registerBrowserCallPush(await auth.getIdentityToken());
      })
      .catch((error) => console.warn("Unable to check browser call alerts:", error));
    return () => {
      active = false;
    };
  }, [mode, auth.demoPhone, auth.getIdentityToken]);
  const [notificationPreferencesLoading, setNotificationPreferencesLoading] = useState(false);
  const [notificationPreferencesBusy, setNotificationPreferencesBusy] = useState(false);
  const [notificationPreferencesError, setNotificationPreferencesError] = useState("");
  const [callAvailability, setCallAvailability] = useState(false);
  const [acceptAudioCalls, setAcceptAudioCalls] = useState(true);
  const [acceptVideoCalls, setAcceptVideoCalls] = useState(true);
  const [canAcceptAudioCalls, setCanAcceptAudioCalls] = useState(false);
  const [canAcceptVideoCalls, setCanAcceptVideoCalls] = useState(false);
  const [availabilityLoading, setAvailabilityLoading] = useState(
    mode === "privacy" || mode === "availability",
  );
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const [availabilityError, setAvailabilityError] = useState("");
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [pendingPhoneChange, setPendingPhoneChange] = useState<{
    newPhone: string;
    expiresAt: string;
  } | null>(null);
  const [phoneChangeCode, setPhoneChangeCode] = useState("");
  const [phoneChangeOtpSent, setPhoneChangeOtpSent] = useState(false);
  const [phoneChangeBusy, setPhoneChangeBusy] = useState(false);
  const [phoneChangeMessage, setPhoneChangeMessage] = useState("");
  const [phoneChangeError, setPhoneChangeError] = useState("");
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const [hostShowLastSeen, setHostShowLastSeen] = useState(true);
  const [hostPrivacyLoaded, setHostPrivacyLoaded] = useState(false);
  const [pushTest, setPushTest] = useState<"call" | "message" | "missed" | "safety">("call");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [supportLoading, setSupportLoading] = useState(false);
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportSubject, setSupportSubject] = useState("");
  const [supportCategory, setSupportCategory] = useState<SupportTicket["category"]>("other");
  const [supportMessage, setSupportMessage] = useState("");
  const [selectedTicket, setSelectedTicket] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");
  const approvedHost = d.profile.gender === "Female" && d.hostStatus === "approved";
  const setPrefs = d.setPrefs;
  useEffect(() => {
    if (mode !== "notifications") return;
    if (!auth.demoPhone) {
      setNotificationPreferencesLoading(false);
      setNotificationPreferencesError("Sign in with your phone number to manage notification preferences.");
      return;
    }
    let active = true;
    setNotificationPreferencesLoading(true);
    setNotificationPreferencesError("");
    void auth.getIdentityToken()
      .then(fetchPushPreferences)
      .then((preferences) => {
        if (!active) return;
        setPrefs((current) => ({
          ...current,
          "Call alerts": preferences.calls,
          "Message alerts": preferences.messages,
          "Payment updates": preferences.wallet,
          Announcements: preferences.announcements,
        }));
      })
      .catch((error: unknown) => {
        if (active)
          setNotificationPreferencesError(
            error instanceof Error
              ? error.message
              : "Unable to load notification preferences.",
          );
      })
      .finally(() => {
        if (active) setNotificationPreferencesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth.demoPhone, auth.getIdentityToken, mode, setPrefs]);
  useEffect(() => {
    if (
      !auth.demoPhone ||
      !approvedHost ||
      (mode !== "availability" && mode !== "privacy") ||
      availabilityBusy
    )
      return;
    let active = true;
    let refreshInFlight = false;
    const refreshPresenceSettings = async () => {
      if (!active || refreshInFlight) return;
      refreshInFlight = true;
      try {
        const idToken = await auth.getIdentityToken();
        const settings = await fetchHostPresenceSettings(idToken);
        if (!active) return;
        setCallAvailability(settings.acceptingCalls);
        setAcceptAudioCalls(settings.acceptingAudioCalls);
        setAcceptVideoCalls(settings.acceptingVideoCalls);
        setCanAcceptAudioCalls(settings.canAcceptAudioCalls);
        setCanAcceptVideoCalls(settings.canAcceptVideoCalls);
        setPendingPhoneChange(settings.pendingPhoneChange);
        setHostShowLastSeen(settings.showLastSeen);
        setHostPrivacyLoaded(true);
        if (mode === "availability") setAvailabilityError("");
        else setPrivacyError("");
      } catch (error: unknown) {
        if (mode === "availability")
          console.error("Unable to load call availability:", error);
        if (active) {
          const detail =
            mode === "availability"
              ? "We could not load your call availability. Please try again."
              : error instanceof Error
                ? error.message
                : "Unable to load Host presence settings.";
          if (mode === "availability") setAvailabilityError(detail);
          else setPrivacyError(detail);
        }
      } finally {
        refreshInFlight = false;
        if (active) setAvailabilityLoading(false);
      }
    };
    void refreshPresenceSettings();
    const refreshInterval =
      mode === "availability"
        ? setInterval(() => void refreshPresenceSettings(), 10000)
        : null;
    return () => {
      active = false;
      if (refreshInterval !== null) clearInterval(refreshInterval);
    };
  }, [
    approvedHost,
    auth.demoPhone,
    auth.getIdentityToken,
    availabilityBusy,
    mode,
    availabilityRetry,
  ]);
  useEffect(() => {
    setPhoneChangeCode("");
    setPhoneChangeOtpSent(false);
    setPhoneChangeMessage("");
    setPhoneChangeError("");
  }, [pendingPhoneChange?.newPhone]);
  useEffect(() => {
    setPendingPhoneChange(null);
    setPhoneChangeCode("");
    setPhoneChangeOtpSent(false);
    setPhoneChangeMessage("");
    setPhoneChangeError("");
  }, [auth.demoPhone]);
  const saveHostCallPreference = (
    callType: "audio" | "video",
    accepting: boolean,
  ) => {
    if (availabilityBusy || availabilityLoading) return;
    setAvailabilityBusy(true);
    setAvailabilityError("");
    void auth
      .getIdentityToken()
      .then((idToken) => setHostCallPreference(idToken, callType, accepting))
      .then(() => {
        if (callType === "audio") setAcceptAudioCalls(accepting);
        else setAcceptVideoCalls(accepting);
      })
      .catch((error: unknown) => {
        console.error("Unable to update Host call preferences:", error);
        setAvailabilityError(
          error instanceof Error
            ? error.message
            : "We could not update your call preference. Please try again.",
        );
      })
      .finally(() => setAvailabilityBusy(false));
  };
  const sendPhoneChangeCode = async () => {
    if (!pendingPhoneChange || phoneChangeBusy) return;
    const stage = phoneChangeOtpSent ? "resend" : "send";
    setPhoneChangeBusy(true);
    setPhoneChangeError("");
    setPhoneChangeMessage("");
    try {
      if (stage === "resend")
        await auth.resendHostPhoneChangeOtp(pendingPhoneChange.newPhone);
      else
        await auth.sendHostPhoneChangeOtp(pendingPhoneChange.newPhone);
      setPhoneChangeOtpSent(true);
      setPhoneChangeMessage(`A verification code was sent to ${pendingPhoneChange.newPhone}.`);
    } catch (error: unknown) {
      logPhoneVerificationFailure(stage, error);
      setPhoneChangeError(otpErrorMessage(error));
    } finally {
      setPhoneChangeBusy(false);
    }
  };
  const verifyPhoneChangeCode = async () => {
    if (!pendingPhoneChange || phoneChangeBusy) return;
    setPhoneChangeBusy(true);
    setPhoneChangeError("");
    setPhoneChangeMessage("");
    try {
      await auth.verifyHostPhoneChangeOtp(
        pendingPhoneChange.newPhone,
        phoneChangeCode.replace(/\D/g, ""),
      );
      setPhoneChangeMessage("Your login phone number has been verified and updated.");
      setPhoneChangeCode("");
      setPhoneChangeOtpSent(false);
    } catch (error: unknown) {
      logPhoneVerificationFailure("verify", error);
      setPhoneChangeError(otpVerificationErrorMessage(error));
    } finally {
      setPhoneChangeBusy(false);
    }
  };
  useEffect(() => {
    if (mode !== "help" || !auth.demoPhone) return;
    let active = true;
    setSupportLoading(true);
    void auth.getIdentityToken().then(fetchSupportTickets).then((value) => { if (active) setTickets(value); }).catch((error: unknown) => { if (active) setMessage(error instanceof Error ? error.message : "Unable to load support requests."); }).finally(() => { if (active) setSupportLoading(false); });
    return () => { active = false; };
  }, [mode, auth.demoPhone]);
  useEffect(() => {
    if (mode === "policies") void d.refreshPlatformData();
  }, [d.refreshPlatformData, mode]);
  const refreshAccountData = async () => {
    setRefreshing(true);
    try {
      await d.refreshUserData();
    } catch (error) {
      console.error("Failed to refresh account data:", error);
      setMessage("Unable to refresh your account data. Please try again.");
    } finally {
      setRefreshing(false);
    }
  };
  if (mode === "permissions") return <Permissions />;
  if (mode === "language")
    return (
      <Shell title="App language">
        <T size={24} bold>Choose your app language</T>
        <T color={c.secondary}>
          Choose how Aasai Talk appears. English is the default.
        </T>
        {priorityIndianLanguages.filter((item) => item.code === "en").map((item) => {
          const selected = language === item.code;
          return <Pressable
            key={item.code}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => void setLanguage(item.code)}
            style={({ pressed }) => ({
              minHeight: 84, padding: 18, borderRadius: 22, borderWidth: 1.5,
              borderColor: selected ? c.mint : c.line, backgroundColor: selected ? c.high : c.surface,
              opacity: pressed ? 0.72 : 1, flexDirection: "row", alignItems: "center", gap: 14,
            })}
          >
            <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: selected ? c.mint : c.low }}>
              <Icon name="globe" color={selected ? c.ink : c.mint} size={21} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <T bold size={17}>{item.nativeLabel}</T>
              <T size={12} color={c.secondary}>Default app language</T>
            </View>
            {selected ? <Icon name="check-circle" color={c.success} size={24} /> : null}
          </Pressable>;
        })}
        <Section title="Indian languages" />
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {priorityIndianLanguages.filter((item) => item.code !== "en" && item.available).map((item) => {
            const selected = language === item.code;
            return <Pressable
              key={item.code}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => void setLanguage(item.code)}
              style={({ pressed }) => ({
                width: "48.4%", minHeight: 104, padding: 14, borderRadius: 20, borderWidth: 1.5,
                borderColor: selected ? c.mint : c.line, backgroundColor: selected ? c.high : c.low,
                opacity: pressed ? 0.72 : 1, justifyContent: "space-between",
              })}
            >
              <View style={{ alignSelf: "flex-end", width: 23, height: 23, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: selected ? c.success : c.surface, borderWidth: selected ? 0 : 1, borderColor: c.line }}>
                {selected ? <Icon name="check" color={c.ink} size={15} /> : null}
              </View>
              <View style={{ gap: 2 }}>
                <T bold size={17} numberOfLines={1}>{item.nativeLabel}</T>
                <T size={12} color={c.secondary}>{item.label}</T>
              </View>
            </Pressable>;
          })}
        </View>
      </Shell>
    );
  if (
    mode === "availability" &&
    d.profile.gender === "Female" &&
    d.hostStatus === "approved"
  )
    return (
      <Shell title="Call availability">
        <T size={24} bold>Choose when callers can reach you</T>
        <Card style={{ gap: 12 }}>
          <T bold size={17}>Call types</T>
          <T size={12} color={c.secondary}>
            Choose which kinds of calls male members can start with you.
          </T>
          {canAcceptAudioCalls ? (
            <Setting
              title="Accept audio calls"
              detail="Show the audio call option on your Host profile."
              icon="phone"
              value={acceptAudioCalls}
              onToggle={(next) => saveHostCallPreference("audio", next)}
            />
          ) : (
            <Notice>Audio calls are not enabled in your approved Host profile.</Notice>
          )}
          {canAcceptVideoCalls ? (
            <Setting
              title="Accept video calls"
              detail="Show the video call option on your Host profile."
              icon="video"
              value={acceptVideoCalls}
              onToggle={(next) => saveHostCallPreference("video", next)}
            />
          ) : (
            <Notice>Video calls are not enabled in your approved Host profile.</Notice>
          )}
          <Section title="Availability" />
          <T bold size={17}>
            Call availability
          </T>
          <Badge
            text={
                d.active?.status === "Connected" || d.active?.status === "Ringing"
                  ? "On a call"
                : callAvailability
                  ? "Available for calls"
                  : "Offline"
            }
            warning={d.active?.status === "Connected" || d.active?.status === "Ringing"}
          />
          {Platform.OS === "android" || Platform.OS === "web" ? (
            <Setting
              title={availabilityLoading ? "Checking setting…" : callAvailability ? "Go Offline" : "Go Online"}
              detail={Platform.OS === "web" ? "Stay available while this browser is minimized. Go Offline stops new calls on all devices." : "Keep the app open to receive calls. Go Offline stops new calls on all devices."}
              icon="phone"
              value={callAvailability}
              onToggle={(next) => {
                if (availabilityBusy || availabilityLoading) return;
                if (next) prepareCallAudio();
                setAvailabilityBusy(true);
                setAvailabilityError("");
                void (async () => {
                  const idToken = await auth.getIdentityToken();
                  await setHostCallAvailability(idToken, next);
                  setCallAvailability(next);
                })()
                  .catch((error: unknown) => {
                    const reason = error instanceof Error ? error.message : "";
                    setAvailabilityError(
                      reason.includes("call notifications") ||
                        reason.includes("Allow notifications") ||
                        reason.includes("phone-account") ||
                        reason.includes("phone account")
                        ? "Turn on call notifications in your settings before enabling this."
                        : reason || "We could not update your call availability. Please try again.",
                    );
                  })
                  .finally(() => setAvailabilityBusy(false));
              }}
            />
          ) : (
            <Notice>
              Accepting calls while away requires the Android app.
            </Notice>
          )}
          {Platform.OS === "android" ? (
            <T size={12} color={c.secondary}>
              Keep Aasai Talk open to receive incoming calls. Android background call alerts are disabled.
            </T>
          ) : null}
          {Platform.OS === "web" && callAvailability ? (
            <Notice>Keep Aasai Talk open to receive calls. For alerts while minimized, enable browser call alerts in Settings → Notifications where supported.</Notice>
          ) : null}
          {availabilityBusy ? <ActivityIndicator color={c.mint} /> : null}
          {availabilityError ? (
            <>
              <Notice error>{availabilityError}</Notice>
              <Button
                title="Try again"
                variant="secondary"
                disabled={availabilityLoading || availabilityBusy}
                onPress={() => {
                  setAvailabilityError("");
                  setAvailabilityLoading(true);
                  setAvailabilityRetry((retry) => retry + 1);
                }}
              />
              {Platform.OS === "android" ? (
                <Button
                  title="Open app settings"
                  variant="secondary"
                  onPress={() => {
                    void Linking.openSettings().catch((error: unknown) => {
                      console.error("Unable to open Android app settings:", error);
                      setAvailabilityError(
                        "Unable to open app settings. Open Android Settings and allow notifications for Aasai Talk.",
                      );
                    });
                  }}
                />
              ) : null}
            </>
          ) : null}
        </Card>
        {pendingPhoneChange ? (
          <Card style={{ gap: 12 }}>
            <Section title="Account phone number" />
            <T bold size={17}>Verify your new login number</T>
            <T size={12} color={c.secondary}>
              An administrator requested a change to {pendingPhoneChange.newPhone}.
              It expires {new Date(pendingPhoneChange.expiresAt).toLocaleString("en-IN", {
                dateStyle: "medium",
                timeStyle: "short",
              })}. Your
              number and account data change only after you verify the SMS code.
            </T>
            {phoneChangeOtpSent ? (
              <>
                <TextInput
                  accessibilityLabel="Phone change verification code"
                  value={phoneChangeCode}
                  onChangeText={(value) => setPhoneChangeCode(value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6-digit code"
                  keyboardType="number-pad"
                  maxLength={6}
                  autoComplete="one-time-code"
                  style={{
                    minHeight: 48,
                    borderWidth: 1,
                    borderColor: c.line,
                    borderRadius: 14,
                    paddingHorizontal: 14,
                    color: c.ink,
                    backgroundColor: c.surface,
                  }}
                />
                <Button
                  title={phoneChangeBusy ? "Verifying…" : "Verify phone number"}
                  disabled={phoneChangeBusy || phoneChangeCode.replace(/\D/g, "").length !== 6}
                  onPress={() => void verifyPhoneChangeCode()}
                />
                <Button
                  title={phoneChangeBusy ? "Sending…" : "Send a new code"}
                  variant="secondary"
                  disabled={phoneChangeBusy}
                  onPress={() => void sendPhoneChangeCode()}
                />
              </>
            ) : (
              <Button
                title={phoneChangeBusy ? "Sending code…" : "Send verification code"}
                disabled={phoneChangeBusy}
                onPress={() => void sendPhoneChangeCode()}
              />
            )}
            {phoneChangeBusy ? <ActivityIndicator color={c.mint} /> : null}
            {phoneChangeError ? <Notice error>{phoneChangeError}</Notice> : null}
            {phoneChangeMessage ? <Notice>{phoneChangeMessage}</Notice> : null}
          </Card>
        ) : null}
      </Shell>
    );
  if (mode === "privacy" || mode === "notifications") {
    const names =
      mode === "privacy"
        ? [
            "Show online status",
            "Show last seen",
            "Allow messages",
            "Allow calls",
          ]
        : ["Message alerts", "Call alerts", "Payment updates", "Announcements"];
    return (
      <Shell
        title={
          mode === "privacy" ? "Privacy and safety" : "Notification preferences"
        }
      >
        <T color={c.secondary}>{mode === "privacy" ? "Choose what you want to share." : "Choose how Aasai Talk keeps you updated."}</T>
        <Card style={{ gap: 2 }}>
          <T bold size={15}>{mode === "privacy" ? "Your privacy" : "Alerts"}</T>
          <T size={12} color={c.muted}>{mode === "privacy" ? "You can change these at any time." : "Turn off anything you do not want to receive."}</T>
          {names.map((x) => (
            <Setting
              key={x}
              title={x}
              value={
                mode === "privacy" &&
                x === "Show last seen" &&
                approvedHost &&
                hostPrivacyLoaded
                  ? hostShowLastSeen
                  : d.prefs[x]
              }
              detail={
                mode === "notifications" && notificationPreferencesLoading
                  ? "Loading saved preference…"
                  : undefined
              }
              onToggle={(v) => {
                if (mode === "notifications") {
                  if (
                    notificationPreferencesLoading ||
                    notificationPreferencesBusy ||
                    !auth.demoPhone
                  )
                    return;
                  const previous = d.prefs;
                  const next = { ...previous, [x]: v };
                  setNotificationPreferencesBusy(true);
                  setNotificationPreferencesError("");
                  setPrefs(next);
                  void auth
                    .getIdentityToken()
                    .then((idToken) =>
                      updatePushPreferences(idToken, {
                        calls: next["Call alerts"] !== false,
                        messages: next["Message alerts"] !== false,
                        wallet: next["Payment updates"] !== false,
                        announcements: next.Announcements !== false,
                      }),
                    )
                    .catch((error: unknown) => {
                      setPrefs(previous);
                      setNotificationPreferencesError(
                        error instanceof Error
                          ? error.message
                          : "Unable to save notification preferences.",
                      );
                    })
                    .finally(() => setNotificationPreferencesBusy(false));
                  return;
                }
                const next = { ...d.prefs, [x]: v };
                if (
                  mode === "privacy" &&
                  x === "Show last seen" &&
                  approvedHost &&
                  auth.demoPhone
                ) {
                  if (privacyBusy) return;
                  setPrivacyBusy(true);
                  setPrivacyError("");
                  void auth
                    .getIdentityToken()
                    .then((idToken) => setHostLastSeenVisibility(idToken, v))
                    .then(() => {
                      setHostShowLastSeen(v);
                      setHostPrivacyLoaded(true);
                      d.setPrefs(next);
                    })
                    .catch((error: unknown) =>
                      setPrivacyError(
                        error instanceof Error
                          ? error.message
                          : "Unable to update last-seen privacy.",
                      ),
                    )
                    .finally(() => setPrivacyBusy(false));
                  return;
                }
                d.setPrefs(next);
              }}
              icon={mode === "privacy" ? "shield" : "bell"}
            />
          ))}
        </Card>
        {mode === "notifications" && notificationPreferencesLoading ? (
          <Notice>Loading your saved notification preferences…</Notice>
        ) : null}
        {mode === "notifications" && notificationPreferencesBusy ? (
          <Notice>Saving your notification preference…</Notice>
        ) : null}
        {mode === "notifications" && notificationPreferencesError ? (
          <Notice error>{notificationPreferencesError}</Notice>
        ) : null}
        {mode === "notifications" && Platform.OS === "web" && (
          <Card style={{ gap: 12 }}>
            <Row style={{ justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <T bold size={15}>Call alerts on this browser</T>
                <T size={12.5} color={c.secondary}>
                  Get a notification for incoming calls even when Aasai Talk is in the background.
                </T>
              </View>
              {browserAlerts ? (
                <Badge
                  text={
                    browserAlerts === "on"
                      ? "On"
                      : browserAlerts === "blocked"
                        ? "Blocked"
                        : browserAlerts === "off"
                          ? "Off"
                          : "Not available"
                  }
                  tone={browserAlerts === "on" ? "success" : browserAlerts === "blocked" ? "error" : browserAlerts === "off" ? "info" : "warning"}
                />
              ) : null}
            </Row>
            {browserAlerts === "install" ? (
              <Notice tone="info" title="Add Aasai Talk to your Home Screen">
                On iPhone or iPad, tap Share in Safari, choose Add to Home Screen, then open Aasai Talk from the new icon and turn on alerts here.
              </Notice>
            ) : browserAlerts === "unsupported" ? (
              <Notice tone="warning">This browser can’t receive call alerts. Use Chrome, Edge, Firefox or Safari.</Notice>
            ) : browserAlerts === "blocked" ? (
              <Notice tone="warning" title="Notifications are blocked">
                Click the icon next to the address bar, allow Notifications for this site, then reload this page.
              </Notice>
            ) : browserAlerts === "off" ? (
              <Button
                title={pushBusy ? "Turning on…" : "Turn on call alerts"}
                icon="bell"
                loading={pushBusy}
                disabled={pushBusy || !auth.demoPhone}
                onPress={() => {
                  setPushBusy(true);
                  setPushMessage("");
                  void requestBrowserCallPushPermission()
                    .then(() => auth.getIdentityToken())
                    .then(registerBrowserCallPush)
                    .then(() => {
                      setBrowserAlerts("on");
                      setPushMessage("Call alerts are on for this browser.");
                    })
                    .catch(async (error: unknown) => {
                      setBrowserAlerts(await getBrowserCallPushStatus().catch(() => "off" as const));
                      setPushMessage(error instanceof Error ? error.message : "Unable to turn on call alerts.");
                    })
                    .finally(() => setPushBusy(false));
                }}
              />
            ) : browserAlerts === "on" ? (
              <Row style={{ gap: 10 }}>
                <Button
                  title={pushBusy ? "Sending…" : "Send a test alert"}
                  icon="send"
                  variant="secondary"
                  style={{ flex: 1 }}
                  disabled={pushBusy || !auth.demoPhone}
                  onPress={() => {
                    setPushBusy(true);
                    setPushMessage("");
                    void auth.getIdentityToken()
                      .then(sendBrowserCallPushTest)
                      .then(() => setPushMessage("Test alert sent. It should appear in a few seconds."))
                      .catch((error: unknown) => setPushMessage(error instanceof Error ? error.message : "Unable to send the test alert."))
                      .finally(() => setPushBusy(false));
                  }}
                />
                <Button
                  title="Turn off"
                  variant="ghost"
                  disabled={pushBusy || !auth.demoPhone}
                  onPress={() => {
                    setPushBusy(true);
                    setPushMessage("");
                    void auth.getIdentityToken()
                      .then(unregisterBrowserCallPush)
                      .then(() => {
                        setBrowserAlerts("off");
                        setPushMessage("Call alerts are off for this browser.");
                      })
                      .catch((error: unknown) => setPushMessage(error instanceof Error ? error.message : "Unable to turn off call alerts."))
                      .finally(() => setPushBusy(false));
                  }}
                />
              </Row>
            ) : null}
            {pushMessage ? (
              <Notice tone={/ are on|test alert sent| are off/i.test(pushMessage) ? "success" : /blocked|allow|does not support|home screen|permission/i.test(pushMessage) ? "warning" : "error"}>
                {pushMessage}
              </Notice>
            ) : null}
          </Card>
        )}
        {mode === "notifications" ? (
          <Notice>
            Announcement preferences control which active announcements appear in your inbox.
          </Notice>
        ) : null}
        {mode === "privacy" && privacyError ? (
          <Notice error>{privacyError}</Notice>
        ) : null}
        {mode === "notifications" && Platform.OS === "android" && (
          <Card style={{ gap: 10 }}>
            <T bold size={15}>Android background call alerts</T>
            <T size={12} color={c.muted}>
              Your phone rings for calls even when Aasai Talk is closed. Tap Enable once to also get the full-screen call screen, and allow Aasai Talk to run in the background so Android does not stop alerts. A force-stopped app, no internet or turned-off notifications can still block alerts.
            </T>
            <Button
              title={pushBusy ? "Enabling…" : "Enable Android call alerts"}
              icon="bell"
              disabled={pushBusy || !auth.demoPhone}
              onPress={() => {
                setPushBusy(true);
                setPushMessage("");
                void auth.getIdentityToken()
                  .then((idToken) => registerPushDevice(idToken, {
                    calls: d.prefs["Call alerts"] !== false,
                    messages: d.prefs["Message alerts"] !== false,
                    wallet: d.prefs["Payment updates"] !== false,
                    announcements: d.prefs.Announcements !== false,
                  }))
                  .then(async (token) => {
                    if (!token) {
                      setPushMessage("Allow notifications in Android settings, then try again.");
                      return;
                    }
                    setPushMessage(await androidCallScreenReady()
                      ? "Android call alerts are enabled on this device."
                      : "Android call alerts are enabled on this device. Calls ring as a notification. For the full-screen call screen, allow the phone permissions and enable Aasai Talk in Phone accounts (Calling accounts), then tap Enable again.");
                  })
                  .catch((error: unknown) => setPushMessage(
                    error instanceof Error ? error.message : "Unable to enable Android call alerts.",
                  ))
                  .finally(() => setPushBusy(false));
              }}
            />
            <Button
              title="Allow background running"
              icon="battery"
              variant="secondary"
              onPress={() => {
                setPushMessage("");
                void Linking.sendIntent("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS")
                  .then(() => setPushMessage("Find Aasai Talk in the list and choose Don't optimize (or Unrestricted). On Xiaomi, Vivo, Oppo and Realme phones also turn on Autostart for Aasai Talk."))
                  .catch(() => Linking.openSettings().then(
                    () => setPushMessage("Open Battery and choose Unrestricted (or No restrictions) for Aasai Talk."),
                  ))
                  .catch(() => setPushMessage("Open Android Settings > Apps > Aasai Talk > Battery and choose Unrestricted."));
              }}
            />
            <Button
              title={pushBusy ? "Sending…" : "Send Android test alert"}
              variant="secondary"
              disabled={pushBusy || !auth.demoPhone}
              onPress={() => {
                setPushBusy(true);
                setPushMessage("");
                void auth.getIdentityToken()
                  .then(sendAndroidCallPushTest)
                  .then(() => setPushMessage("A test alert was sent. Check this device's notifications."))
                  .catch((error: unknown) => setPushMessage(
                    error instanceof Error ? error.message : "Unable to send the Android test alert.",
                  ))
                  .finally(() => setPushBusy(false));
              }}
            />
            {pushMessage ? (
              <Notice tone={/phone accounts|^allow|choose|unrestricted/i.test(pushMessage) ? "warning" : /enabled|test alert.*sent/i.test(pushMessage) ? "success" : "error"}>
                {pushMessage}
              </Notice>
            ) : null}
          </Card>
        )}
        {mode === "notifications" && Platform.OS === "ios" && (
          <>
            <Button
              title={pushBusy ? "Enabling…" : "Enable push notifications"}
              icon="bell"
              disabled={pushBusy || !auth.demoPhone}
              onPress={() => {
                setPushBusy(true);
                setPushMessage("");
                void auth.getIdentityToken()
                  .then((idToken) => registerPushDevice(idToken, {
                    calls: d.prefs["Call alerts"] !== false,
                    messages: d.prefs["Message alerts"] !== false,
                    wallet: d.prefs["Payment updates"] !== false,
                    announcements: d.prefs.Announcements !== false,
                  }))
                  .then((token) => setPushMessage(token
                    ? "Push notifications are enabled."
                    : "Allow notifications in your settings to receive alerts."))
                  .catch((error) => setPushMessage(error instanceof Error ? error.message : "Unable to enable push notifications."))
                  .finally(() => setPushBusy(false));
              }}
            />
            {pushMessage ? <Notice tone={/enabled|test alert.*sent/i.test(pushMessage) ? "success" : /blocked|allow|does not support|home screen|permission/i.test(pushMessage) ? "warning" : "error"}>{pushMessage}</Notice> : null}
            <Card style={{ gap: 10 }}>
              <T bold size={15}>Check your notifications</T>
              <T size={12} color={c.muted}>This sends a test alert only for you. It does not contact anyone.</T>
              <Chips items={["call", "message", "missed", "safety"]} selected={pushTest} onChange={(value) => setPushTest(value as typeof pushTest)} />
              <Button title="Show test alert" variant="secondary" disabled={pushBusy} onPress={() => {
                setPushBusy(true);
                setPushMessage("");
                void showPushTestNotification(pushTest)
                  .then(() => setPushMessage("Test alert sent. Lock the phone or open the notification tray to check it."))
                  .catch((error) => setPushMessage(error instanceof Error ? error.message : "Unable to show a test alert."))
                  .finally(() => setPushBusy(false));
              }} />
            </Card>
          </>
        )}
        <Card style={{ gap: 2 }}>
          <T bold size={15}>{mode === "privacy" ? "Safety tools" : "Device settings"}</T>
          <T size={12} color={c.muted}>{mode === "privacy" ? "Review the people you have blocked." : "Manage your permissions."}</T>
          <Setting
            title={mode === "privacy" ? "Blocked users" : "System permissions"}
            icon="settings"
            onPress={() =>
              go(
                mode === "privacy"
                  ? "/settings/blocked-users"
                  : "/settings/permissions",
              )
            }
          />
        </Card>
      </Shell>
    );
  }
  if (mode === "blocked-users")
    return (
      <Shell title="Blocked users">
        {d.blocked.length ? (
          d.blocked.map((id) => (
            <Setting
              key={id}
              title={personFor(id).name}
              detail="Blocked"
              icon="slash"
              onPress={() => go(`/block/${id}`)}
            />
          ))
        ) : (
          <Empty
            icon="shield"
            title="You haven’t blocked anyone"
            message="People you block will appear here. You can unblock them at any time."
          />
        )}
      </Shell>
    );
  if (mode === "policies") {
    const policyKey = (policy || "privacy").toLowerCase();
    const sections =
      d.policies[policyKey]?.length > 0
        ? d.policies[policyKey]
        : policyFallbacks[policyKey] || policyFallbacks.privacy;
    const policyTitle = policy === "terms"
      ? "Terms and Conditions"
      : policy === "community"
        ? "Community Guidelines"
        : policy === "safety"
          ? "Safety Center"
          : policy === "refund"
            ? "Refund and Payment Policy"
            : "Privacy Policy";
    const policyTabs = [
      ["Privacy", "privacy"],
      ["Terms", "terms"],
      ["Guidelines", "community"],
      ["Safety", "safety"],
      ["Payments", "refund"],
    ] as const;
    const policyIcon =
      policyKey === "terms"
        ? "file-text"
        : policyKey === "community"
          ? "heart"
          : policyKey === "refund"
            ? "credit-card"
            : "shield";
    const renderPolicyDescription = (description: string) => {
      const [before, ...after] = description.split(INSTAGRAM_SUPPORT_URL);
      if (after.length === 0)
        return (
          <T color={c.secondary} style={{ lineHeight: 22 }}>
            {description}
          </T>
        );
      return (
        <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
          <T color={c.secondary} style={{ lineHeight: 22 }}>{before}</T>
          <ExternalLink href={INSTAGRAM_SUPPORT_URL} asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Aasai Talk on Instagram"
            >
              <T color={c.mint} style={{ lineHeight: 22, textDecorationLine: "underline" }}>
                @aasai_talk
              </T>
            </Pressable>
          </ExternalLink>
          <T color={c.secondary} style={{ lineHeight: 22 }}>
            {after.join(INSTAGRAM_SUPPORT_URL)}
          </T>
        </View>
      );
    };
    return (
      <Shell title={policyTitle} publicPage={!auth.authenticated}>
        <Card style={{ gap: 12, padding: 20, backgroundColor: c.surface }}>
          <View style={{ width: 48, height: 48, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: c.high }}>
            <Icon name={policyIcon} size={23} color={c.mint} />
          </View>
          <View style={{ gap: 4 }}>
            <T size={25} bold>{policyTitle}</T>
            <T color={c.secondary}>
              Clear information to help keep Aasai Talk fair, respectful, and safe.
            </T>
          </View>
          <Chips
            items={policyTabs.map(([label]) => label)}
            selected={policyTabs.find(([, key]) => key === policyKey)?.[0] || "Privacy"}
            onChange={(label) => {
              const selected = policyTabs.find(([tab]) => tab === label);
              if (selected) go(`/settings/policies/${selected[1]}`);
            }}
            compact
          />
        </Card>
        {sections.map((section, index) => (
          <Card key={`${policyKey}-${section.title}`} style={{ gap: 9, padding: 18 }}>
            <Row style={{ alignItems: "flex-start", gap: 12 }}>
              <View style={{ width: 32, height: 32, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: c.high }}>
                <T size={13} bold color={c.mint}>{String(index + 1).padStart(2, "0")}</T>
              </View>
              <View style={{ flex: 1, gap: 6 }}>
                <T size={17} bold>{section.title}</T>
                {renderPolicyDescription(section.description)}
              </View>
            </Row>
          </Card>
        ))}
        <ExternalLink href={INSTAGRAM_SUPPORT_URL} asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Contact Aasai Talk on Instagram"
            style={{ alignItems: "center", paddingVertical: 8 }}
          >
            <T size={12} color={c.mint} style={{ textAlign: "center", textDecorationLine: "underline" }}>
              Questions? Contact us on Instagram
            </T>
          </Pressable>
        </ExternalLink>
      </Shell>
    );
  }
  if (mode === "help") {
    const loadTickets = async () => {
      if (!auth.demoPhone) return;
      setSupportLoading(true); setMessage("");
      try { setTickets(await fetchSupportTickets(await auth.getIdentityToken())); }
      catch (error) { setMessage(error instanceof Error ? error.message : "Unable to load support requests."); }
      finally { setSupportLoading(false); }
    };
    const submitTicket = async () => {
      if (!auth.demoPhone || supportBusy) return;
      setSupportBusy(true); setMessage("");
      try { await createSupportTicket(await auth.getIdentityToken(), supportSubject, supportCategory, supportMessage); setSupportSubject(""); setSupportMessage(""); setSupportCategory("other"); await loadTickets(); setMessage("Your support request has been sent. We will reply here."); }
      catch (error) { setMessage(error instanceof Error ? error.message : "Unable to send your request."); }
      finally { setSupportBusy(false); }
    };
    const sendReply = async () => {
      if (!selectedTicket || !replyDraft.trim() || supportBusy) return;
      setSupportBusy(true); setMessage("");
      try { await replyToSupportTicket(await auth.getIdentityToken(), selectedTicket, replyDraft); setReplyDraft(""); await loadTickets(); }
      catch (error) { setMessage(error instanceof Error ? error.message : "Unable to send your message."); }
      finally { setSupportBusy(false); }
    };
    const current = tickets.find((ticket) => ticket.id === selectedTicket);
    return <Shell title="Help & support">
      <T size={24} bold>{current ? current.subject : "How can we help?"}</T>
      <T color={c.secondary}>{current ? "Reply here if our team needs more details." : "Send a private request to our support team. You can follow every reply here."}</T>
      {current ? <>
        <Button title="Back to support requests" variant="secondary" onPress={() => setSelectedTicket(null)} />
        <Card style={{ gap: 12 }}>
          <Badge text={current.status === "in_review" ? "In review" : current.status === "waiting_for_member" ? "Reply needed" : current.status === "resolved" ? "Resolved" : "Sent"} />
          {current.messages.map((item) => <View key={item.id} style={{ alignSelf: item.sender_type === "member" ? "flex-end" : "flex-start", maxWidth: "88%", padding: 13, borderRadius: 16, backgroundColor: item.sender_type === "member" ? c.high : c.low, gap: 4 }}><T bold size={12}>{item.sender_type === "member" ? "You" : "Aasai Talk support"}</T><T>{item.message}</T><T size={11} color={c.secondary}>{new Date(item.created_at).toLocaleString()}</T></View>)}
          {current.status !== "resolved" && <><TextInput value={replyDraft} onChangeText={setReplyDraft} placeholder="Write a reply" placeholderTextColor={c.muted} selectionColor={c.mint} multiline maxLength={2000} style={{ minHeight: 90, borderWidth: 1, borderColor: c.line, borderRadius: 16, padding: 13, color: c.text, backgroundColor: c.low, textAlignVertical: "top" }} /><Button title={supportBusy ? "Sending…" : "Send reply"} disabled={!replyDraft.trim() || supportBusy} onPress={() => void sendReply()} /></>}
        </Card>
      </> : <>
        <Card style={{ gap: 12 }}>
          <T bold size={18}>Start a support request</T>
          <Field label="What do you need help with?" value={supportSubject} onChange={setSupportSubject} placeholder="Example: I need help with my recharge" />
          <T size={13} color={c.secondary}>Choose a topic</T>
          <Chips items={["Account", "Payments", "Calls", "Safety", "Other"]} selected={supportCategory[0].toUpperCase() + supportCategory.slice(1)} onChange={(value) => setSupportCategory(value.toLowerCase() as SupportTicket["category"])} />
          <TextInput value={supportMessage} onChangeText={setSupportMessage} placeholder="Tell us what happened and include any useful details." placeholderTextColor={c.muted} selectionColor={c.mint} multiline maxLength={2000} style={{ minHeight: 120, borderWidth: 1, borderColor: c.line, borderRadius: 16, padding: 13, color: c.text, backgroundColor: c.low, textAlignVertical: "top" }} />
          <Button title={supportBusy ? "Sending…" : "Send to support"} disabled={supportBusy || supportSubject.trim().length < 3 || !supportMessage.trim()} onPress={() => void submitTicket()} />
        </Card>
        <Section title="Your support requests" />
        {supportLoading ? <LoadingCards /> : tickets.length ? tickets.map((ticket) => <Card key={ticket.id}><Setting title={ticket.subject} detail={`${ticket.category} · ${ticket.status.replaceAll("_", " ")}`} icon="help-circle" onPress={() => setSelectedTicket(ticket.id)} /></Card>) : <Empty icon="help-circle" title="No support requests yet" message="When you need help, your requests and our replies will appear here." />}
      </>}
      {message && <Notice tone={/unable|invalid|error|could not/i.test(message) ? "error" : "success"}>{message}</Notice>}
    </Shell>;
  }
  if (mode === "logout" || mode === "delete-account")
    return (
      <Shell title={mode === "logout" ? "Log out" : "Delete account"}>
        <Empty
          icon={mode === "logout" ? "log-out" : "alert-triangle"}
          title={mode === "logout" ? "See you again soon?" : "Before you go"}
          message={
            mode === "logout"
              ? "You can return to your conversations after signing in."
              : "Submit a deletion request for review. Your account remains active until the request is processed."
          }
        />
        {d.active && (
          <Notice tone="warning" title="You’re still on a call">End your current call before continuing.</Notice>
        )}
        {mode === "delete-account" && deletionStatus === undefined ? <LoadingCards count={1} /> : null}
        {mode === "delete-account" && (deletionStatus?.status === "pending" || deletionStatus?.status === "processing") ? (
          <Card style={{ gap: 10 }}>
            <Row style={{ justifyContent: "space-between", alignItems: "center" }}>
              <T bold size={17}>Your deletion request</T>
              <Badge
                text={deletionStatus.status === "pending" ? "Waiting for review" : "Being processed"}
                tone="warning"
              />
            </Row>
            <T size={13} color={c.secondary}>
              {`Requested on ${new Date(deletionStatus.requested_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}. `}
              {deletionStatus.status === "pending"
                ? `Your account will be deleted after review, by ${new Date(deletionStatus.scheduled_for).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}. Until then you can keep using Aasai Talk, and you can cancel this request.`
                : "Our team is completing the deletion. Contact Help & support if you want to stop it."}
            </T>
          </Card>
        ) : null}
        {mode === "delete-account" && deletionStatus !== undefined && deletionStatus?.status !== "pending" && deletionStatus?.status !== "processing" && (
          <Card>
            <T bold size={17}>
              Why are you leaving?
            </T>
            <T size={12} color={c.secondary}>
              Tell us what happened. This helps improve Aasai Talk.
            </T>
            <Chips
              items={[
                "Asked for money",
                "Not interested",
                "Unable to hear",
                "Buddy not polite",
                "Abusive language",
                "Others",
              ]}
              selected={deleteReason}
              onChange={setDeleteReason}
            />
            {deleteReason === "Others" && (
              <Field
                label="Tell us more"
                value={otherDeleteReason}
                onChange={setOtherDeleteReason}
                placeholder="Share your reason"
                multiline
              />
            )}
            <Notice>
              Your request will be reviewed, and your account deleted within 15 days. You can cancel it before then.
            </Notice>
            <Field
              label="Type DELETE to confirm"
              value={confirmation}
              onChange={setConfirmation}
            />
          </Card>
        )}
        {message && <Notice tone={/could not|unable|failed|already being|no pending/i.test(message) ? "error" : "success"}>{message}</Notice>}
        {mode === "logout" || (deletionStatus !== undefined && deletionStatus?.status !== "pending" && deletionStatus?.status !== "processing") ? <Button
          title={mode === "logout" ? "Log out" : deleteSubmitting ? "Sending request…" : "Request account deletion"}
          variant="danger"
          disabled={
            !!d.active ||
            deleteSubmitting ||
            (mode === "delete-account" &&
              (confirmation.trim().toUpperCase() !== "DELETE" ||
                !deleteReason ||
                (deleteReason === "Others" && !otherDeleteReason.trim())))
          }
          onPress={() => {
            if (mode === "logout") {
              void auth
                .signOut()
                .then(() => {
                  d.setActive(null);
                  router.dismissAll();
                  router.replace("/auth/login");
                })
                .catch((signOutError) => {
                  console.error("Supabase sign-out failed:", signOutError);
                  setMessage("We could not log you out. Please try again.");
                });
            } else {
              setDeleteSubmitting(true);
              void auth
                .getIdentityToken()
                .then((idToken) =>
                  requestPhoneAccountDeletion(
                    idToken,
                    deleteReason as PhoneDeletionReason,
                    otherDeleteReason.trim(),
                  ),
                )
                .then((scheduledFor) => {
                  d.setDeletionRequest({
                    reason: deleteReason,
                    details: otherDeleteReason.trim(),
                    requestedAt: new Date().toISOString(),
                  });
                  setDeletionStatus({
                    status: "pending",
                    reason: deleteReason,
                    requested_at: new Date().toISOString(),
                    scheduled_for: scheduledFor,
                  });
                  setConfirmation("");
                  setMessage(
                    "Your deletion request has been received. We will review it before completing the deletion.",
                  );
                })
                .catch((error) => {
                  console.error("Failed to submit account deletion request:", error);
                  setMessage(accountDeletionErrorMessage(error));
                })
                .finally(() => setDeleteSubmitting(false));
            }
          }}
        /> : null}
        {mode === "delete-account" && deletionStatus?.status === "pending" ? (
          <Button
            title={deleteSubmitting ? "Cancelling…" : "Cancel deletion and keep my account"}
            disabled={deleteSubmitting}
            onPress={() => {
              setDeleteSubmitting(true);
              setMessage("");
              void auth
                .getIdentityToken()
                .then(cancelPhoneAccountDeletion)
                .then(() => {
                  d.setDeletionRequest(null as never);
                  setDeletionStatus({ ...deletionStatus, status: "cancelled" });
                  setMessage("Your deletion request was cancelled. Your account stays active.");
                })
                .catch((error) => setMessage(error instanceof Error ? error.message : "Unable to cancel the request."))
                .finally(() => setDeleteSubmitting(false));
            }}
          />
        ) : (
          <Button
            title="Keep my account"
            variant="secondary"
            onPress={() => go("/profile")}
          />
        )}
      </Shell>
    );
  return (
    <Shell
      title="Settings"
      refreshing={refreshing}
      onRefresh={refreshAccountData}
    >
      {d.profile.gender === "Female" && (
        <SettingsGroup title="Hosting">
          {d.hostStatus === "none" ? (
            <Setting
              title="Become a Host"
              detail="Talk with people and earn. Apply for admin review."
              icon="star"
              onPress={() => go("/host/apply")}
            />
          ) : null}
          {d.hostStatus === "pending" ? (
            <Setting
              title="Host application"
              detail="Pending review"
              icon="clock"
              onPress={() => go("/host/status")}
            />
          ) : null}
          {d.hostStatus === "approved" ? (
            <Setting
              title="Host earnings & withdrawals"
              detail="View available earnings and request a withdrawal."
              icon="credit-card"
              onPress={() => go("/host/withdraw")}
            />
          ) : null}
        </SettingsGroup>
      )}
      <SettingsGroup title="Preferences">
        <Setting
          title="App language"
          detail={languageLabel}
          icon="globe"
          onPress={() => go("/settings/language")}
        />
        <Setting
          title="Notifications"
          icon="bell"
          onPress={() => go("/notifications")}
        />
        <Setting
          title="Help & support"
          detail="Send a private request and follow our replies."
          icon="help-circle"
          onPress={() => go("/settings/help")}
        />
      </SettingsGroup>
      <SettingsGroup title="Legal & safety">
        {([
          ["Privacy policy", "settings/policies/privacy", "lock"],
          ["Terms and conditions", "settings/policies/terms", "file-text"],
          ["Safety center", "settings/policies/safety", "shield"],
          ["Community guidelines", "settings/policies/community", "users"],
        ] as const).map(([name, path, icon]) => (
          <Setting key={path} title={name} icon={icon} onPress={() => go(`/${path}`)} />
        ))}
      </SettingsGroup>
      <SettingsGroup title="Account">
        <Setting title="Log out" icon="log-out" onPress={() => go("/settings/logout")} />
        <Setting title="Delete account" icon="trash-2" danger onPress={() => go("/settings/delete-account")} />
      </SettingsGroup>
      <T variant="caption" color={c.muted} style={{ textAlign: "center", marginTop: space.sm }}>
        Aasai Talk · Version 1.0
      </T>
    </Shell>
  );
}
function useSafetyPerson(id: string) {
  const auth = useAuth();
  const base = personFor(id);
  const inDirectory = base.name !== "Caller" && base.name !== "Person unavailable";
  const [found, setFound] = useState<{ name?: string; photo?: string }>({});
  useEffect(() => {
    if (inDirectory || !auth.demoPhone || !id.startsWith("phone_")) return;
    const digits = id.slice("phone_".length);
    let active = true;
    void Promise.all([
      fetchPhoneConversations(auth.demoPhone).catch(() => []),
      fetchHostMaleMembers().catch(() => []),
    ]).then(([rows, members]) => {
      if (!active) return;
      const row = rows.find((item) => item.other_phone.replace(/\D/g, "") === digits);
      const member = members.find((item) => item.phone.replace(/\D/g, "") === digits);
      setFound({
        name:
          member?.displayName?.trim() ||
          row?.other_display_name?.trim() ||
          (row?.other_username ? `@${row.other_username}` : undefined),
        photo: member?.photoUrl || row?.other_avatar_url || undefined,
      });
    });
    return () => { active = false; };
  }, [auth.demoPhone, id, inDirectory]);
  return { ...base, name: found.name || (inDirectory ? base.name : "this member"), photo: found.photo || base.photo };
}
export function Safety({ id, mode }: { id: string; mode: string }) {
  const d = useDemo();
  const auth = useAuth();
  const p = useSafetyPerson(id);
  const [reason, setReason] = useState("");
  const [description, setDescription] = useState("");
  const [success, setSuccess] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [blockError, setBlockError] = useState("");
  const [blockSubmitting, setBlockSubmitting] = useState(false);
  const [stars, setStars] = useState(0);
  const blocked = d.blocked.includes(id);
  if (mode === "block")
    return (
      <Shell title={blocked ? "Unblock person" : "Block person"}>
        <Empty
          icon="shield"
          title={`${blocked ? "Unblock" : "Block"} ${p.name}?`}
          message={
            blocked
              ? "They will be eligible for discovery, chat, and calls again."
              : "They will be removed from discovery, and you will no longer be able to chat or call each other."
          }
        />
        <Button
          title={blocked ? "Unblock" : "Block person"}
          variant={blocked ? "primary" : "danger"}
          disabled={blockSubmitting}
          onPress={() => {
            const digits = id.startsWith("phone_")
              ? id.slice("phone_".length)
              : "";
            const targetPhone = digits ? `+${digits}` : "";
            setBlockSubmitting(true);
            setBlockError("");
            void (async () => {
              if (targetPhone && auth.demoPhone) {
                await setPhoneBlock(
                  await auth.getIdentityToken(),
                  targetPhone,
                  !blocked,
                );
              }
              d.setBlocked((values) =>
                blocked ? values.filter((value) => value !== id) : [...values, id],
              );
              if (router.canGoBack()) router.back();
              else router.replace(`/chat/${id}` as never);
            })()
              .catch((error) => {
                console.error("Unable to update phone block:", error);
                setBlockError(error instanceof Error ? error.message : "Unable to update your block list.");
              })
              .finally(() => setBlockSubmitting(false));
          }}
        />
        {blockError ? <Notice error>{blockError}</Notice> : null}
        <Button
          title="Cancel"
          variant="secondary"
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/explore" as never))}
        />
      </Shell>
    );
  if (mode === "rate")
    return (
      <Shell title="Call feedback">
        <View style={{ alignItems: "center", gap: 12, paddingVertical: 12 }}>
          <Avatar person={p} size={116} />
          <T size={24} bold style={{ textAlign: "center" }}>
            How was your call?
          </T>
          <T color={c.secondary} style={{ textAlign: "center" }}>
            Your feedback helps make every call better.
          </T>
        </View>
        <Row style={{ justifyContent: "center", gap: 12 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <Pressable
              key={n}
              accessibilityRole="button"
              accessibilityLabel={`${n} star${n === 1 ? "" : "s"}`}
              accessibilityState={{ selected: stars === n }}
              onPress={() => setStars(n)}
              style={{
                width: 48,
                height: 48,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 16,
                backgroundColor: n <= stars ? c.high : c.low,
                borderWidth: 1,
                borderColor: n <= stars ? c.mint : c.line,
              }}
            >
              <Icon
                name="star"
                size={25}
                color={n <= stars ? c.warning : c.muted}
              />
            </Pressable>
          ))}
        </Row>
        <Field
          label="Anything you’d like to share? (optional)"
          value={description}
          onChange={setDescription}
          multiline
        />
        {success && <Notice tone="success" title="Thanks for your feedback">Your {stars}-star rating has been added.</Notice>}
        <Button
          title="Submit rating"
          disabled={!stars || success}
          onPress={() => {
            d.setRatings((v) => [
              ...v,
              {
                person: p.id,
                stars,
                review: description.trim(),
                date: new Date().toISOString(),
              },
            ]);
            setSuccess(true);
          }}
        />
      </Shell>
    );
  return (
    <Shell title="Report a concern">
      {success ? (
        <>
          <Empty
            icon="check-circle"
            title="Your concern has been noted"
            message="Your report has been sent to our safety team for review."
          />
          <Button
            title="Block this person too"
            variant="secondary"
            onPress={() => go(`/block/${id}`)}
          />
          <Button title="Done" onPress={() => (router.canGoBack() ? router.back() : router.replace("/explore" as never))} />
        </>
      ) : (
        <>
          <T size={26} bold>
            Help keep conversations kind.
          </T>
          <T color={c.secondary}>What happened with {p.name}?</T>
          <T size={12} color={c.secondary}>
            Your report and the details you provide are reviewed by authorized
            safety moderators. Include only relevant message text or call
            details. Audio and video calls are not recorded or stored.
          </T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {[
              "Spam",
              "Harassment",
              "Fake profile",
              "Abusive behavior",
              "Scam",
              "Inappropriate content",
              "Other",
            ].map((x) => (
              <Chip
                key={x}
                title={x}
                selected={reason === x}
                onPress={() => setReason(x)}
              />
            ))}
          </View>
          <Field
            label={
              reason === "Other"
                ? "Tell us more (required)"
                : "Additional details (optional)"
            }
            value={description}
            onChange={setDescription}
            multiline
            maxLength={2000}
          />
          {submitError ? <Notice error>{submitError}</Notice> : null}
          <Button
            title={submitting ? "Submitting…" : "Submit report"}
            disabled={submitting || !reason || (reason === "Other" && !description.trim())}
            onPress={() => {
              setSubmitting(true);
              setSubmitError("");
              void d.submitSafetyReport(p.id, p.name, reason, description.trim())
                .then(() => setSuccess(true))
                .catch((error) => {
                  console.error("Unable to submit safety report:", error);
                  const detail = error instanceof Error ? error.message : "";
                  setSubmitError(
                    /failed to fetch|network/i.test(detail) || !detail
                      ? "Your report could not be sent. Check your connection and try again."
                      : detail,
                  );
                })
                .finally(() => setSubmitting(false));
            }}
          />
        </>
      )}
    </Shell>
  );
}
export function Notifications() {
  const auth = useAuth();
  const d = useDemo();
  const [messages, setMessages] = useState<PhoneMessageNotification[]>([]);
  const [calls, setCalls] = useState<PhoneCallNotification[]>([]);
  const [payouts, setPayouts] = useState<HostPayoutNotification[]>([]);
  const [dismissedAnnouncementIds, setDismissedAnnouncementIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [clearMessage, setClearMessage] = useState("");
  const clearGeneration = useRef(0);
  const clearingRef = useRef(false);
  useEffect(() => {
    if (!auth.demoPhone) return;
    let active = true;
    const load = () => {
      if (clearingRef.current) return Promise.resolve();
      const generation = clearGeneration.current;
      return Promise.all([
      fetchPhoneMessageNotifications(auth.demoPhone!),
      fetchPhoneCallNotifications(auth.demoPhone!),
      fetchHostPayoutNotifications(auth.demoPhone!),
      fetchDismissedPhoneAnnouncementIds(auth.demoPhone!),
    ])
      .then(([messageRows, callRows, payoutRows, dismissedIds]) => {
        if (!active || generation !== clearGeneration.current) return;
        setMessages(messageRows);
        setCalls(callRows);
        setPayouts(payoutRows);
        setDismissedAnnouncementIds(dismissedIds);
      })
      .catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : "Unable to load notifications.");
      })
      .finally(() => { if (active) setLoading(false); });
    };
    void load();
    const unsubscribe = subscribeToAllPhoneMessages(auth.demoPhone, () => { void load(); });
    const refreshTimer = setInterval(() => { void load(); }, 10000);
    return () => { active = false; clearInterval(refreshTimer); unsubscribe(); };
  }, [auth.demoPhone]);
  const groupedMessages = Array.from(
    messages.reduce((groups, message) => {
      const existing = groups.get(message.sender_phone);
      if (!existing) {
        groups.set(message.sender_phone, { latest: message, unreadCount: message.read_at ? 0 : 1 });
      } else {
        if (!message.read_at) existing.unreadCount += 1;
        if (new Date(message.created_at).getTime() > new Date(existing.latest.created_at).getTime())
          existing.latest = message;
      }
      return groups;
    }, new Map<string, { latest: PhoneMessageNotification; unreadCount: number }>()).entries(),
  )
    .map(([senderPhone, value]) => ({ senderPhone, ...value }))
    // Notification inbox contains actionable alerts only. Once a chat is
    // opened, its messages are marked read in Supabase and disappear here.
    .filter((item) => item.unreadCount > 0)
    .sort((a, b) => new Date(b.latest.created_at).getTime() - new Date(a.latest.created_at).getTime());
  const announcements =
    d.prefs.Announcements === false
      ? []
      : d.announcements.filter((announcement) =>
        announcement.is_active && !dismissedAnnouncementIds.includes(announcement.id),
      );
  const hasNotifications = groupedMessages.length > 0 || calls.length > 0 || payouts.length > 0 || announcements.length > 0;
  const clearNotifications = () => {
    if (!auth.demoPhone || clearing) return;
    clearingRef.current = true;
    clearGeneration.current += 1;
    setClearing(true);
    setError("");
    setClearMessage("");
    void clearAllPhoneNotifications(auth.demoPhone)
      .then(async (dismissedIds) => {
        setMessages([]);
        setCalls([]);
        setPayouts([]);
        setDismissedAnnouncementIds(dismissedIds);
        await d.refreshUnreadNotificationCount();
        setClearMessage("All notifications have been cleared.");
      })
      .catch((cause: unknown) => {
        console.error("Unable to clear notifications:", cause);
        setError(cause instanceof Error ? cause.message : "Unable to clear notifications. Please try again.");
      })
      .finally(() => { clearingRef.current = false; setClearing(false); });
  };
  const formatTime = (value: string) => new Date(value).toLocaleDateString([], {
    month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const groupForDate = (value: string) => {
    const date = new Date(value);
    const today = new Date();
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const startOfYesterday = startOfToday - 86_400_000;
    const timestamp = date.getTime();
    if (timestamp >= startOfToday) return "Today";
    if (timestamp >= startOfYesterday) return "Yesterday";
    return "Earlier";
  };
  return (
    <Shell title="Notifications">
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <T variant="callout" color={c.secondary} style={{ flex: 1, minWidth: 200 }}>
          Messages, calls, payouts and announcements in one place.
        </T>
        <Row style={{ gap: 6 }}>
          <Button title="Preferences" icon="sliders" variant="ghost" size="sm" onPress={() => go("/settings/notifications")} />
          <Button
            title="Clear all"
            icon="check-square"
            variant="ghost"
            size="sm"
            loading={clearing}
            disabled={loading || !hasNotifications}
            onPress={() => {
              if (Platform.OS === "web") {
                if (window.confirm("Clear all notifications? Your chats will not be deleted.")) clearNotifications();
                return;
              }
              Alert.alert(
                "Clear all notifications?",
                "This clears your current inbox notifications. It won’t delete chats or affect other users.",
                [
                  { text: "Cancel", style: "cancel" },
                  { text: "Clear all", style: "destructive", onPress: clearNotifications },
                ],
              );
            }}
          />
        </Row>
      </Row>
      {error ? <Notice error>{error}</Notice> : null}
      {clearMessage ? <Notice tone="success" title="Notifications cleared">{clearMessage}</Notice> : null}
      {announcements.length ? (
        <SettingsGroup title="Announcements">
          {announcements.map((announcement) => (
            <Setting
              key={`announcement-${announcement.id}`}
              title={announcement.title}
              detail={`${announcement.message} · ${formatTime(announcement.created_at)}`}
              icon="volume-2"
            />
          ))}
        </SettingsGroup>
      ) : null}
      {loading ? <LoadingCards count={4} /> : ["Today", "Yesterday", "Earlier"].map((period) => {
        const messageItems = groupedMessages.filter((item) => groupForDate(item.latest.created_at) === period);
        const callItems = calls.filter((call) => groupForDate(call.created_at) === period);
        const payoutItems = payouts.filter((payout) => groupForDate(payout.created_at) === period);
        if (!messageItems.length && !callItems.length && !payoutItems.length) return null;
        return <SettingsGroup key={period} title={period}>
          {payoutItems.map((payout) => (
            <Setting
              key={`payout-${payout.id}`}
              unread={!payout.read_at}
              title={`${{
                pending: "Withdrawal request received",
                in_review: "Withdrawal under review",
                processing: "Withdrawal processing",
                completed: "Withdrawal paid",
                rejected: "Withdrawal rejected",
                failed: "Withdrawal failed",
              }[payout.status]}`}
              detail={`${{
                pending: "Your withdrawal request has been received",
                in_review: "Your withdrawal request is under review",
                processing: "Your withdrawal is being processed",
                completed: "Your withdrawal has been paid",
                rejected: "Your withdrawal request was rejected",
                failed: "Your withdrawal could not be completed",
              }[payout.status]} · ₹${(payout.amount_paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${payout.review_note ? ` · ${payout.review_note}` : ""} · ${formatTime(payout.created_at)}`}
              icon="credit-card"
              onPress={() => {
                if (!auth.demoPhone) return;
                void (async () => {
                  try {
                    if (!payout.read_at) {
                      await markHostPayoutNotificationRead(payout.id, auth.demoPhone!);
                      await d.refreshUnreadNotificationCount();
                      setPayouts((current) => current.map((item) =>
                        item.id === payout.id ? { ...item, read_at: new Date().toISOString() } : item,
                      ));
                    }
                    go("/host/withdraw");
                  } catch (cause: unknown) {
                    console.error("Unable to mark payout notification as read:", cause);
                    setError("Unable to open this payout notification. Please try again.");
                  }
                })();
              }}
            />
          ))}
          {messageItems.map((item) => {
            const contact = people.find((person) => person.id === `phone_${item.senderPhone.replace("+", "")}`);
            const name = contact?.name || "New message";
            return <Setting
              key={`message-${item.senderPhone}`}
              unread={item.unreadCount > 0}
              title={`${name}${item.unreadCount > 1 ? ` · ${item.unreadCount} messages` : ""}`}
              detail={`${item.latest.text} · ${formatTime(item.latest.created_at)}`}
              icon="message-circle"
              onPress={() => go(`/chat/phone_${item.senderPhone.replace("+", "")}`)}
            />;
          })}
          {callItems.map((call) => {
            const contact = people.find((person) => person.id === `phone_${call.other_phone.replace("+", "")}`);
            const name = contact?.name || "Caller";
            const label = call.status === "missed" ? `Missed ${call.call_type} call` : `${call.call_type === "video" ? "Video" : "Audio"} call declined`;
            return <Setting
              key={`call-${call.id}`}
              title={label}
              unread
              danger={call.status === "missed"}
              detail={`${name} · ${formatTime(call.created_at)}`}
              icon="phone-missed"
              onPress={() => {
                if (auth.demoPhone) {
                  void markPhoneCallNotificationRead(call.id, auth.demoPhone)
                    .then(() => d.refreshUnreadNotificationCount())
                    .catch((error) => console.warn("Unable to mark call notification as read:", error));
                }
                go(`/calls/detail/${call.id}`);
              }}
            />;
          })}
        </SettingsGroup>;
      })}
      {!loading && !groupedMessages.length && !calls.length && !payouts.length && !announcements.length && (
        <Empty
          title="You’re all caught up"
          message="Messages, missed calls, and announcements will appear here."
          icon="bell"
        />
      )}
    </Shell>
  );
}
export function ServiceState({ state }: { state: string }) {
  const [retried, setRetried] = useState(false);
  const names: Record<string, [string, string]> = {
    offline: ["You’re offline", "Check your connection and try again."],
    maintenance: [
      "A little tune-up",
      "Aasai Talk is temporarily unavailable. Please check back shortly.",
    ],
    update: [
      "A fresh version is waiting",
      "A newer version of Aasai Talk is available. Update the app to continue.",
    ],
    expired: ["Let’s get you signed in", "Your session has expired."],
    suspended: [
      "Account unavailable",
      "Contact support for information about your account.",
    ],
    unavailable: [
      "This content is unavailable",
      "It may have been removed or your access may have changed.",
    ],
    admin: [
      "Access unavailable",
      "This area is available only to authorised administrators.",
    ],
    loading: [
      "Getting things ready",
      "Loading your experience…",
    ],
    error: [
      "Something went wrong",
      "Your previous work is preserved. Please try again.",
    ],
  };
  const [title, message] = names[state] || names.error;
  return (
    <Shell title="Service status">
      <Empty
        icon={state === "offline" ? "wifi-off" : "alert-circle"}
        title={title}
        message={message}
      />
      {state === "loading" &&
        [1, 2, 3].map((x) => (
          <View
            key={x}
            style={{ height: 88, backgroundColor: c.high, borderRadius: 22 }}
          />
        ))}
      {retried && (
        <Notice>
          We could not reconnect. Please try again.
        </Notice>
      )}
      <Button
        title={
          state === "expired"
            ? "Sign in"
            : state === "suspended"
              ? "Contact support"
              : "Try again"
        }
        onPress={() =>
          state === "expired"
            ? go("/auth/login")
            : state === "suspended"
              ? go("/settings/help")
              : setRetried(true)
        }
      />
      <Button
        title="Back to Explore"
        variant="secondary"
        onPress={() => go("/explore")}
      />
    </Shell>
  );
}
