# Crossmint checkout popup (Expo)

Crossmint's checkout in a **popup**: the phone's own browser, opened on top of your app. Chrome Custom Tabs on Android, Safari on iOS. No WebView and no Crossmint SDK: the app opens a checkout URL and reads the order from Crossmint's API.

This sample app buys USDC on staging. Users pay by card or, on Android, with Google Pay.

<table>
  <tr>
    <td align="center" width="25%"><img src="docs/screenshots/android-1-tap-buy.png" alt="The app with Buy with card and Buy with Google Pay buttons" width="190"></td>
    <td align="center" width="25%"><img src="docs/screenshots/android-2-checkout-popup.png" alt="Crossmint checkout in a popup over the lower half of the screen, with the app dimmed behind it" width="190"></td>
    <td align="center" width="25%"><img src="docs/screenshots/android-3-google-pay.png" alt="The Google Pay sheet over the checkout" width="190"></td>
    <td align="center" width="25%"><img src="docs/screenshots/android-4-back-in-app.png" alt="Back in the app, which shows Payment received" width="190"></td>
  </tr>
  <tr>
    <td align="center"><b>1.</b> The user taps <b>Buy with Google Pay</b></td>
    <td align="center"><b>2.</b> Crossmint's checkout opens over the app</td>
    <td align="center"><b>3.</b> The user taps <b>G Pay</b>, then <b>Pay</b></td>
    <td align="center"><b>4.</b> The popup closes and the app shows the order</td>
  </tr>
</table>

<sub>Android emulator, staging, Google Pay test environment.</sub>

## What is a checkout popup?

A WebView puts the checkout page inside your app. A popup opens it in the phone's browser instead, as a window over your app. This is standard Android and iOS behavior: many apps use it to open links or to log users in. The page runs on crossmint.com, exactly as it does on the web.

| | WebView | Checkout popup |
| --- | --- | --- |
| Where the page runs | Inside your app | In the phone's browser, over your app |
| Google Pay | Runs inside your app | Runs in Chrome, on Crossmint's page. Your app never calls Google Pay |
| Saved cards and autofill | No | Yes, from Chrome or Safari |
| Payment events | Sent to the app | None. The app reads the order status |

## With or without native code

On Android the popup works in two ways. Google Pay is the same in both.

| | Without native code | With the Android module |
| --- | --- | --- |
| Size | Full screen | Half the screen, with your app dimmed behind it |
| Closing | The user closes it with ✕ after paying | The app closes it once the order is paid |
| What you add | `expo-web-browser` | [`modules/popup-tab`](modules/popup-tab), about 60 lines of Kotlin |
| Runs in Expo Go | Yes | No, it needs a new build of your app |

The module only gives the app more control of the popup. `openPopup` in `App.tsx` uses it when it is in the build, and falls back to `expo-web-browser` when it is not.

iOS uses `expo-web-browser`, and the app closes the window once the order is paid.

## How it works

1. **Your server creates the order** with Crossmint and sends the app the order ID and its secret.
2. **The app opens the popup** at Crossmint's checkout URL for that order.
3. **The user pays** on Crossmint's page, by card or with Google Pay. Any payment error shows on the page.
4. **The app checks the order** every 3 seconds. Once it is paid, the app closes the popup and shows the result.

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
    App->>Popup: Open the checkout URL
    User->>Popup: Pay with card or Google Pay
    Popup->>Crossmint: Payment
    loop Every 3 seconds
        App->>Crossmint: GET /orders/:id (client key, clientSecret)
        Crossmint-->>App: phase
    end
    App->>Popup: Close once paid
    App->>User: Payment received
```

The app is [`App.tsx`](App.tsx), the server is [`server.ts`](server.ts), and the Android module is [`modules/popup-tab`](modules/popup-tab). The app uses Crossmint's brand colors from one `colors` object in `App.tsx`: change them to match your app.

## Run it

You need Node 20+ and [Deno](https://deno.land) 2+. For the half-screen popup you also need the Android SDK (Android Studio installs it). Without it, use Expo Go.

1. Create a staging project in the [Crossmint console](https://staging.crossmint.com/console) and two API keys:
   - a server key with the `orders.create` scope;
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

4. Install the packages:

   ```bash
   npm install
   ```

5. Start the app, with or without the Android module:

   ```bash
   npx expo run:android   # half-screen popup: builds the app with the module
   npx expo start         # full-screen popup: open it in Expo Go
   ```

6. Tap **Buy with card** and pay with the test card `4242 4242 4242 4242`, any future expiry and any CVC.
7. On Android, tap **Buy with Google Pay** to open the same checkout with only Google Pay. In staging, Google Pay runs in Google's test environment: sign in to a Google account on the device and pick a test card in the Google Pay sheet.

## Under the hood

### 1. Create the order on the server

`server.ts` creates the order with the server key, so that key never ships in the app. The app gets `orderId`, `clientSecret` and the receipt email.

```ts
POST https://staging.crossmint.com/api/2022-06-09/orders
{
  "lineItems": [{
    "tokenLocator": "base-sepolia:0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    "executionParameters": { "mode": "exact-in", "amount": "5" }
  }],
  "payment": { "method": "card", "receiptEmail": "demo@crossmint.com" },
  "recipient": { "walletAddress": "0x..." }
}
```

### 2. Open the checkout for that order

The popup loads the same checkout page a WebView integration loads, with the same parameters:

```
https://staging.crossmint.com/sdk/2024-03-05/embedded-checkout?orderId=…&clientSecret=…&apiKey=…&payment=…&appearance=…
```

| Parameter | Value |
| --- | --- |
| `orderId` | From the create-order response. |
| `clientSecret` | From the create-order response. Lets the page read and pay this order. |
| `apiKey` | Client API key. |
| `payment` | JSON. Google Pay only: `{"crypto":{"enabled":false},"fiat":{"enabled":true,"allowedMethods":{"card":false,"applePay":false,"googlePay":true}},"receiptEmail":"…"}`. Card: the same with `"card":true` and `"googlePay":false`. The receipt email input is hidden, so the page takes the email from `receiptEmail`. |
| `appearance` | JSON. The rules below. |

The `appearance` rules (`CHECKOUT_APPEARANCE` in `App.tsx`):

| Rule | Effect |
| --- | --- |
| `DestinationInput: { display: "hidden" }` | Hides the wallet the order delivers to. |
| `ReceiptEmailInput: { display: "hidden" }` | Hides the receipt email input. |
| `GlobalMessage: { display: "visible" }` | Shows every payment error on the page. Without it, Google Pay and Apple Pay errors are not shown. |

### 3. Control the popup on Android

[`PopupTabModule.kt`](modules/popup-tab/android/src/main/java/expo/modules/popuptab/PopupTabModule.kt) has three functions:

| Function | What it does |
| --- | --- |
| `open(url, heightRatio)` | Opens the URL in a [Partial Custom Tab](https://developer.chrome.com/docs/android/custom-tabs/guide-partial-custom-tabs), a standard feature since Chrome 107. Resolves when the tab closes. Chrome's minimum height is half the screen. |
| `close()` | Closes the tab. |
| `wait(ms)` | Waits between two checks of the order. React Native stops `setTimeout` on Android while the tab is in front. |

The dimmed background is a plain `View` in the app. `App.tsx` lets it draw before it opens the tab, because Android stops drawing the app once the tab is in front.

### 4. Get the result back in the app

The checkout page sends its events to the page or WebView that embeds it. A browser window has neither, so the app gets no events. It reads the order from Crossmint instead, with the client key and the order's `clientSecret`:

```ts
GET https://staging.crossmint.com/api/2022-06-09/orders/<orderId>
x-api-key: <client API key>
authorization: <clientSecret>
```

| Order field | Meaning in the app |
| --- | --- |
| `phase: "delivery"` | Paid, USDC on the way. The app closes the popup |
| `phase: "completed"` | Delivered, `txId` is set |
| `payment.status: "failed"` | Card declined |
| `quote.status: "expired"` or `"all-line-items-unavailable"` | Price expired, create a new order |

Without the module, Android runs these checks only after the user closes the popup.

## Known limits

- **The user taps the G Pay button.** The Google Pay sheet opens from a tap on Crossmint's page, not by itself.
- **The page has no side margins.** The checkout page is made to sit inside a WebView or iframe that adds its own padding, so in the popup the Google Pay button runs edge to edge.
- **Expo Go on Android** can show its home screen after the popup closes. The app is still running behind it: open it from recent apps. A build of the app does not have this problem.
- **Google Play policy:** check the Play payments policy before you ship a browser checkout in an Android app.
- **Quotes expire.** The page refreshes the quote on its own while it is open. If the order quote expires, create a new order.
- Staging only. For production, use production keys, set `CROSSMINT_ENV=production` and `EXPO_PUBLIC_CROSSMINT_ENV=production`, and set `TOKEN_LOCATOR` to USDC on a mainnet chain.

## Using a coding agent

Point your agent at this repo and ask it to add the popup to your app. [`AGENTS.md`](AGENTS.md) has the commands, the layout and the Expo rules. The flow is in `App.tsx` and `server.ts`, and `modules/popup-tab` can be copied as it is into the `modules` folder of an Expo app.

## Related

- [expo-headless-webview-minimal](https://github.com/Crossmint/expo-headless-webview-minimal): the same order flow in a WebView.
- [Crossmint onramp docs](https://docs.crossmint.com/onramp/introduction)
