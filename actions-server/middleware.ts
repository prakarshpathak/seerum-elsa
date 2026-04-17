import { NextRequest, NextResponse } from "next/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentProxy, x402ResourceServer } from "@x402/next";

type Caip2Network = `${string}:${string}`;

const x402PayTo = process.env.X402_PAY_TO;
const x402Price = process.env.X402_PRICE || "$0.01";
const x402Network = (process.env.X402_NETWORK || "eip155:8453") as Caip2Network;
const facilitatorUrl =
  process.env.X402_FACILITATOR_URL ||
  "https://api.cdp.coinbase.com/platform/v2/x402";

const server = x402PayTo
  ? new x402ResourceServer(
      new HTTPFacilitatorClient({
        url: facilitatorUrl,
      })
    ).register(x402Network, new ExactEvmScheme())
  : null;

const x402Middleware = x402PayTo && server
  ? paymentProxy(
      {
        "POST /api/actions/trade/:marketId": {
          accepts: [
            {
              scheme: "exact",
              price: x402Price,
              network: x402Network,
              payTo: x402PayTo,
            },
          ],
          description:
            "Submit a paid trade execution request for a prediction market order.",
          mimeType: "application/json",
        },
      },
      server
    )
  : null;

export function middleware(request: NextRequest) {
  if (!x402Middleware) {
    return NextResponse.next();
  }

  return x402Middleware(request);
}

export const config = {
  matcher: ["/api/actions/trade/:path*"],
};
