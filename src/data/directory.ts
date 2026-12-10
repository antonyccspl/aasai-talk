import { supabasePublishableKey, supabaseUrl } from './supabase-config';
import { withSupabaseRequestTimeout } from './supabase';

export type DirectoryPerson = {
  id: string;
  name: string;
  age: number;
  gender: string;
  city: string;
  languages: string[];
  interests: string[];
  bio: string;
  status: 'Available' | 'Busy' | 'Offline';
  photo?: string;
  color: string;
  lastSeenAt?: string | null;
  /** Average stars (shown only with 5+ ratings in the last 180 days). */
  ratingAvg?: number | null;
  ratingCount?: number;
  /** Usual online hours, minutes after midnight India time. */
  usualOnlineStart?: number | null;
  usualOnlineEnd?: number | null;
};

export type DirectoryStatus = DirectoryPerson['status'];

export function normalizePresenceStatus(
  value: unknown,
  fallback: DirectoryStatus = 'Offline',
): DirectoryStatus {
  return value === 'Available' || value === 'Busy' || value === 'Offline'
    ? value
    : fallback;
}

export function derivePresenceStatus({
  baseStatus,
  activeCallPersonId,
  currentPersonId,
  available = true,
}: {
  baseStatus?: string | null;
  activeCallPersonId?: string | null;
  currentPersonId?: string | null;
  available?: boolean;
}): DirectoryStatus {
  const normalized = normalizePresenceStatus(baseStatus);

  if (activeCallPersonId && currentPersonId && activeCallPersonId === currentPersonId) {
    return 'Busy';
  }

  if (!available) {
    return 'Offline';
  }

  return normalized;
}

type DirectoryRow = {
  id: string; display_name: string; age: number; gender: string; city: string;
  languages: string[]; interests: string[]; bio: string; availability: DirectoryPerson['status'];
  avatar_url: string | null; accent_color: string; last_seen_at: string | null;
  rating_avg?: number | string | null; rating_count?: number | null;
  usual_online_start?: number | null; usual_online_end?: number | null;
};

const minutesOrNull = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1440 ? value : null;

/** "8 pm", "8:30 pm" for minutes after midnight. */
export function formatClockMinutes(minutes: number) {
  const hour24 = Math.floor(minutes / 60) % 24;
  const minute = minutes % 60;
  const suffix = hour24 < 12 ? "am" : "pm";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return minute ? `${hour12}:${String(minute).padStart(2, "0")} ${suffix}` : `${hour12} ${suffix}`;
}

/** "Usually online 8 pm – 11 pm" or "" when not set. */
export function formatUsualHours(start?: number | null, end?: number | null) {
  if (start == null || end == null || start === end) return "";
  return `Usually online ${formatClockMinutes(start)} – ${formatClockMinutes(end)}`;
}

export function formatLastSeen(value?: string | null) {
  if (!value) return "";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return "";
  const elapsedMinutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (elapsedMinutes < 1) return "just now";
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) return `${elapsedHours}h ago`;
  const elapsedDays = Math.floor(elapsedHours / 24);
  if (elapsedDays < 7) return `${elapsedDays}d ago`;
  return new Date(timestamp).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

export function fetchDirectoryProfiles(signal?: AbortSignal): Promise<DirectoryPerson[]> {
  return withSupabaseRequestTimeout(
    (requestSignal) => fetchDirectoryProfilesWithSignal(requestSignal),
    15000,
    signal,
  );
}

async function fetchDirectoryProfilesWithSignal(
  signal: AbortSignal,
): Promise<DirectoryPerson[]> {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/get_public_directory_profiles`, {
    method: "POST",
    headers: { apikey: supabasePublishableKey, "Content-Type": "application/json" },
    body: "{}",
    signal,
  });
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null);
    const serverMessage =
      payload &&
      typeof payload === 'object' &&
      'message' in payload &&
      typeof payload.message === 'string'
        ? payload.message
        : '';
    throw new Error(
      serverMessage
        ? `Supabase directory request failed (${response.status}): ${serverMessage}`
        : `Supabase directory request failed with HTTP ${response.status}.`,
    );
  }
  const rows: unknown = await response.json();
  if (!Array.isArray(rows) || !rows.every((row): row is DirectoryRow =>
    row && typeof row.id === 'string' && typeof row.display_name === 'string' &&
    Number.isSafeInteger(row.age) && typeof row.gender === 'string' && typeof row.city === 'string' &&
    Array.isArray(row.languages) && Array.isArray(row.interests) && typeof row.bio === 'string' &&
    ['Available', 'Busy', 'Offline'].includes(row.availability) && typeof row.accent_color === 'string' &&
    (row.avatar_url === null || typeof row.avatar_url === 'string') &&
    (row.last_seen_at === null || typeof row.last_seen_at === 'string')
  )) throw new Error('Invalid people directory.');
  return rows.map(row => ({ id: row.id, name: row.display_name, age: row.age, gender: row.gender, city: row.city,
    languages: row.languages, interests: row.interests, bio: row.bio, status: normalizePresenceStatus(row.availability),
    photo: row.avatar_url ?? undefined, color: row.accent_color, lastSeenAt: row.last_seen_at,
    ratingAvg: row.rating_avg == null || !Number.isFinite(Number(row.rating_avg)) ? null : Number(row.rating_avg),
    ratingCount: typeof row.rating_count === "number" ? row.rating_count : 0,
    usualOnlineStart: minutesOrNull(row.usual_online_start),
    usualOnlineEnd: minutesOrNull(row.usual_online_end) }));
}
