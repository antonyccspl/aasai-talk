import Constants from "expo-constants";
import { NativeModules, Platform } from "react-native";
import { supabase } from "./supabase";
import { supabasePublishableKey, supabaseUrl } from "./supabase-config";

type CrashRecorderModule = { takeLastCrash?: () => Promise<string | null> };

/**
 * Sends the crash Android recorded the last time the app closed unexpectedly.
 * The report is removed from the phone once it is read, so each crash is sent
 * at most once. Failures are ignored: reporting must never affect the app.
 */
export async function uploadLastCrashReport(idToken: string) {
  if (Platform.OS !== "android") return;
  const native = NativeModules.CallSounds as CrashRecorderModule | undefined;
  if (!native?.takeLastCrash) return;
  const report = await native.takeLastCrash().catch(() => null);
  if (!report) return;
  await fetch(`${supabaseUrl}/functions/v1/app-diagnostics`, {
    method: "POST",
    headers: {
      apikey: supabasePublishableKey,
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action: "crash_report",
      platform: Platform.OS,
      app_version: Constants.expoConfig?.version ?? "",
      build: String(Constants.expoConfig?.android?.versionCode ?? ""),
      report: report.slice(0, 60000),
    }),
  }).catch(() => undefined);
}

/**
 * Reports an error that a screen hit. The app shows "Try again" instead of
 * closing; this sends the details to the admin portal's App health panel.
 * Never throws: reporting must not cause another error.
 */
export async function reportScreenError(error: unknown, screen: string) {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    const detail = error instanceof Error
      ? `${error.name}: ${error.message}
${error.stack ?? ""}`
      : String(error);
    await fetch(`${supabaseUrl}/functions/v1/app-diagnostics`, {
      method: "POST",
      headers: {
        apikey: supabasePublishableKey,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        action: "screen_error",
        platform: Platform.OS,
        app_version: Constants.expoConfig?.version ?? "",
        build: String(Constants.expoConfig?.android?.versionCode ?? ""),
        report: `screen=${screen}
${detail}`.slice(0, 20000),
      }),
    });
  } catch {
    // Ignore: reporting is best effort.
  }
}
