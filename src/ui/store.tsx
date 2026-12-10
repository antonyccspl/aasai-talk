import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from "react";
import { useAuth } from "../data/auth";
import { appIsVisible, fetchPhoneUnreadNotificationCount, onAppResume } from "../data/call-sessions";
import { CallSlab, fetchCallSlabs } from "../data/call-slabs";
import { fetchPhoneUnreadMessageCount, subscribeToAllPhoneMessages } from "../data/chat";
import {
    derivePresenceStatus,
    DirectoryPerson,
} from "../data/directory";
import { fetchPhoneHostApplicationStatus } from "../data/host-applications";
import { fetchPhoneBlocks, submitPhoneSafetyReport } from "../data/phone-safety";
import { fetchDemoProfile, fetchOwnProfile, type UserProfile } from "../data/profile";
import {
    usePlatformContext,
    useWorkspaceField,
    useWorkspacePeople,
} from "../data/sample-workspace";
import {
    fetchUserPreferences,
    saveUserPreferences,
} from "../data/user-preferences";
import { fetchPhoneWalletBalance } from "../data/wallet";

export const defaultFacets = {
  availability: "All",
  language: "All",
  gender: "All",
  interest: "All",
  minAge: "",
  maxAge: "",
  maxPrice: "",
};
const defaultPreferences: Record<string, boolean> = {
  "Show online status": true,
  "Show last seen": true,
  "Allow messages": true,
  "Allow calls": true,
  "Message alerts": true,
  "Call alerts": true,
  "Payment updates": true,
  Announcements: true,
};
const EMPTY_PROFILE = {
  name: "",
  username: "",
  bio: "",
  languages: ["Hindi", "English"],
  interests: ["Music", "Travel", "Late night talks"],
  dob: "2000-06-15",
  gender: "",
  city: "Delhi",
};
export const COINS_PER_DIAMOND = 10;
export const coins = (amount: number) =>
  `${new Intl.NumberFormat("en-IN").format(Math.abs(amount))} coins`;
export const diamonds = (amount: number) =>
  `${amount} ${amount === 1 ? "heart" : "hearts"}`;
export const rupeesForCoins = (amount: number) => amount * 2;
export type Person = DirectoryPerson;
export let people: Person[] = [];

export type Message = {
  id: string;
  user: string;
  text: string;
  mine: boolean;
  time: string;
  failed?: boolean;
  image?: boolean;
};

export type Call = {
  speaker?: boolean;
  id: string;
  person: string;
  type: "audio" | "video";
  status: string;
  seconds: number;
  incoming?: boolean;
  chargedCoins?: number;
  /** Caller-only prepaid talk-time budget, calculated when the call starts. */
  availableSeconds?: number;
  /** Caller-only price per minute, so a top-up during the call adds time. */
  coinsPerMinute?: number;
  videoUpgradeRequestedBy?: string;
};

export type Transaction = {
  id: string;
  title: string;
  amount: number;
  date: string;
  kind: string;
  status: string;
};

function useDemoState() {
  const { user, demoPhone, getIdentityToken } = useAuth();
  const platform = usePlatformContext();
  const [ratings, setRatings] = useWorkspaceField<
    { person: string; stars: number; review: string; date: string }[]
  >("ratings", []);
  const [deletionRequest, setDeletionRequest] = useWorkspaceField<{
    reason: string;
    details: string;
    requestedAt: string;
  } | null>("deletionRequest", null);

  people = useWorkspacePeople() as Person[];

  const [notifications, setNotifications] = useWorkspaceField<
    {
      id: string;
      title: string;
      body: string;
      path: string;
      icon: "message-circle" | "video" | "credit-card" | "radio" | "shield";
    }[]
  >(
    "notifications",
    platform.notifications.length > 0 ? platform.notifications : [],
  );

  const [adminEdits, setAdminEdits] = useWorkspaceField<Record<string, string>>(
    "adminEdits",
    {},
  );
  const [audit, setAudit] = useWorkspaceField<string[]>("audit", [
    "Platform initialized with live Supabase configuration · " +
      new Date().toLocaleTimeString(),
  ]);
  const [chart] = useWorkspaceField<number[]>(
    "chart",
    platform.platformMetrics.total_users?.chart_data || [
      65, 100, 85, 135, 115, 155, 143,
    ],
  );
  const [callSlabs, setCallSlabs] = useState<CallSlab[]>([]);
  const [slabsLoading, setSlabsLoading] = useState(true);
  const [slabsError, setSlabsError] = useState(false);
  const [slabRevision, setSlabRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = setTimeout(() => controller.abort(), 15000);
    setSlabsLoading(true);
    setSlabsError(false);
    fetchCallSlabs(controller.signal)
      .then((rows) => {
        if (active) setCallSlabs(rows);
      })
      .catch(() => {
        if (active) {
          setCallSlabs([]);
          setSlabsError(true);
        }
      })
      .finally(() => {
        clearTimeout(timeout);
        if (active) setSlabsLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [slabRevision]);

  // A selected local image is a transient draft, never workspace data. Keeping
  // it in the persistent workspace caused an unapproved image to return after
  // navigation or reopening the edit profile screen.
  const [photo, setPhoto] = useState("");
  const [hostDraft, setHostDraft] = useWorkspaceField("hostDraft", {
    name: "",
    bio: "",
    languages: [] as string[],
    interests: [] as string[],
    audio: true,
    video: true,
    audioRate: "2",
    videoRate: "5",
    aadhaarDocument: "",
    panDocument: "",
    aadhaarPath: "",
    panPath: "",
  });
  // Identity-bound data must never be restored from the demo workspace. A
  // workspace is intentionally persistent for UI preferences, but profile and
  // host status belong exclusively to the currently signed-in phone account.
  const [hostStatus, setHostStatus] = useState<
    "none" | "pending" | "approved" | "rejected" | "inactive" | "archived"
  >("none");
  const [favorites, setFavorites] = useWorkspaceField<string[]>("favorites", [
    "priya",
    "kavya",
  ]);
  const [blocked, setBlocked] = useWorkspaceField<string[]>("blocked", []);
  useEffect(() => {
    if (!demoPhone) return;
    let active = true;
    void getIdentityToken()
      .then(fetchPhoneBlocks)
      .then((phones) => {
        if (active)
          setBlocked(phones.map((phone) => `phone_${phone.replace(/\D/g, "")}`));
      })
      .catch((error) => {
        if (active) console.warn("Unable to load phone block list:", error);
      });
    return () => {
      active = false;
    };
  }, [demoPhone, getIdentityToken, setBlocked]);
  const [available, setAvailable] = useWorkspaceField("available", true);
  const [profile, setProfile] = useState<UserProfile>(EMPTY_PROFILE);
  const identityKey = demoPhone || user?.id || null;
  const [identityLoading, setIdentityLoading] = useState(Boolean(identityKey));
  const [identityLoadError, setIdentityLoadError] = useState(false);
  // Set when the server says this account is suspended or deleted.
  const [accountLocked, setAccountLocked] = useState(false);
  const loadedIdentityRef = useRef<string | null>(null);

  const refreshUserData = useCallback(async () => {
    if (!user && !demoPhone) return;
    setIdentityLoadError(false);
    const phoneIdentity = demoPhone || user?.phone || null;
    // Demo phone login has priority over any stale Supabase session. Without
    // this order, a prior session can load one person's profile while the
    // wallet, calls, and host status use the newly entered phone number.
    const profileRequest = demoPhone
      ? fetchDemoProfile(demoPhone)
      : user
        ? fetchOwnProfile()
        : Promise.resolve(null);
    const preferencesRequest = user && !demoPhone
      ? fetchUserPreferences()
      : Promise.resolve(null);
    const hostStatusRequest = phoneIdentity
      ? fetchPhoneHostApplicationStatus(phoneIdentity)
      : Promise.resolve(null);
    const [profileResult, preferencesResult, hostStatusResult] =
      await Promise.allSettled([
        profileRequest,
        preferencesRequest,
        hostStatusRequest,
      ]);
    setIdentityLoadError(
      profileResult.status === "rejected" ||
        hostStatusResult.status === "rejected",
    );
    setAccountLocked(
      [profileResult, hostStatusResult].some(
        (result) =>
          result.status === "rejected" &&
          /account is not active|account is unavailable/i.test(
            String((result.reason as { message?: string } | undefined)?.message ?? result.reason),
          ),
      ),
    );
    if (profileResult.status === "fulfilled") {
      setProfile(profileResult.value ?? EMPTY_PROFILE);
      // Only the server's approved URL is allowed to hydrate the avatar. This
      // also clears a failed/rejected local selection from the current UI.
      setPhoto(profileResult.value?.photo ?? "");
    }
    if (preferencesResult.status === "fulfilled" && preferencesResult.value) {
      setFavorites(preferencesResult.value.favorites);
      setBlocked(preferencesResult.value.blocked);
      setAvailable(preferencesResult.value.availability === "Available");
    }
    if (hostStatusResult.status === "fulfilled" && hostStatusResult.value)
      setHostStatus(
        hostStatusResult.value === "draft" ? "none" : hostStatusResult.value,
      );
    for (const result of [profileResult, preferencesResult, hostStatusResult]) {
      if (result.status === "rejected")
        console.error(
          "Failed to refresh part of authenticated user data:",
          result.reason,
        );
    }
  }, [
    demoPhone,
    user,
    setAvailable,
    setBlocked,
    setFavorites,
    setHostStatus,
    setProfile,
    setPhoto,
  ]);

  // Admins can approve, pause or remove a Host at any time. Re-check the
  // status every minute while the app is open, and when it comes back to the
  // foreground, so the Host sees the change without signing out.
  const hostPhone = demoPhone || user?.phone || null;
  const tracksHostStatus = hostStatus !== "none" || profile.gender === "Female";
  useEffect(() => {
    if (!hostPhone || !tracksHostStatus) return;
    let active = true;
    const check = () => {
      if (!appIsVisible()) return;
      void fetchPhoneHostApplicationStatus(hostPhone)
        .then((status) => {
          if (active && status) setHostStatus(status === "draft" ? "none" : status);
        })
        .catch(() => undefined);
    };
    const timer = setInterval(check, 60_000);
    const stopResume = onAppResume(check);
    return () => {
      active = false;
      clearInterval(timer);
      stopResume();
    };
  }, [hostPhone, tracksHostStatus]);

  const retryIdentityLoad = useCallback(async () => {
    if (!identityKey) return;
    setIdentityLoadError(false);
    setIdentityLoading(true);
    try {
      await refreshUserData();
    } catch (error) {
      console.error("Failed to reload authenticated user data:", error);
      setIdentityLoadError(true);
    } finally {
      setIdentityLoading(false);
    }
  }, [identityKey, refreshUserData]);

  useEffect(() => {
    if (!identityKey) {
      loadedIdentityRef.current = null;
      return;
    }
    // Workspace hydration changes setter identities. Guard the load by the
    // actual account key so those renders can never trigger another profile
    // refresh / state-update cycle.
    if (loadedIdentityRef.current === identityKey) return;
    loadedIdentityRef.current = identityKey;
    setIdentityLoading(true);
    let active = true;
    let finished = false;
    // Never leave the person on "Loading your account…": if loading takes
    // too long (very slow network, phone just woke up), show "Try again".
    const watchdog = setTimeout(() => {
      if (!active || finished) return;
      console.warn("Loading the account took too long.");
      setIdentityLoadError(true);
      setIdentityLoading(false);
    }, 25000);
    void refreshUserData()
      .catch((error) => {
        if (active)
        console.error("Failed to load authenticated user data:", error);
      })
      .finally(() => {
        finished = true;
        clearTimeout(watchdog);
        if (active) setIdentityLoading(false);
      });
    return () => {
      active = false;
      clearTimeout(watchdog);
      // An interrupted load must run again next time instead of being
      // treated as done (that left the app stuck on the loading screen).
      if (!finished && loadedIdentityRef.current === identityKey)
        loadedIdentityRef.current = null;
    };
    // Do not depend on refreshUserData here. That callback correctly depends on
    // workspace setters, whose identities can change when the workspace
    // hydrates; including it would rerun this account-load effect forever.
    // Authentication identity is the only reason this effect should run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identityKey]);

  const preferencesLoaded = useRef(false);
  useEffect(() => {
    if (!user) {
      preferencesLoaded.current = false;
      return;
    }
    const timer = setTimeout(() => {
      if (!preferencesLoaded.current) {
        preferencesLoaded.current = true;
        return;
      }
      if (!user) return;
      void saveUserPreferences({
        favorites,
        blocked,
        availability: available ? "Available" : "Offline",
      }).catch((error) => {
        console.error("Failed to save authenticated user preferences:", error);
      });
    }, 500);
    return () => clearTimeout(timer);
  }, [available, blocked, favorites, user]);
  const [paid, setPaid] = useWorkspaceField("paid", true);
  const [later, setLater] = useWorkspaceField("later", false);
  const [balance, setBalance] = useWorkspaceField("balance", 0);
  const [transactions, setTransactions] = useWorkspaceField<Transaction[]>(
    "transactions",
    [],
  );
  const [selectedCoinPackId, setSelectedCoinPackId] = useWorkspaceField("selectedCoinPackId", "");
  const [creditedOrders, setCreditedOrders] = useWorkspaceField<string[]>(
    "creditedOrders",
    [],
  );
  const [messages, setMessages] = useWorkspaceField<Message[]>("messages", []);
  const [calls, setCalls] = useWorkspaceField<Call[]>("calls", []);

  const [active, setActive] = useState<Call | null>(null);
  const [unreadMessageCount, setUnreadMessageCount] = useState(0);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [openChatPhone, setOpenChatPhone] = useState<string | null>(null);
  const [incomingMessageNotice, setIncomingMessageNotice] = useState<{
    id: string;
    senderPhone: string;
    text: string;
  } | null>(null);
  const dismissIncomingMessageNotice = useCallback(
    () => setIncomingMessageNotice(null),
    [],
  );
  const openChatPhoneRef = useRef<string | null>(null);

  useEffect(() => {
    openChatPhoneRef.current = openChatPhone;
  }, [openChatPhone]);

  const refreshUnreadMessageCount = useCallback(async () => {
    if (!demoPhone || !/^\+91\d{10}$/.test(demoPhone)) {
      setUnreadMessageCount(0);
      return;
    }
    setUnreadMessageCount(await fetchPhoneUnreadMessageCount(demoPhone));
  }, [demoPhone]);
  const refreshUnreadNotificationCount = useCallback(async () => {
    if (!demoPhone || !/^\+91\d{10}$/.test(demoPhone)) {
      setUnreadNotificationCount(0);
      return;
    }
    setUnreadNotificationCount(await fetchPhoneUnreadNotificationCount(demoPhone));
  }, [demoPhone]);

  useEffect(() => {
    if (!demoPhone) {
      setUnreadMessageCount(0);
      setUnreadNotificationCount(0);
      return;
    }
    let activeSubscription = true;
    const refresh = () => {
      void refreshUnreadMessageCount().catch((error) =>
        console.error("Unable to refresh unread message count:", error),
      );
      void refreshUnreadNotificationCount().catch((error) =>
        console.error("Unable to refresh notification count:", error),
      );
    };
    refresh();
    const notificationPoll = setInterval(refresh, 15000);
    const unsubscribe = subscribeToAllPhoneMessages(demoPhone, (message) => {
      refresh();
      if (
        activeSubscription &&
        message.recipient_phone === demoPhone &&
        openChatPhoneRef.current !== message.sender_phone
      ) {
        setIncomingMessageNotice({
          id: message.id,
          senderPhone: message.sender_phone,
          text: message.text,
        });
      }
    });
    return () => {
      activeSubscription = false;
      clearInterval(notificationPoll);
      unsubscribe();
    };
  }, [demoPhone, refreshUnreadMessageCount, refreshUnreadNotificationCount]);

  const refreshWalletBalance = useCallback(async () => {
    const phone = demoPhone || user?.phone;
    if (!phone) return;
    const serverBalance = await fetchPhoneWalletBalance(phone);
    setBalance(serverBalance);
  }, [demoPhone, setBalance, user?.phone]);

  useEffect(() => {
    let activeRequest = true;
    void refreshWalletBalance().catch((error) => {
      if (activeRequest) console.error("Failed to load wallet balance:", error);
    });
    return () => {
      activeRequest = false;
    };
  }, [refreshWalletBalance]);

  useEffect(() => {
    if (!active || active.status !== "Connected") return;
    const timer = setInterval(
      () => setActive((x) => (x ? { ...x, seconds: x.seconds + 1 } : x)),
      1000,
    );
    return () => clearInterval(timer);
  }, [active?.id, active?.status]);

  const [read, setRead] = useWorkspaceField<string[]>("read", []);
  const [drafts, setDrafts] = useWorkspaceField<Record<string, string>>(
    "drafts",
    {},
  );
  const [prefs, setPrefs] = useWorkspaceField(
    "prefs",
    defaultPreferences,
  );
  const [filter, setFilter] = useWorkspaceField("filter", "All");
  const [facets, setFacets] = useWorkspaceField("facets", defaultFacets);
  const [search, setSearch] = useWorkspaceField("search", "");
  const [reports, setReports] = useWorkspaceField<string[]>(
    "reports",
    platform.safetyReports.map((r) => `${r.reason} · ${r.reported_user_name}`),
  );

  const toggleFavorite = (id: string) =>
    setFavorites((v) =>
      v.includes(id) ? v.filter((x) => x !== id) : [...v, id],
    );

  const finishCall = (status = "Ended", chargedCoins?: number) => {
    if (!active) return;
    const ended = { ...active, status, chargedCoins };
    setCalls((v) => [ended, ...v.filter((x) => x.id !== ended.id)]);
    setActive(null);
  };

  // Submit report to Supabase DB
  const submitSafetyReport = async (
    reportedUserId: string,
    reportedUserName: string,
    reason: string,
    details: string,
  ) => {
    const digits = reportedUserId.startsWith("phone_")
      ? reportedUserId.slice("phone_".length)
      : "";
    const targetPhone = digits ? `+${digits}` : "";
    if (!targetPhone || !demoPhone)
      throw new Error("This profile cannot be reported from the current account.");
    await submitPhoneSafetyReport(
      await getIdentityToken(),
      targetPhone,
      reason,
      details,
    );
    setReports((v) => [`${reason} · ${reportedUserName}`, ...v]);
    void platform.refreshPlatformData();
  };

  return {
    ratings,
    setRatings,
    deletionRequest,
    setDeletionRequest,
    people,
    notifications,
    setNotifications,
    adminEdits,
    setAdminEdits,
    audit,
    setAudit,
    chart,
    callSlabs,
    slabsLoading,
    slabsError,
    refreshSlabs: () => setSlabRevision((value) => value + 1),
    photo,
    setPhoto,
    hostDraft,
    setHostDraft,
    hostStatus,
    setHostStatus,
    favorites,
    toggleFavorite,
    blocked,
    setBlocked,
    profile,
    setProfile,
    available,
    setAvailable,
    paid,
    setPaid,
    later,
    setLater,
    balance,
    setBalance,
    refreshWalletBalance,
    transactions,
    setTransactions,
    selectedCoinPackId,
    setSelectedCoinPackId,
    creditedOrders,
    setCreditedOrders,
    messages,
    setMessages,
    calls,
    setCalls,
    active,
    setActive,
    unreadMessageCount,
    refreshUnreadMessageCount,
    unreadNotificationCount,
    refreshUnreadNotificationCount,
    setOpenChatPhone,
    incomingMessageNotice,
    dismissIncomingMessageNotice,
    finishCall,
    read,
    setRead,
    drafts,
    setDrafts,
    prefs,
    setPrefs,
    filter,
    facets,
    setFacets,
    setFilter,
    search,
    setSearch,
    reports,
    setReports,
    // Live Supabase dynamic data & functions
    announcements: platform.announcements,
    policies: platform.policies,
    appConfig: platform.appConfig,
    safetyReports: platform.safetyReports,
    platformMetrics: platform.platformMetrics,
    refreshPlatformData: platform.refreshPlatformData,
    refreshUserData,
    // No account means nothing is loading, even if a load was interrupted.
    identityLoading: identityLoading && !!identityKey,
    identityLoadError,
    accountLocked,
    retryIdentityLoad,
    submitSafetyReport,
  };
}

const Context = createContext<ReturnType<typeof useDemoState> | null>(null);

export function DemoProvider({ children }: { children: React.ReactNode }) {
  const state = useDemoState();
  return <Context.Provider value={state}>{children}</Context.Provider>;
}

export function useDemo() {
  const value = useContext(Context);
  if (!value) throw new Error("DemoProvider required");
  return value;
}

export function personFor(id?: string) {
  const match = people.find((person) => person.id === id);
  if (match) return match;
  return {
    id: id || "unknown",
    name: id?.startsWith("phone_") ? "Caller" : "Person unavailable",
    age: 0,
    gender: "",
    city: "",
    languages: [],
    interests: [],
    bio: "",
    status: derivePresenceStatus({ baseStatus: "Offline", available: false }),
    color: "#d42a8c",
  } satisfies Person;
}

export function getEffectivePresenceStatus(
  person: Pick<Person, "id" | "status">,
  { active, available }: { active?: { person?: string } | null; available?: boolean } = {},
): Person["status"] {
  return derivePresenceStatus({
    baseStatus: person.status,
    activeCallPersonId: active?.person,
    currentPersonId: person.id,
    available: available ?? true,
  });
}

export const money = (amount: number) => `₹${amount.toLocaleString("en-IN")}`;
export const duration = (seconds: number) =>
  `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, "0")}:${(seconds % 60).toString().padStart(2, "0")}`;
/** Exact connected talk time for summaries and reports. */
export const formatTalkDuration = (seconds: number) => {
  const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = (safeSeconds % 3600) / 60;
  const minuteText = minutes.toLocaleString("en-IN", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  });
  return hours ? `${hours}h ${minuteText}m` : `${minuteText} min`;
};
/** Remaining talk time for active calls, displayed as hours:minutes:seconds. */
export const talkTime = (seconds: number) => {
  const remaining = Math.max(0, Math.floor(seconds));
  const wholeMinutes = Math.floor(remaining / 60);
  return `${Math.floor(wholeMinutes / 60)
    .toString()
    .padStart(2, "0")}:${(wholeMinutes % 60)
    .toString()
    .padStart(2, "0")}:${(remaining % 60).toString().padStart(2, "0")}`;
};
