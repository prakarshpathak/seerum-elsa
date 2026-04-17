export default function Home() {
  return (
    <main style={{ padding: "2rem", fontFamily: "system-ui" }}>
      <h1>Predict Markets Actions Server</h1>
      <p>Solana Actions endpoint for prediction market trades with x402-gated execution.</p>
      <p>
        <code>GET /api/actions/trade/[marketId]</code> — Blink metadata<br />
        <code>POST /api/actions/trade/[marketId]</code> — Execute trade (requires x402 payment)
      </p>
      <p>
        Configure <code>X402_PAY_TO</code>, <code>X402_PRICE</code>, <code>X402_NETWORK</code>,
        <code> X402_FACILITATOR_URL</code>, <code>CDP_API_KEY_ID</code>, and
        <code> CDP_API_KEY_SECRET</code> to enable paid execution on Base.
      </p>
    </main>
  );
}
