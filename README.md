# Crossmint checkout popup (Expo)

Crossmint's hosted checkout in a **popup**: the phone's own browser window, opened on top of your app. Chrome Custom Tabs on Android, Safari on iOS. No WebView.

This sample app buys a token on staging. Users pay by card or, on Android, with Google Pay.

<table>
  <tr>
    <td align="center" width="20%"><img src="docs/screenshots/android-1-tap-buy.png" alt="The app with Buy with card and Buy with Google Pay buttons" width="160"></td>
    <td align="center" width="20%"><img src="docs/screenshots/android-2-checkout-popup.png" alt="Crossmint checkout open in a Chrome Custom Tab, showing the Google Pay button" width="160"></td>
    <td align="center" width="20%"><img src="docs/screenshots/android-3-google-pay.png" alt="The Google Pay sheet over the checkout" width="160"></td>
    <td align="center" width="20%"><img src="docs/screenshots/android-4-paid.png" alt="Checkout confirms the order" width="160"></td>
    <td align="center" width="20%"><img src="docs/screenshots/android-5-back-in-app.png" alt="Back in the app, the order shows as delivered" width="160"></td>
  </tr>
  <tr>
    <td align="center"><b>1.</b> The user taps <b>Buy with Google Pay</b></td>
    <td align="center"><b>2.</b> Checkout opens in the popup, on crossmint.com</td>
    <td align="center"><b>3.</b> The user taps <b>G Pay</b>, then <b>Pay</b></td>
    <td align="center"><b>4.</b> Paid</td>
    <td align="center"><b>5.</b> The user closes the popup and the app shows the order</td>
  </tr>
</table>

<sub>Android emulator, staging, Google Pay test environment.</sub>

## What is a checkout popup?

A WebView puts the checkout page inside your app. A popup opens it in the phone's browser instead, as a window over your app. The page runs on crossmint.com, exactly as it does on the web.

| | WebView | Checkout popup |
| --- | --- | --- |
| Where the page runs | Inside your app | In the phone's browser, over your app |
| Google Pay | Runs inside your app, so your Android app needs its own Google Pay approval | Chrome runs it on Crossmint's page, as on the web. Your app never calls Google Pay |
| Saved cards and autofill | No | Yes, from Chrome or Safari |
| Payment events | Sent to the app | None. The app asks your server for the order status |
| Closing the window | The app controls it | iOS: the app closes it when the order is paid. Android: the user closes it with ✕ |

## How it works

1. **Your server creates the order** with Crossmint and sends the app the order ID and its secret.
2. **The app opens the checkout popup** at Crossmint's hosted checkout URL for that order.
3. **The user pays** on Crossmint's page, by card or with Google Pay.
4. **The popup closes and the app asks your server** for the order status, then shows the result.

```mermaid
sequenceDiagram
    actor User
    participant App as Your app
    participant Server as Your server
    participant Popup as Checkout popup<br/>(crossmint.com)
    participant Crossmint as Crossmint API

    User->>App: Tap Buy
    App->>Server: Create order
    Server->>Crossmint: POST /orders (server key)
    Crossmint-->>Server: orderId, clientSecret
    Server-->>App: orderId, clientSecret
    App->>Popup: Open the hosted checkout URL
    User->>Popup: Pay with card or Google Pay
    Popup->>Crossmint: Payment
    User->>Popup: Close (✕)
    App->>Server: Order status?
    Server->>Crossmint: GET /orders/:id
    Crossmint-->>Server: phase: completed
    Server-->>App: Delivered
```

The whole app is one file, [`App.tsx`](App.tsx). The server is one file, [`server.ts`](server.ts). The app uses Crossmint's brand colors from one `colors` object in `App.tsx`: change them to match your app.

## Run it

You need Node 20+, [Deno](https://deno.land) 2+, and Expo Go on a phone or emulator.

1. Create a staging project in the [Crossmint console](https://staging.crossmint.com/console) and two API keys:
   - a server key with the `orders.create` and `orders.read` scopes;
   - a client key with the `orders.read` scope.
2. Copy the env file and fill it in:

   ```bash
   cp .env.example .env
   ```

   Set `EXPO_PUBLIC_BACKEND_URL` to an address the phone can reach: `http://10.0.2.2:3000` on the Android emulator, or `http://<your-LAN-IP>:3000` on a real phone.
3. Start the backend:

   ```bash
   deno task server
   ```

4. Start the app and open it in Expo Go:

   ```bash
   npm install
   npx expo start
   ```

5. Tap **Buy with card** and pay with the test card `4242 4242 4242 4242`, any future expiry and any CVC.
6. On Android, tap **Buy with Google Pay** to open the same checkout with only Google Pay. In staging, Google Pay runs in Google's test environment: sign in to a Google account on the device and pick a test card in the Google Pay sheet.

## Under the hood

### 1. Create the order on the server

`server.ts` creates the order with the server key, so the key never ships in the app. It returns only `orderId` and `clientSecret`.

```ts
POST https://staging.crossmint.com/api/2022-06-09/orders
{
  "lineItems": [{
    "tokenLocator": "base-sepolia:0xc845b7acbcfd132f5b60b39a37683ff734231500",
    "executionParameters": { "mode": "exact-in", "amount": "5", "maxSlippageBps": "500" }
  }],
  "payment": { "method": "card", "receiptEmail": "demo@crossmint.com" },
  "recipient": { "walletAddress": "0x..." }
}
```

### 2. Open the hosted checkout for that order

```
https://staging.crossmint.com/sdk/2024-03-05/hosted-checkout/{orderId}?clientSecret=…&apiKey=…&payment=…
```

| Parameter | Value |
| --- | --- |
| `clientSecret` | From the create-order response. Lets the page read and pay this order. |
| `apiKey` | Client API key. |
| `payment` | JSON. Card: `{"crypto":{"enabled":false},"fiat":{"enabled":true,"allowedMethods":{"card":true,"applePay":false,"googlePay":false}}}`. Google Pay only: the same with `"card":false` and `"googlePay":true`. |
| `redirectUrl` | The app's deep link. **Not supported by hosted checkout yet**, see below. |

The app opens it with `WebBrowser.openAuthSessionAsync(url, redirectUrl)` from `expo-web-browser`.

### 3. Get the result back in the app

The hosted page sends its events to `window.opener`, `window.parent` or `ReactNativeWebView`. A browser window has none of these, so the app gets no events. The app reads the order status from its backend instead:

- While the window is open, the app checks the order every 3 seconds. When the order reaches `delivery`, it closes the window with `WebBrowser.dismissBrowser()`. **This works only on iOS.**
- When the window closes, the app checks the order once more and shows the result.

| Order field | Meaning in the app |
| --- | --- |
| `phase: "delivery"` | Paid, tokens on the way |
| `phase: "completed"` | Delivered, `txId` is set |
| `payment.status: "failed"` | Card declined |
| `quote.status: "expired"` or `"all-line-items-unavailable"` | Price expired, create a new order |

## Returning to the app

The goal is to go back to the app as soon as the payment succeeds, and to skip Crossmint's delivery and receipt screens. That needs a `redirectUrl` parameter on hosted checkout, which does not exist yet. The app already sends one, made with `Linking.createURL("checkout-complete")`:

- Expo Go: `exp://<host>:8081/--/checkout-complete`
- Dev or production build: `crossmintcheckout://checkout-complete` (`scheme` in `app.json`)

The proposal: when the payment completes, the page goes to `redirectUrl?orderId=…`. `openAuthSessionAsync` then closes the window on both platforms. The final parameter name and behavior can change, so check this README when hosted checkout adds it.

## Known limits

- **Android cannot close the window.** Until `redirectUrl` exists, the user sees Crossmint's delivery and receipt screens and closes the tab with ✕.
- **Expo Go on Android** can show its home screen after the tab closes. The app is still running behind it: open it from recent apps. A development build does not have this problem.
- **Google Play policy:** check the Play payments policy before you ship a browser checkout in an Android app.
- **Quotes expire.** The page refreshes the quote on its own while it is open. If the order quote expires, create a new order.
- Staging only. For production, use production keys and set `CROSSMINT_ENV=production` and `EXPO_PUBLIC_CROSSMINT_ENV=production`.

## Using a coding agent

[`AGENTS.md`](AGENTS.md) has the commands, the layout and the Expo rules for coding agents. Point your agent at this repo and ask it to add the popup to your app: the flow is in `App.tsx` and `server.ts`.

## Related

- [expo-headless-webview-minimal](https://github.com/Crossmint/expo-headless-webview-minimal): the same order flow in a WebView.
- [Crossmint checkout docs](https://docs.crossmint.com/checkout/introduction)
