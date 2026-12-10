import * as Application from "expo-application";
import { useEffect, useState } from "react";
import { Linking, Platform } from "react-native";
import { onAppResume } from "./call-sessions";
import { supabase, withSupabaseRequestTimeout } from "./supabase";

export type AppRelease = {
  latest_build: number;
  latest_label: string;
  minimum_build: number;
  download_url: string;
  release_notes: string;
};

/** The installed Android build number (EAS versionCode), or null elsewhere. */
export function installedBuild(): number | null {
  if (Platform.OS !== "android") return null;
  const value = Number(Application.nativeBuildVersion);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export async function fetchAppRelease(): Promise<AppRelease | null> {
  const { data, error } = await withSupabaseRequestTimeout((signal) =>
    supabase
      .from("app_release_config")
      .select("latest_build,latest_label,minimum_build,download_url,release_notes")
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) throw error;
  return (data as AppRelease | null) ?? null;
}

export function openAppDownload(url: string) {
  if (!/^https:\/\//.test(url)) return;
  void Linking.openURL(url).catch((error: unknown) =>
    console.warn("Unable to open the app download link:", error),
  );
}

export type AppUpdateState = {
  release: AppRelease | null;
  /** True when a newer build than the installed one is published. */
  updateAvailable: boolean;
  /** True when the installed build is older than the minimum allowed. */
  updateRequired: boolean;
};

const SIX_HOURS = 6 * 60 * 60 * 1000;

/**
 * Checks for a newer Android build at start, when the app returns to the
 * foreground, and every 6 hours. Does nothing on web or iOS.
 */
export function useAppUpdate(): AppUpdateState {
  const [release, setRelease] = useState<AppRelease | null>(null);
  useEffect(() => {
    if (installedBuild() === null) return;
    let active = true;
    let lastCheck = 0;
    const check = (force = false) => {
      if (!force && Date.now() - lastCheck < 60_000) return;
      lastCheck = Date.now();
      void fetchAppRelease()
        .then((value) => {
          if (active) setRelease(value);
        })
        .catch(() => undefined);
    };
    check(true);
    const timer = setInterval(() => check(true), SIX_HOURS);
    const stopResume = onAppResume(() => check());
    return () => {
      active = false;
      clearInterval(timer);
      stopResume();
    };
  }, []);
  const build = installedBuild();
  return {
    release,
    updateAvailable: !!release && build !== null && release.latest_build > build,
    updateRequired: !!release && build !== null && release.minimum_build > build,
  };
}
