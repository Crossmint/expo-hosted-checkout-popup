import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";

import { PopupTab } from "./modules/popup-tab";

const CROSSMINT_ENV = process.env.EXPO_PUBLIC_CROSSMINT_ENV ?? "staging";
const CROSSMINT_BASE_URL =
  CROSSMINT_ENV === "production" ? "https://www.crossmint.com" : "https://staging.crossmint.com";
const CLIENT_API_KEY = process.env.EXPO_PUBLIC_CROSSMINT_CLIENT_API_KEY;
const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? "http://localhost:3000";

// Card: the browser window adds card autofill and saved cards.
const CARD_ONLY = { card: true, applePay: false, googlePay: false };
// Google Pay only. On Android it runs in Chrome Custom Tabs.
const GOOGLE_PAY_ONLY = { card: false, applePay: false, googlePay: true };

type FiatMethods = typeof CARD_ONLY;

// How the checkout page looks, and what it hides and shows.
const CHECKOUT_APPEARANCE = {
  // Less space between the rows. The default is 3.33px.
  variables: { spacingUnit: "2.5px" },
  rules: {
    // The order already has the wallet and the receipt email.
    DestinationInput: { display: "hidden" },
    ReceiptEmailInput: { display: "hidden" },
  },
};

const POLL_INTERVAL_MS = 3000;
// Height of the popup on Android, as a share of the screen. Chrome's minimum is half.
const POPUP_HEIGHT = 0.5;

type CreatedOrder = { orderId: string; clientSecret: string; receiptEmail: string };

type OrderStatus = {
  orderId: string;
  phase: "quote" | "payment" | "delivery" | "completed";
  quoteStatus?: string;
  deliveryStatus?: string;
  declined: boolean;
  declineMessage?: string;
  refunded: boolean;
  txId?: string;
};

type ScreenState =
  | { kind: "idle" }
  | { kind: "loading"; label: string }
  | { kind: "result"; status: OrderStatus }
  | { kind: "error"; message: string };

// Crossmint's hosted checkout page for an existing order. It shows the token, the amount and the payment form.
function buildCheckoutUrl(order: CreatedOrder, apiKey: string, allowedMethods: FiatMethods) {
  const params = new URLSearchParams({
    clientSecret: order.clientSecret,
    apiKey,
    payment: JSON.stringify({
      crypto: { enabled: false },
      fiat: { enabled: true, allowedMethods },
      // The receipt email input is hidden, so the page takes the email from here.
      receiptEmail: order.receiptEmail,
    }),
    appearance: JSON.stringify(CHECKOUT_APPEARANCE),
  });
  return `${CROSSMINT_BASE_URL}/sdk/2024-03-05/hosted-checkout/${order.orderId}?${params}`;
}

async function createOrder(): Promise<CreatedOrder> {
  const r = await fetch(`${BACKEND_URL}/create-order`, { method: "POST" });
  if (!r.ok) {
    throw new Error(`create-order failed: ${r.status} ${await r.text()}`);
  }
  return r.json();
}

// Reads the order from Crossmint with the client key and the order's clientSecret.
async function getOrderStatus(order: CreatedOrder, apiKey: string): Promise<OrderStatus> {
  const r = await fetch(`${CROSSMINT_BASE_URL}/api/2022-06-09/orders/${order.orderId}`, {
    headers: { "x-api-key": apiKey, authorization: order.clientSecret },
  });
  if (!r.ok) {
    throw new Error(`get order failed: ${r.status} ${await r.text()}`);
  }
  const json = await r.json();
  return {
    orderId: json.orderId,
    phase: json.phase,
    quoteStatus: json.quote?.status,
    deliveryStatus: json.lineItems?.[0]?.delivery?.status,
    declined: json.payment?.failureReason != null,
    declineMessage: json.payment?.failureReason?.message,
    refunded: json.payment?.refunded != null,
    txId: json.lineItems?.[0]?.delivery?.txId,
  };
}

// Native popup: a Chrome tab over half the screen (modules/popup-tab, Android development build).
// Barebones: the browser window from expo-web-browser (Expo Go and iOS).
function openPopup(url: string): Promise<unknown> {
  if (PopupTab) {
    return PopupTab.open(url, POPUP_HEIGHT);
  }
  // Resolves when the window closes.
  return WebBrowser.openAuthSessionAsync(url, Linking.createURL("checkout-complete"));
}

async function closePopup() {
  if (PopupTab) {
    await PopupTab.close();
  } else if (Platform.OS === "ios") {
    WebBrowser.dismissAuthSession();
  }
}

// On Android, setTimeout stops while the tab is in front, so the native module waits instead.
function wait(ms: number): Promise<unknown> {
  if (PopupTab) {
    return PopupTab.wait(ms);
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Resolves after the screen has drawn the last state change.
function nextFrame(): Promise<unknown> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

// Crossmint brand colors.
const colors = {
  green: "#00C768",
  greenDark: "#00A846",
  dark: "#0A1825",
  greyBackground: "#F9FAFA",
  greyText: "#6B7280",
  border: "#E5E7EB",
  white: "#FFFFFF",
  // Base dark at 50%, behind the popup.
  backdrop: "rgba(10, 24, 37, 0.5)",
};

function BuyButton(props: { title: string; onPress: () => void; outline?: boolean }) {
  return (
    <Pressable
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        props.outline && styles.buttonOutline,
        pressed && styles.buttonPressed,
      ]}
    >
      <Text style={[styles.buttonText, props.outline && styles.buttonTextOutline]}>
        {props.title}
      </Text>
    </Pressable>
  );
}

// The popup has nothing left to do: the payment went through, the order ended, or Google Pay was declined.
// The page doesn't show Google Pay errors, so the app shows them. Card errors show on the page, to try again there.
function isCheckoutDone(status: OrderStatus, allowedMethods: FiatMethods) {
  const googlePayDeclined = status.declined && !allowedMethods.card;
  return status.phase === "delivery" || status.phase === "completed" || googlePayDeclined;
}

function describe(status: OrderStatus) {
  // "completed" also covers refunded orders and failed deliveries.
  if (status.refunded) {
    return { title: "Payment refunded", detail: "The payment was returned." };
  }
  if (status.deliveryStatus === "failed") {
    return { title: "Delivery failed", detail: "The tokens were not delivered." };
  }
  if (status.phase === "completed") {
    return { title: "Delivered", detail: status.txId ?? "Tokens are in the wallet." };
  }
  if (status.phase === "delivery") {
    return { title: "Payment received", detail: "Tokens are on the way." };
  }
  if (status.declined) {
    // Crossmint's message tells the buyer what to do next: some declines must not be retried.
    return { title: "Payment failed", detail: status.declineMessage ?? "The payment was declined." };
  }
  if (status.quoteStatus === "expired" || status.quoteStatus === "all-line-items-unavailable") {
    return { title: "Price expired", detail: "Tap Buy again to get a new price." };
  }
  return { title: "Not paid", detail: "The checkout was closed before payment." };
}

export default function App() {
  const [state, setState] = useState<ScreenState>({ kind: "idle" });
  const [popupOpen, setPopupOpen] = useState(false);

  async function buy(allowedMethods: FiatMethods) {
    const apiKey = CLIENT_API_KEY;
    if (apiKey == null) {
      setState({ kind: "error", message: "Set EXPO_PUBLIC_CROSSMINT_CLIENT_API_KEY in .env" });
      return;
    }
    try {
      setState({ kind: "loading", label: "Creating order…" });
      const order = await createOrder();

      setState({ kind: "loading", label: "Waiting for payment…" });
      setPopupOpen(true);
      // Draw the backdrop first: Android stops drawing the app once the tab is in front.
      await nextFrame();
      let open = true;
      const closed = openPopup(buildCheckoutUrl(order, apiKey, allowedMethods)).finally(() => {
        open = false;
        setPopupOpen(false);
      });

      // Watch the order while the popup is open, and close it once the checkout is done.
      while (open) {
        await wait(POLL_INTERVAL_MS);
        const status = await getOrderStatus(order, apiKey).catch(() => null);
        if (open && status != null && isCheckoutDone(status, allowedMethods)) {
          await closePopup();
        }
      }
      await closed;

      setState({ kind: "loading", label: "Checking order…" });
      setState({ kind: "result", status: await getOrderStatus(order, apiKey) });
    } catch (err) {
      setState({ kind: "error", message: String(err) });
    }
  }

  return (
    <View style={styles.container}>
      <Image
        source={require("./assets/crossmint-logo.png")}
        style={styles.logo}
        resizeMode="contain"
        accessibilityLabel="Crossmint"
      />
      <Text style={styles.title}>Buy $5 of USDC</Text>
      <Text style={styles.subtitle}>Checkout in a browser window, no WebView</Text>

      {state.kind === "loading" ? (
        <View style={styles.row}>
          <ActivityIndicator color={colors.green} />
          <Text style={styles.text}>{state.label}</Text>
        </View>
      ) : (
        <View style={styles.buttons}>
          <BuyButton title="Buy with card" onPress={() => buy(CARD_ONLY)} />
          {Platform.OS === "android" && (
            <BuyButton title="Buy with Google Pay" onPress={() => buy(GOOGLE_PAY_ONLY)} outline />
          )}
        </View>
      )}

      {state.kind === "result" && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{describe(state.status).title}</Text>
          <Text style={styles.text} selectable>
            {describe(state.status).detail}
          </Text>
          <Text style={styles.muted} selectable>
            Order {state.status.orderId}
          </Text>
        </View>
      )}

      {state.kind === "error" && <Text style={styles.error}>{state.message}</Text>}

      {/* Dims the app behind the popup, like a modal backdrop. */}
      {popupOpen && (
        <View style={styles.backdrop}>
          <View style={styles.sheetBottom} />
        </View>
      )}

      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    padding: 24,
    backgroundColor: colors.greyBackground,
  },
  logo: { width: 160, height: 30, marginBottom: 16 },
  title: { fontSize: 24, fontWeight: "700", color: colors.dark },
  subtitle: { color: colors.greyText, textAlign: "center" },
  text: { color: colors.dark },
  row: { flexDirection: "row", gap: 8, alignItems: "center" },
  buttons: { alignSelf: "stretch", gap: 12, marginTop: 8 },
  button: { backgroundColor: colors.green, borderRadius: 8, paddingVertical: 14, alignItems: "center" },
  buttonOutline: { backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.green },
  buttonPressed: { opacity: 0.8 },
  buttonText: { color: colors.white, fontSize: 16, fontWeight: "600" },
  buttonTextOutline: { color: colors.greenDark },
  card: {
    alignSelf: "stretch",
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.white,
    gap: 4,
  },
  cardTitle: { fontSize: 18, fontWeight: "600", color: colors.dark },
  muted: { color: colors.greyText, fontSize: 12 },
  error: { color: "#DC2626", textAlign: "center" },
  backdrop: { position: "absolute", inset: 0, backgroundColor: colors.backdrop },
  // Chrome ends the tab above the navigation bar. This fills that strip, so the popup reaches the edge.
  sheetBottom: { position: "absolute", left: 0, right: 0, bottom: 0, height: 48, backgroundColor: "#FFFFFF" },
});
