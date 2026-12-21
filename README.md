# Crossmint hosted checkout in a browser window (Expo)

An Expo app that sells a memecoin with Crossmint's hosted checkout, paid by card or, on Android, Google Pay. The checkout opens in the system browser window, not in a WebView:

- iOS: `SFSafariViewController` / `ASWebAuthenticationSession`
- Android: Chrome Custom Tabs

The browser window gives users card autofill and saved cards from Safari and Chrome. It runs in Expo Go.

```
App ── POST /create-order ──▶ backend ── POST /api/2022-06-09/orders ──▶ Crossmint
App ◀── { orderId, clientSecret } ──
App ── openAuthSessionAsync(hosted checkout URL) ──▶ browser window (user pays)
App ── GET /orders/:id ──▶ backend ── GET /api/2022-06-09/orders/:id ──▶ Crossmint
```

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

## How it works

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

## Related

- [expo-headless-webview-minimal](https://github.com/Crossmint/expo-headless-webview-minimal): the same order flow in a WebView.
- [Crossmint checkout docs](https://docs.crossmint.com/checkout/introduction)
