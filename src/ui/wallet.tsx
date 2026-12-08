import React, { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Modal, Platform, Pressable, useWindowDimensions, View } from "react-native";
import {
  Badge,
  Button,
  Card,
  Chips,
  CoinStack,
  Empty,
  go,
  Icon,
  LoadingCards,
  Notice,
  Row,
  DiamondMark,
  Section,
  Setting,
  Shell,
  T,
  Grid,
  SettingsGroup,
  haptic,
} from "./components";
import { coins, money, useDemo } from "./store";
import { CoinPack, fetchCoinPacks } from "../data/coin-packs";
import { useAuth } from "../data/auth";
import { fetchPhoneWalletActivity, PhoneWalletActivity } from "../data/wallet";
import { createCashfreeOrder, getCashfreePaymentStatus } from "../data/cashfree";
import { startCashfreeCheckout } from "../data/cashfree-checkout";
import { colors as c, fonts, space } from "./theme";
import { callCoinsPerMinute, callDiamondsPerMinute, callHeartsLabel, COINS_PER_DIAMOND, MESSAGE_COINS } from "@/data/pricing";
import { BrandGradient } from "./brand-gradient";

type WalletTransaction = {
  id: string;
  title: string;
  amount: number;
  date: string;
  kind: "Recharges" | "Calls";
  status: string;
};

function toWalletTransaction(item: PhoneWalletActivity): WalletTransaction {
  const timestamp = new Date(item.created_at);
  return {
    id: item.id,
    title: item.title,
    amount: item.coin_delta,
    date: Number.isNaN(timestamp.getTime())
      ? "Date unavailable"
      : new Intl.DateTimeFormat("en-IN", {
        day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
      }).format(timestamp),
    kind: item.category,
    status: item.status,
  };
}

function TransactionItem({ item }: { item: WalletTransaction }) {
  const status = item.status.toLowerCase();
  const statusColor = /fail|reject|cancel/.test(status) ? c.error : /pending|process/.test(status) ? c.warning : c.success;
  const credit = item.amount > 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${credit ? "plus" : "minus"} ${coins(Math.abs(item.amount))}`}
      onPress={() => go(`/wallet/transactions/${item.id}`)}
      style={(state) => {
        const { pressed, hovered } = state as typeof state & { hovered?: boolean };
        return { paddingHorizontal: 14, paddingVertical: 12, backgroundColor: pressed || hovered ? c.surface : "transparent" };
      }}
    >
      <Row style={{ gap: space.md }}>
        <View
          style={{
            width: 38,
            height: 38,
            borderRadius: 12,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: credit ? c.successSurface : c.high,
          }}
        >
          <Icon
            name={credit ? "plus" : /message/i.test(item.title) ? "message-circle" : "phone"}
            size={17}
            color={credit ? c.success : c.mint}
          />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <T bold size={14.5} numberOfLines={1}>
            {item.title}
          </T>
          <T size={12} color={c.muted}>
            {item.date}
          </T>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <T bold size={15} color={credit ? c.success : c.text}>
            {credit ? "+" : "−"}
            {Math.abs(item.amount).toLocaleString("en-IN")}
          </T>
          <T size={11} color={statusColor}>
            {item.status || "Completed"}
          </T>
        </View>
      </Row>
    </Pressable>
  );
}
export function Wallet({
  mode = "wallet",
  id,
  paymentOrderId,
}: {
  mode?: string;
  id?: string;
  paymentOrderId?: string;
}) {
  const d = useDemo();
  const { width } = useWindowDimensions();
  const { demoPhone, user, getIdentityToken } = useAuth();
  const [coinPacks, setCoinPacks] = useState<CoinPack[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState("");
  const [activity, setActivity] = useState<WalletTransaction[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [reload, setReload] = useState(0);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState("");
  const [paymentMessage, setPaymentMessage] = useState("");
  const [paymentSuccess, setPaymentSuccess] = useState<{ coins?: number } | null>(null);
  const [pendingCashfreeOrder, setPendingCashfreeOrder] = useState("");
  const activityRefreshRef = useRef({
    balance: d.balance,
    activeCallId: d.active?.id,
  });
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let active = true;
    setCatalogLoading(true);
    setCatalogError("");
    fetchCoinPacks(controller.signal)
      .then(rows => { if (active) setCoinPacks(rows); })
      .catch((error: unknown) => {
        if (active) setCatalogError(controller.signal.aborted
          ? "Connection timed out. Check your internet connection and try again."
          : error instanceof Error ? error.message : "Unable to load coin packs. Please try again.");
      })
      .finally(() => { clearTimeout(timeout); if (active) setCatalogLoading(false); });
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, [reload, mode]);
  const refreshWallet = useCallback(() => {
    setReload(value => value + 1);
  }, []);
  useEffect(() => {
    const phone = demoPhone || user?.phone;
    let active = true;
    setActivityLoading(true);
    setActivityError("");
    if (!phone) {
      setActivity([]);
      setActivityLoading(false);
      return () => { active = false; };
    }
    void Promise.all([d.refreshWalletBalance(), fetchPhoneWalletActivity(phone)])
      .then(([, rows]) => {
        if (active) setActivity(rows.map(toWalletTransaction));
      })
      .catch((loadError: unknown) => {
        if (active) setActivityError(loadError instanceof Error
          ? loadError.message : "Unable to load wallet activity. Please try again.");
      })
      .finally(() => { if (active) setActivityLoading(false); });
    return () => { active = false; };
  }, [d.refreshWalletBalance, demoPhone, reload, user?.phone]);
  useEffect(() => {
    const balanceChanged = activityRefreshRef.current.balance !== d.balance;
    const callChanged =
      activityRefreshRef.current.activeCallId !== d.active?.id;
    activityRefreshRef.current = {
      balance: d.balance,
      activeCallId: d.active?.id,
    };
    if (!balanceChanged && !callChanged) return;

    const phone = demoPhone || user?.phone;
    if (!phone) return;
    let active = true;
    void fetchPhoneWalletActivity(phone)
      .then((rows) => {
        if (active) {
          setActivity(rows.map(toWalletTransaction));
          setActivityError("");
        }
      })
      .catch((loadError: unknown) => {
        if (active) setActivityError(loadError instanceof Error
          ? loadError.message : "Unable to load wallet activity. Please try again.");
      });
    return () => { active = false; };
  }, [d.active?.id, d.balance, demoPhone, user?.phone]);
  const byPriceAscending = (a: CoinPack, b: CoinPack) =>
    a.price_paise - b.price_paise ||
    a.sort_order - b.sort_order ||
    a.id.localeCompare(b.id);
  const now = Date.now();
  const visibleCoinPacks = coinPacks.filter((pack) => {
    const startsAt = pack.available_from ? Date.parse(pack.available_from) : Number.NEGATIVE_INFINITY;
    const endsAt = pack.available_until ? Date.parse(pack.available_until) : Number.POSITIVE_INFINITY;
    return !Number.isNaN(startsAt) && !Number.isNaN(endsAt) && startsAt <= now && now < endsAt;
  }).sort(byPriceAscending);
  const specialCoinPacks = visibleCoinPacks.filter((pack) => pack.is_special);
  const regularCoinPacks = visibleCoinPacks.filter((pack) => !pack.is_special);
  const selectedPack = visibleCoinPacks.find(pack => pack.id === d.selectedCoinPackId)
    ?? regularCoinPacks.find((pack) => pack.coins === 500)
    ?? regularCoinPacks[0]
    ?? visibleCoinPacks[0];
  const packPrice = selectedPack ? money(selectedPack.price_paise / 100) : "Price unavailable";
  const [filter, setFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [homeTab, setHomeTab] = useState<"Activity" | "Offers">("Offers");
  const wideLayout = width >= 900;
  const compactLayout = width < 390;
  const offerCardWidth = wideLayout ? "23.8%" : width >= 350 ? "31.8%" : "48.5%";
  const renderCoinPack = (pack: CoinPack) => {
    const selected = selectedPack?.id === pack.id;
    const totalCoins = pack.coins + pack.bonus_coins;
    const isRecommended = pack.is_special && pack.price_paise === 100000;
    const label = isRecommended ? "RECOMMENDED" : pack.is_special ? pack.special_label?.toUpperCase() || "SPECIAL OFFER" : "";
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${totalCoins} coins for ${money(pack.price_paise / 100)}`}
        key={pack.id}
        onPress={() => {
          haptic("selection");
          d.setSelectedCoinPackId(pack.id);
        }}
        style={(state) => {
          const { hovered } = state as typeof state & { hovered?: boolean };
          return {
            padding: 12,
            minHeight: 116,
            borderRadius: 16,
            backgroundColor: selected ? c.high : hovered ? c.surface : c.low,
            borderWidth: selected ? 2 : 1,
            borderColor: selected ? c.mint : pack.is_special ? c.champagne : c.line,
            gap: 4,
            alignItems: "center",
            justifyContent: "center",
            ...(Platform.OS === "web" ? { cursor: "pointer" } : {}),
          };
        }}
      >
        {!!label && (
          <View style={{ position: "absolute", top: -9, backgroundColor: isRecommended ? c.mint : c.warning, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
            <T mono size={9} color={c.ink} numberOfLines={1}>{label}</T>
          </View>
        )}
        <CoinStack size={20} />
        <T size={20} bold color={selected ? c.mint : c.text}>
          {totalCoins.toLocaleString("en-IN")}
        </T>
        <T size={11} color={pack.bonus_coins > 0 ? c.success : c.muted} numberOfLines={1}>
          {pack.bonus_coins > 0 ? `incl. +${pack.bonus_coins} bonus` : "coins"}
        </T>
        <T bold size={13.5} color={c.secondary}>
          {money(pack.price_paise / 100)}
        </T>
        {selected ? (
          <View style={{ position: "absolute", top: 8, right: 8, width: 20, height: 20, borderRadius: 10, backgroundColor: c.mint, alignItems: "center", justifyContent: "center" }}>
            <Icon name="check" size={12} color={c.ink} />
          </View>
        ) : null}
      </Pressable>
    );
  };
  const isApprovedHost = d.hostStatus === "approved";
  const isFemaleMember = d.profile.gender === "Female";
  const checkCashfreePayment = useCallback(async (orderId: string) => {
    const token = await getIdentityToken();
    const result = await getCashfreePaymentStatus(token, orderId);
    if (result.status === "paid" && result.credited) {
      setPendingCashfreeOrder("");
      setPaymentError("");
      setPaymentMessage("Payment confirmed. Your wallet has been updated.");
      setPaymentSuccess({ coins: result.coins });
      setReload(value => value + 1);
      return true;
    }
    if (result.status === "failed") {
      setPendingCashfreeOrder("");
      throw new Error("Payment was not completed. Your wallet was not charged.");
    }
    setPendingCashfreeOrder(orderId);
    return false;
  }, [getIdentityToken]);
  const checkedReturnedOrder = useRef("");
  useEffect(() => {
    if (!paymentOrderId || !demoPhone || checkedReturnedOrder.current === paymentOrderId) return;
    checkedReturnedOrder.current = paymentOrderId;
    setPendingCashfreeOrder(paymentOrderId);
    setPaymentMessage("Checking your payment. Your wallet updates only after it is verified.");
    void checkCashfreePayment(paymentOrderId)
      .catch((error: unknown) => setPaymentError(error instanceof Error ? error.message : "Could not check payment status."));
  }, [checkCashfreePayment, demoPhone, paymentOrderId]);
  const waitForCashfreePayment = useCallback(async (orderId: string) => {
    // Browser checkout opens asynchronously, so the first status request can
    // occur before the customer completes UPI/card authentication. Polling the
    // server-side verifier avoids treating that normal delay as an error.
    for (let attempt = 0; attempt < 15; attempt += 1) {
      if (attempt > 0) await new Promise<void>(resolve => setTimeout(resolve, 3000));
      if (await checkCashfreePayment(orderId)) return true;
    }
    return false;
  }, [checkCashfreePayment]);
  const startPayment = async () => {
    if (!selectedPack) return;
    setPaymentLoading(true);
    setPaymentError("");
    setPaymentMessage("");
    try {
      const token = await getIdentityToken();
      const order = await createCashfreeOrder(token, selectedPack.id, Platform.OS !== "web");
      setPendingCashfreeOrder(order.order_id);
      if (Platform.OS === "web") {
        await startCashfreeCheckout({ orderId: order.order_id, paymentSessionId: order.payment_session_id });
      } else {
        if (!order.checkout_token) throw new Error("Secure browser checkout could not be prepared.");
        const checkoutUrl = new URL("https://aasai-talk.vercel.app/wallet/recharge");
        checkoutUrl.hash = new URLSearchParams({
          checkout_token: order.checkout_token,
          return_to_app: "1",
        }).toString();
        await Linking.openURL(checkoutUrl.toString());
        setPaymentMessage("Secure checkout opened. Return here after payment to verify and update your wallet.");
        return;
      }
      const paid = await waitForCashfreePayment(order.order_id);
      if (!paid) setPaymentMessage("Your payment is still being confirmed. You can safely check the status again in a few seconds.");
    } catch (error) {
      setPaymentError(error instanceof Error ? error.message : "Payment could not be started.");
    } finally {
      setPaymentLoading(false);
    }
  };
  if (isFemaleMember)
    return (
      <Shell title="Wallet">
        <Empty
          icon={isApprovedHost ? "trending-up" : "star"}
          title={
            isApprovedHost
              ? "Your Host area is ready"
              : d.hostStatus === "pending"
                ? "Your Host application is being reviewed"
                : "Become an Aasai Talk Host"
          }
          message={
            isApprovedHost
              ? "Hosts earn from conversations and manage withdrawals in the Host area."
              : d.hostStatus === "pending"
                ? "We will notify you when your application has been reviewed."
                : "Female members do not purchase coins. Apply to become a verified Host and earn through conversations."
          }
          action={
            isApprovedHost
              ? "Open Host earnings"
              : d.hostStatus === "pending"
                ? "View application status"
                : "Start Host application"
          }
          onPress={() =>
            go(
              isApprovedHost
                ? "/host/withdraw"
                : d.hostStatus === "pending"
                  ? "/host/status"
                  : "/host/apply",
            )
          }
        />
      </Shell>
    );
  if (!d.paid)
    return (
      <Shell title="Wallet">
        <Empty
          icon="credit-card"
          title="Paid calls are disabled"
          message="Paid calls are currently unavailable."
        />
      </Shell>
    );
  if (mode === "transactions" && id) {
    const tx = activity.find((x) => x.id === id);
    return (
      <Shell title="Transaction details" refreshing={activityLoading} onRefresh={refreshWallet}>
        {tx ? (
          <>
            <View style={{ alignItems: "center", gap: 8, paddingVertical: space.lg }}>
              <T variant="display" color={tx.amount > 0 ? c.success : c.text}>
                {tx.amount > 0 ? "+" : "−"}
                {coins(Math.abs(tx.amount))}
              </T>
              <T variant="headline">{tx.title}</T>
              <Badge text={tx.status} tone={/fail|reject|cancel/i.test(tx.status) ? "error" : /pending|process/i.test(tx.status) ? "warning" : "success"} />
            </View>
            <SettingsGroup>
              <Setting title="Date" detail={tx.date} icon="calendar" />
              <Setting title="Type" detail={tx.kind} icon="file-text" />
            </SettingsGroup>
            <Notice>
              More details are not available for this activity.
            </Notice>
            <Button
              title="Payment help"
              variant="secondary"
              onPress={() => go("/settings/help")}
            />
          </>
        ) : (
          <Empty
            title="Transaction unavailable"
            message="This transaction could not be found."
          />
        )}
      </Shell>
    );
  }
  const filteredActivity = activity.filter((x) =>
    (filter === "All" || x.kind === filter) &&
    (statusFilter === "All" || x.status.toLowerCase().includes(statusFilter.toLowerCase())),
  );
  if (mode === "transactions")
    return (
      <Shell title="Transaction history" refreshing={activityLoading} onRefresh={refreshWallet}>
        <Chips
          compact
          items={["All", "Recharges", "Calls"]}
          selected={filter}
          onChange={setFilter}
        />
        <Chips
          compact
          items={["All", "Completed", "Pending", "Failed"]}
          selected={statusFilter}
          onChange={setStatusFilter}
        />
        {!!activityError && <Notice error>{activityError}</Notice>}
        {activityLoading ? <LoadingCards count={4} /> : filteredActivity.length ? (
          <SettingsGroup>
            {filteredActivity.map((x) => (
              <TransactionItem key={x.id} item={x} />
            ))}
          </SettingsGroup>
        ) : null}
        {!activityLoading && !activity.some((x) =>
          (filter === "All" || x.kind === filter) &&
          (statusFilter === "All" || x.status.toLowerCase().includes(statusFilter.toLowerCase()))
        ) && (
          <Empty
            title="No transactions here"
            message="Activity matching this filter will appear here."
            icon="credit-card"
          />
        )}
      </Shell>
    );
  if (mode === "low-balance")
    return (
      <Shell title="Balance reminder">
        <Empty
          icon="credit-card"
          title="Make room for a longer conversation"
          message={`Minimum balance: 20 coins. Your available balance: ${coins(d.balance)}.`}
        />
        <Button title="Recharge wallet" onPress={() => go("/wallet")} />
        <Button
          title="Back to Explore"
          variant="secondary"
          onPress={() => go("/explore")}
        />
      </Shell>
    );
  if (mode === "payment")
    return (
      <Shell title="Payment status">
        <Empty
          icon="shield"
          title="Payment status"
          message="Return to your wallet to check your payment status."
        />
        <Button title="Back to wallet" onPress={() => go("/wallet")} />
      </Shell>
    );
  if (mode === "checkout")
    return (
      <Shell title="Payment">
        <Empty
          icon="shield"
          title="Continue to secure payment"
          message={`Your selected ${selectedPack ? coins(selectedPack.coins + selectedPack.bonus_coins) : "coin"} pack costs ${packPrice}. Return to the wallet to continue securely.`}
        />
        <Button title="Back to wallet" variant="secondary" onPress={() => go("/wallet")} />
      </Shell>
    );
  if (mode === "recharge")
    return (
      <Shell title="Review recharge">
        <Modal visible={paymentSuccess !== null} transparent animationType="fade" onRequestClose={() => { setPaymentSuccess(null); go("/wallet"); }}>
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center", padding: 24, backgroundColor: c.scrim }}>
            <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ width: "100%", maxWidth: 400, backgroundColor: c.low, borderRadius: 28, padding: 26, alignItems: "center", gap: 16 }}>
              <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: c.successSurface, alignItems: "center", justifyContent: "center" }}><Icon name="check-circle" size={38} color={c.success} /></View>
              <T bold size={24} style={{ textAlign: "center" }}>Payment successful</T>
              <T color={c.secondary} style={{ textAlign: "center" }}>{paymentSuccess?.coins ? `${coins(paymentSuccess.coins)} have been added to your wallet.` : "Your payment is confirmed and your coins are in your wallet."}</T>
              <Button title="Go to wallet" onPress={() => { setPaymentSuccess(null); go("/wallet"); }} style={{ alignSelf: "stretch" }} />
            </View>
          </View>
        </Modal>
        <T size={24} bold>
          More time to connect.
        </T>
        <Card>
          <T color={c.secondary}>Coin top-up</T>
          <T size={32} bold>
            {selectedPack ? coins(selectedPack.coins + selectedPack.bonus_coins) : "Coin pack unavailable"}
          </T>
          <T color={c.secondary}>{packPrice}</T>
          <Setting
            title="Current coin balance"
            detail={coins(d.balance)}
            icon="hexagon"
          />
          <Setting title="Selected pack" detail={selectedPack ? coins(selectedPack.coins + selectedPack.bonus_coins) : "Unavailable"} icon="plus" />
          <T size={12} color={c.muted}>Your coins are added only after payment is confirmed.</T>
        </Card>
        {!!paymentError && <Notice error>{paymentError}</Notice>}
        {!!paymentMessage && <Notice tone={paymentMessage.startsWith("Payment confirmed.") ? "success" : "info"} title={paymentMessage.startsWith("Payment confirmed.") ? "Payment confirmed" : "Payment update"}>{paymentMessage}</Notice>}
        {pendingCashfreeOrder && !paymentLoading && (
          <Notice>Payment confirmation can take a moment. Your coins are credited only after the payment is verified.</Notice>
        )}
        <Button title={paymentLoading ? "Opening secure checkout…" : `Pay ${packPrice} securely`} disabled={paymentLoading || !selectedPack} icon="credit-card" onPress={() => void startPayment()} />
        {pendingCashfreeOrder && !paymentLoading && <Button title="Check payment status" variant="secondary" onPress={() => void checkCashfreePayment(pendingCashfreeOrder).catch(error => setPaymentError(error instanceof Error ? error.message : "Could not check payment status."))} />}
        <Button title="Change amount" variant="secondary" onPress={() => go("/wallet")} />
      </Shell>
    );
  return (
    <Shell tab="Wallet" refreshing={catalogLoading || activityLoading} onRefresh={refreshWallet}>
      <View style={{ borderRadius: 24, padding: 20, gap: 14, overflow: "hidden", backgroundColor: c.mint }}>
        <BrandGradient />
        <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <View style={{ gap: 2 }}>
            <T variant="label" color={c.overlayText}>AVAILABLE BALANCE</T>
            <Row style={{ gap: 8, alignItems: "baseline" }}>
              <T size={38} color="#ffffff" style={{ fontFamily: fonts.heavy, lineHeight: 44 }}>{d.balance.toLocaleString("en-IN")}</T>
              <T size={15} color={c.overlayText}>coins</T>
            </Row>
          </View>
          <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.14)", alignItems: "center", justifyContent: "center" }}>
            <CoinStack size={26} />
          </View>
        </Row>
        <Row style={{ gap: 8, flexWrap: "wrap" }}>
          {[
            ["phone", `Audio ${callHeartsLabel("audio")}`],
            ["video", `Video ${callHeartsLabel("video")}`],
            ["message-circle", `Message ${MESSAGE_COINS}`],
          ].map(([icon, label]) => (
            <Row key={label} style={{ gap: 6, backgroundColor: "rgba(255,255,255,0.14)", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Icon name={icon as never} size={13} color="#fff" />
              <T size={12} mono color="#fff">{label}</T>
            </Row>
          ))}
        </Row>
      </View>
      {d.balance < callCoinsPerMinute("audio") && (
        <Notice tone="warning" title="Low balance">
          {`Add coins before starting a call. An audio call needs at least ${callDiamondsPerMinute("audio")} hearts (${callCoinsPerMinute("audio")} coins).`}
        </Notice>
      )}
      <Chips items={["Offers", "Activity"]} selected={homeTab} onChange={(value) => setHomeTab(value as "Activity" | "Offers")} />
      {homeTab === "Offers" && <>
      {!!catalogError && (
        <>
          <Notice error>{catalogError}</Notice>
          <Button title="Try again" variant="secondary" onPress={refreshWallet} />
        </>
      )}
      {catalogLoading && <LoadingCards count={2} />}
      {!catalogLoading && !catalogError && !visibleCoinPacks.length && (
        <Empty icon="credit-card" title="No coin packs right now" message="Please check again a little later." />
      )}
      {!!specialCoinPacks.length && (
        <Notice tone="warning" title="Special offers are here">Selected packs include extra bonus coins.</Notice>
      )}
      {!!visibleCoinPacks.length && <Section title="Choose a coin pack" />}
      <View style={{ paddingTop: 6 }}>
        <Grid minItemWidth={140} maxColumns={4} gap={12}>
          {visibleCoinPacks.map(renderCoinPack)}
        </Grid>
      </View>
      <Button
        title={selectedPack ? `Buy ${(selectedPack.coins + selectedPack.bonus_coins).toLocaleString("en-IN")} coins · ${money(selectedPack.price_paise / 100)}` : "Choose a coin pack"}
        disabled={catalogLoading || !!catalogError || !selectedPack}
        icon="lock"
        size="lg"
        onPress={() => go("/wallet/recharge")}
      />
      <Row style={{ gap: 5, justifyContent: "center", marginTop: -4 }}>
        <DiamondMark size={11} color={c.mint} />
        <T variant="caption" bold color={c.secondary}>{`1 heart = ${COINS_PER_DIAMOND} coins`}</T>
      </Row>
      <T variant="caption" color={c.muted} style={{ textAlign: "center" }}>
        Secure checkout. Coins are added as soon as your payment is confirmed.
      </T>
      </>}
      {homeTab === "Activity" && <>
      <Section
        title="Recent activity"
        action="View all"
        onPress={() => go("/wallet/transactions")}
      />
      {activityLoading && <LoadingCards count={3} />}
      {!!activityError && <Notice error>{activityError}</Notice>}
      {!activityLoading && !activityError && !activity.length && (
        <Empty icon="credit-card" title="No wallet activity yet" message="Your purchases and conversation activity will appear here." />
      )}
      {!!activity.length && (
        <SettingsGroup>
          {activity.slice(0, 6).map((x) => (
            <TransactionItem key={x.id} item={x} />
          ))}
        </SettingsGroup>
      )}
      </>}
    </Shell>
  );
}
