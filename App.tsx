import * as Linking from "expo-linking";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useRef, useState } from "react";
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Text, View } from "react-native";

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

// What the checkout page shows: the payment method and nothing else.
const CHECKOUT_APPEARANCE = {
  rules: {
    // The order already has the wallet and the receipt email.
    DestinationInput: { display: "hidden" },
    ReceiptEmailInput: { display: "hidden" },
    FeeSummary: { display: "hidden" },
    // Show every error on the page. Google Pay and Apple Pay errors are hidden without this.
    GlobalMessage: { display: "visible" },
  },
};

const POLL_INTERVAL_MS = 3000;

type CreatedOrder = { orderId: string; clientSecret: string; receiptEmail: string };

type OrderStatus = {
  orderId: string;
  phase: "quote" | "payment" | "delivery" | "completed";
  quoteStatus?: string;
  paymentStatus?: string;
  deliveryStatus?: string;
  txId?: string;
};

type ScreenState =
  | { kind: "idle" }
  | { kind: "loading"; label: string }
  | { kind: "result"; status: OrderStatus }
  | { kind: "error"; message: string };

// Crossmint's checkout page for an existing order, the same page a WebView integration loads.
function buildCheckoutUrl(
  order: CreatedOrder,
  apiKey: string,
  redirectUrl: string,
  allowedMethods: FiatMethods,
) {
  const params = new URLSearchParams({
    orderId: order.orderId,
    clientSecret: order.clientSecret,
    apiKey,
    payment: JSON.stringify({
      crypto: { enabled: false },
      fiat: { enabled: true, allowedMethods },
      // The receipt email input is hidden, so the page takes the email from here.
      receiptEmail: order.receiptEmail,
    }),
    appearance: JSON.stringify(CHECKOUT_APPEARANCE),
    // Not supported by the checkout yet. See README "Returning to the app".
    redirectUrl,
  });
  return `${CROSSMINT_BASE_URL}/sdk/2024-03-05/embedded-checkout?${params}`;
}

async function createOrder(): Promise<CreatedOrder> {
  const r = await fetch(`${BACKEND_URL}/create-order`, { method: "POST" });
  if (!r.ok) {
    throw new Error(`create-order failed: ${r.status} ${await r.text()}`);
  }
  return r.json();
}

async function getOrderStatus(orderId: string): Promise<OrderStatus> {
  const r = await fetch(`${BACKEND_URL}/orders/${orderId}`);
  if (!r.ok) {
    throw new Error(`get order failed: ${r.status} ${await r.text()}`);
  }
  return r.json();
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

function isPaid(status: OrderStatus) {
  return status.phase === "delivery" || status.phase === "completed";
}

function describe(status: OrderStatus) {
  if (status.phase === "completed") {
    return { title: "Delivered", detail: status.txId ?? "Tokens are in the wallet." };
  }
  if (status.phase === "delivery") {
    return { title: "Payment received", detail: "Tokens are on the way." };
  }
  if (status.paymentStatus === "failed") {
    return { title: "Payment failed", detail: "Try another card." };
  }
  if (status.quoteStatus === "expired" || status.quoteStatus === "all-line-items-unavailable") {
    return { title: "Price expired", detail: "Tap Buy again to get a new price." };
  }
  return { title: "Not paid", detail: "The checkout was closed before payment." };
}

export default function App() {
  const [state, setState] = useState<ScreenState>({ kind: "idle" });
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  function stopPolling() {
    if (pollTimer.current != null) {
      clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }

  // Fallback until the checkout supports redirectUrl: watch the order from the app and close
  // the window when it is paid. dismissBrowser only works on iOS; on Android the user closes it.
  function startPolling(orderId: string) {
    stopPolling();
    pollTimer.current = setInterval(async () => {
      try {
        const status = await getOrderStatus(orderId);
        if (isPaid(status)) {
          stopPolling();
          if (Platform.OS === "ios") {
            WebBrowser.dismissBrowser();
          }
        }
      } catch {
        // keep polling
      }
    }, POLL_INTERVAL_MS);
  }

  async function buy(allowedMethods: FiatMethods) {
    if (CLIENT_API_KEY == null) {
      setState({ kind: "error", message: "Set EXPO_PUBLIC_CROSSMINT_CLIENT_API_KEY in .env" });
      return;
    }
    try {
      setState({ kind: "loading", label: "Creating order…" });
      const order = await createOrder();
      const redirectUrl = Linking.createURL("checkout-complete");
      const url = buildCheckoutUrl(order, CLIENT_API_KEY, redirectUrl, allowedMethods);

      setState({ kind: "loading", label: "Waiting for payment…" });
      startPolling(order.orderId);
      // Resolves when the page redirects to redirectUrl, when dismissBrowser is called,
      // or when the user closes the window.
      await WebBrowser.openAuthSessionAsync(url, redirectUrl);
      stopPolling();

      setState({ kind: "loading", label: "Checking order…" });
      setState({ kind: "result", status: await getOrderStatus(order.orderId) });
    } catch (err) {
      stopPolling();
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
      <Text style={styles.title}>Buy $5 of XMEME</Text>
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
});
