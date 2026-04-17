# Priced by SeerumAI — Codebase Documentation

## What This Project Does

**Priced** is a Chrome extension that watches your X (Twitter) feed in real-time, detects tweets about real-world events, and injects trading cards directly into the feed showing live prediction market prices from [Jupiter](https://jup.ag) (a Solana-based prediction market). Users can trade YES/NO positions with one click via Solana Blinks — no leaving Twitter.

**Example:** You scroll past a tweet saying *"Scottie Scheffler just won the Masters!"* — a card appears below it showing the current YES/NO odds on the Jupiter market for that event, with a buy button.

---

## Architecture Overview

```
[X.com Feed]
     ↓  MutationObserver detects tweets
[Chrome Extension]
     ↓  POSTs batches of tweet text
[Python Backend (FastAPI)]
     ↓  Embeds tweets → cosine match → rerank → returns markets
[Chrome Extension]
     ↓  Injects market card HTML into the DOM
[User clicks trade]
     ↓  Opens Solana Blink URL
[Actions Server (Next.js)]
     ↓  Proxies order to Jupiter API
[User signs tx in wallet]
     ↓
[Jupiter fills order]
```

---

## Project Structure

```
priced-master/
├── extension/          # Chrome Extension (TypeScript + esbuild)
├── server/             # Matching backend (Python + FastAPI)
├── actions-server/     # Solana Blinks server (Next.js)
├── scripts/            # Data ingestion pipeline (TypeScript)
├── data/               # Shared JSON/market data
├── tests/              # Tweet test suite
├── docs/               # Architecture docs
└── ecosystem.config.cjs # PM2 deployment config
```

---

## Component 1: Chrome Extension (`extension/`)

### What it does
Runs on `x.com` and `twitter.com`. Detects new tweets as you scroll, batches them, sends to the backend, and renders market cards in the feed.

### Key files

| File | Purpose |
|------|---------|
| `src/content/index.ts` | Entry point — checks access code, activates the observer |
| `src/content/tweet-observer.ts` | Watches the DOM for new tweets via `MutationObserver` |
| `src/content/market-bar.ts` | Renders market price cards into the DOM |
| `src/matching/batch-queue.ts` | Queues tweets, prioritizes visible ones, flushes to API |
| `src/matching/api-client.ts` | HTTP client for `/match` and `/prices` endpoints |
| `src/popup.ts` | Extension popup: access code form + stats dashboard |
| `src/config.ts` | Constants: API URL, thresholds, batch sizes |
| `src/types.ts` | TypeScript interfaces |

### Tweet detection flow

1. `MutationObserver` fires on any DOM change inside `document.body`
2. Finds `article[data-testid="tweet"]` elements with text nodes
3. Strips URLs, hashes the text for deduplication
4. Adds to `BatchQueue`

### Batch queue logic

- Flushes when queue reaches **10 tweets** or when scroll pauses for **500ms**
- Drops invisible tweets older than **5 seconds** (tracked via `IntersectionObserver` at 30% threshold)
- Sends up to **15 tweets** per API call

### Market card rendering (`market-bar.ts`)

- Supports **binary markets** (single YES/NO) and **multi-outcome markets**
- Shows live prices (e.g., "YES 73¢ | NO 27¢")
- Generates Solana Blink URLs pointing to the Actions Server
- Refreshes prices on expand with a **10-second debounce**

### Access code system

- User enters invite code in popup
- Extension POSTs to `/validate-access`, stores result in `chrome.storage.local` with a **24-hour TTL**
- On page load, checks cached code before re-validating

---

## Component 2: Python Backend (`server/`)

### What it does
Receives batches of tweet text, embeds them, matches against ~1,300 Jupiter prediction market events using a two-stage AI pipeline, and returns the best matching markets with live prices.

### Key files

| File | Purpose |
|------|---------|
| `main.py` | FastAPI app, all HTTP endpoints |
| `embedder.py` | ONNX-based BGE text embeddings |
| `matcher.py` | Two-stage cosine + reranker matching |
| `reranker.py` | ONNX cross-encoder reranker |
| `access_db.py` | SQLite access code validation |

### API endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/match` | POST | Match batch of tweets → return markets |
| `/prices` | POST | Fetch live prices for market IDs |
| `/market/{marketId}` | GET | Single market details |
| `/validate-access` | POST | Check invite code |
| `/health` | GET | Status + model info |
| `/reload` | POST | Hot-reload market data (no restart) |

### Two-stage matching pipeline (`matcher.py`)

**Stage 1 — Cosine similarity (fast, loose)**
- Embed tweet with BGE → 768-dimension unit vector
- Dot-product against all ~395 pre-computed event embeddings
- Gate: discard anything below **0.65 cosine score**
- Take top 50 candidates

**Stage 2 — Reranker (slow, accurate)**
- Filter top 50 to only **viable markets** (open status, price between 3¢–97¢, not expired)
- Run top 8 through the GTE cross-encoder ONNX model
- Threshold: **0.83 rerank score** required to confirm match
- Safety check: cosine must also be **≥ 0.72** (prevents reranker from hallucinating)

**Output:** Up to 6 markets sorted by distance from 50¢ (most uncertain = most interesting)

**Fallback:** If the reranker model isn't loaded, cosine-only matching with a stricter **0.75** threshold.

### Embedding model (`embedder.py`)

- Model: `BAAI/bge-base-en-v1.5` (ONNX, ~200MB, auto-downloads)
- Runtime: ONNX Runtime — no PyTorch, no GPU needed
- Max tokens: 128 (sufficient for tweets)
- Output: L2-normalized 768-dim vectors

### Reranker model (`reranker.py`)

- Model: `Alibaba-NLP/gte-reranker-modernbert-base` (ONNX)
- Takes (tweet, event description) pairs, scores them 0–1
- Cross-encoder: sees both texts together, higher quality than cosine alone
- Gracefully degrades if model fails to load

---

## Component 3: Solana Blinks Server (`actions-server/`)

### What it does
Implements the [Solana Actions protocol](https://solana.com/docs/advanced/actions) so users can trade directly from X using their Solana wallet. Completely stateless — just proxies orders to Jupiter.

### Key file: `src/app/api/actions/trade/[marketId]/route.ts`

| HTTP method | What it does |
|-------------|-------------|
| `GET /api/actions/trade/{marketId}` | Returns action metadata (title, buttons, icon) |
| `POST /api/actions/trade/{marketId}?amount=2000000&side=yes` | Creates order on Jupiter, returns base64 tx for user to sign |

### Trade flow

1. Extension renders a Blink URL like: `https://dial.to/?action=solana-action:https://api.seerum.ai/api/actions/trade/MARKET_ID`
2. User clicks → `dial.to` resolves the Blink
3. User sees YES/NO buttons with amounts
4. User clicks → wallet prompts for signature
5. Signed tx sent to Jupiter → order filled by keepers

**Default trade size:** $2 USDC. Users can customize.
**USDC mint:** `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`

---

## Component 4: Data Pipeline (`scripts/`)

### What it does
Fetches all prediction markets from Jupiter's API daily, filters them, generates event descriptions, and pre-computes embeddings for the backend.

### Key scripts

| Script | Purpose |
|--------|---------|
| `ingest-jupiter.ts` | Paginate Jupiter API, filter markets (open + $5K+ volume), write JSON |
| `build-event-descriptions.ts` | Enrich event metadata with keywords and aliases |
| `build-matching-index.ts` | Build matching index for the extension's local lookup |
| `server/scripts/generate_embeddings.py` | Embed all event descriptions → `.npy` matrix |

### Daily sync (`npm run sync`)
Runs at **6 AM UTC** via PM2 cron:
1. Ingest Jupiter → update `markets-snapshot.json`, `event-tickers.json`, `embedding-texts.json`
2. Generate embeddings → update `event-embeddings.npy`
3. POST `/reload` to backend → hot-reload with zero downtime

---

## Key Numbers & Thresholds

| Parameter | Value | What it controls |
|-----------|-------|-----------------|
| Events tracked | 1,300+ | Total Jupiter markets |
| Events with embeddings | 395 | Active, liquid events |
| Embedding dimensions | 768 | BGE model output size |
| Batch size (flush trigger) | 10 | Tweets before queue flushes |
| Scroll debounce | 500ms | Pause after scrolling before flush |
| Tweet max age (invisible) | 5 seconds | Drop invisible old tweets |
| Viewport threshold | 30% | Minimum visible area to count as "seen" |
| Cosine gate | 0.65 | Rough initial filter |
| Cosine scan | Top 50 | Candidate events inspected |
| Rerank top N | 8 | Viable candidates for cross-encoder |
| Rerank threshold | 0.83 | Final match confidence (strict) |
| Min cosine (safety) | 0.72 | Ensures cosine + rerank both agree |
| Cosine-only fallback | 0.75 | When reranker unavailable |
| Price floor | 3¢ | Filters near-certain NO markets |
| Price ceiling | 97¢ | Filters near-certain YES markets |
| Max markets shown | 6 | Per matched event |
| Access code TTL | 24 hours | Local storage validity |
| Price refresh debounce | 10 seconds | Between live price refreshes |

---

## Deployment

**PM2 processes** (`ecosystem.config.cjs`):

| Process | Tech | Port |
|---------|------|------|
| `actions-server` | Next.js | 3000 |
| `python-backend` | FastAPI (uvicorn) | 8000 |
| `jupiter-sync-cron` | Node.js cron | — |

**Environment variables:**
- `JUP_API_KEY` — Jupiter API key
- `ADMIN_PASSWORD` — Admin dashboard
- `BACKEND_URL` — Backend base URL (used by Actions server)
- `PORT` — Actions server port (Railway injects this)

---

## Security Notes

- **Private keys** are never touched — wallet signing is fully client-side via Blinks
- **Access codes** are validated server-side; locally cached for 24h only
- **Extension permissions** are minimal: only `storage` + host permission to `api.seerum.ai`
- **No telemetry** — match stats are local only
- **CORS** is currently wide-open (`"*"`) — should be locked to the frontend domain before public launch
- **Admin panel** is password-protected → Bearer token

---

## Where to Look When Changing Things

| You want to change... | Look in |
|----------------------|---------|
| How tweets are detected | `extension/src/content/tweet-observer.ts` |
| How market cards look | `extension/src/content/market-bar.ts` + `extension/styles/market-bar.css` |
| Batch/flush behavior | `extension/src/matching/batch-queue.ts` |
| API URLs and thresholds | `extension/src/config.ts` |
| Matching algorithm | `server/matcher.py` |
| Embedding model | `server/embedder.py` |
| Trade execution | `actions-server/src/app/api/actions/trade/[marketId]/route.ts` |
| Market data ingestion | `scripts/ingest-jupiter.ts` |
| Access code management | `server/access_db.py` + `server/main.py` |
