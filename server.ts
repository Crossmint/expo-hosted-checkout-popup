const CROSSMINT_ENV = Deno.env.get("CROSSMINT_ENV") ?? "staging";
const CROSSMINT_BASE_URL = CROSSMINT_ENV === "production"
  ? "https://www.crossmint.com"
  : "https://staging.crossmint.com";
const ORDERS_URL = `${CROSSMINT_BASE_URL}/api/2022-06-09/orders`;

const PORT = Number(Deno.env.get("PORT") ?? 3000);
const CROSSMINT_SERVER_API_KEY = Deno.env.get("CROSSMINT_SERVER_API_KEY");
const RECIPIENT_WALLET = Deno.env.get("RECIPIENT_WALLET");
const TOKEN_LOCATOR = Deno.env.get("TOKEN_LOCATOR") ??
  "base-sepolia:0xc845b7acbcfd132f5b60b39a37683ff734231500";
const AMOUNT_USD = Deno.env.get("AMOUNT_USD") ?? "5";
const RECEIPT_EMAIL = Deno.env.get("RECEIPT_EMAIL") ?? "demo@crossmint.com";

if (!CROSSMINT_SERVER_API_KEY) {
  console.error("missing CROSSMINT_SERVER_API_KEY");
  Deno.exit(1);
}
if (!RECIPIENT_WALLET) {
  console.error("missing RECIPIENT_WALLET");
  Deno.exit(1);
}

console.log(`crossmint env: ${CROSSMINT_ENV} (${ORDERS_URL})`);

const crossmintHeaders = {
  "x-api-key": CROSSMINT_SERVER_API_KEY,
  "Content-Type": "application/json",
};

async function createOrder(): Promise<Response> {
  const r = await fetch(ORDERS_URL, {
    method: "POST",
    headers: crossmintHeaders,
    body: JSON.stringify({
      lineItems: [
        {
          tokenLocator: TOKEN_LOCATOR,
          executionParameters: { mode: "exact-in", amount: AMOUNT_USD, maxSlippageBps: "500" },
        },
      ],
      payment: { method: "card", receiptEmail: RECEIPT_EMAIL },
      recipient: { walletAddress: RECIPIENT_WALLET },
    }),
  });
  const json = await r.json();
  if (!r.ok) {
    console.error("crossmint POST /orders failed", r.status, json);
    return Response.json(json, { status: r.status });
  }
  console.log("created order", json.order.orderId);
  // The app passes receiptEmail to the checkout page, which hides the email input and uses it.
  return Response.json({
    orderId: json.order.orderId,
    clientSecret: json.clientSecret,
    receiptEmail: RECEIPT_EMAIL,
  });
}

// Only return the fields the app needs, never the raw order.
async function getOrder(orderId: string): Promise<Response> {
  const r = await fetch(`${ORDERS_URL}/${encodeURIComponent(orderId)}`, {
    headers: crossmintHeaders,
  });
  const json = await r.json();
  if (!r.ok) {
    return Response.json(json, { status: r.status });
  }
  return Response.json({
    orderId: json.orderId,
    phase: json.phase,
    quoteStatus: json.quote?.status,
    paymentStatus: json.payment?.status,
    deliveryStatus: json.lineItems?.[0]?.delivery?.status,
    txId: json.lineItems?.[0]?.delivery?.txId,
  });
}

Deno.serve({ port: PORT }, async (req) => {
  const url = new URL(req.url);
  try {
    if (req.method === "POST" && url.pathname === "/create-order") {
      return await createOrder();
    }
    const match = url.pathname.match(/^\/orders\/([\w-]+)$/);
    if (req.method === "GET" && match) {
      return await getOrder(match[1]);
    }
  } catch (err) {
    console.error(err);
    return Response.json({ error: String(err) }, { status: 500 });
  }
  return new Response("not found", { status: 404 });
});
