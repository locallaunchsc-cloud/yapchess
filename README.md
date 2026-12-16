# YapChess

Random voice-chat chess. Mic on, a stranger across the board, and you talk while you play. No accounts. The default queue is still random — a 2000 can play a 400. Optional skill matching and private rooms are free, and both go through the single check in `src/shared/plus.ts` so they can sit behind YapChess+ later.

The name, tagline, TikTok (@hoodchess), Threads (@hoodchessiq), and book link live in [`src/shared/brand.ts`](src/shared/brand.ts). Change them there and the footer follows.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. The API and the board are one app: Vite on 5173 proxies Socket.IO to the server on 8787.

Production is one process:

```bash
npm run build
npm start
```

That serves the built client and the game server on `PORT` (default 8787). Health check: `GET /health`.

```bash
docker compose up --build
```

## Checks

```bash
npm test          # rules, perft, matchmaking, reconnect
npm run test:e2e  # Chromium and WebKit, two browsers, fake mics
npm run test:load # dozens of bots queue, play, and skip
npm run typecheck
```

The browser tests download Playwright once:

```bash
npx playwright install chromium webkit
npx playwright install-deps webkit
```

WebKit needs the system libraries from `install-deps`, including GStreamer. Without an audio sink it can crash when a game starts.

## What the server decides

- Every move is checked. Illegal and out-of-turn moves are rejected and do not change the board. Each accepted move gets a ply number and is broadcast with the resulting FEN. The client acks it, retries the same move id if the ack is lost, and asks for a full snapshot when its ply or FEN falls behind (on reconnect, when the tab is focused, and every few seconds during a game).
- The clock is the server's clock. A dropped player pauses it. Moves wait until both people are back.
- Reconnect grace is 25 seconds (`RECONNECT_GRACE_MS`). Refreshing the tab resumes the same game, board, clock, and voice. If they don't return, the other player wins. If both stay gone, the game is abandoned.
- Matchmaking is synchronous. Same time control first (1, 3, 5, or 10 minutes, all +0). After `FLEX_WAIT_MS` (8 seconds) a waiter can meet a different clock, and the game uses the shorter one.
- Skill matching is off unless a player opts in and types a rating plus a min and max. Opted-in players only meet other opted-in players, and only when each rating is inside the other's range. They never enter the random pool. The setting stays in localStorage. The waiting screen can switch back to random in one tap.
- Invite a friend opens a room with a link. The code stays up for a rematch and for the next person once someone leaves. It expires when the host is gone.
- After a game, Review steps through the moves with a Stockfish eval bar, a best-move arrow, and blunder, mistake, or great labels. The engine loads only when Review is opened.
- Clips records about the last 30 seconds of the board and both voices on this device. The Clip it button stays on screen during a game. Turning it on shows "Clips on" to both players, then a confirmation with download and share. Browsers without canvas capture, including older iOS Safari, still show the button and explain why a clip can't be saved. A device gets `FREE_CLIPS` (2) free saves, counted in localStorage against the anonymous device id and mirrored on the server. The button reads "Clip it · 2 free left". The second free clip says that was the last one. After that, the button opens YapChess+. YapChess+ is unlimited.
- `/stats` is a private page. Set `STATS_TOKEN` on the server, open `/stats`, and enter that token. The page shows games, unique players (a daily hash of a random browser id), average length, next-day return, and how often skill matching, rooms, clips, and review are used. It does not store names or the raw id. The same page creates creator codes and downloads a CSV. A link like `/?ref=QUEEN` is stored in the browser (`yapchess-ref` in localStorage and a cookie) and counted once per browser per day. The raw id is not stored. YapChess+ is a $5 monthly Stripe subscription in test mode until the live keys are swapped. Checkout metadata includes the creator `ref` when the browser has one, plus `commission_rate` (default `CREATOR_COMMISSION_RATE` of 0.5, override with the env var), `commission_recurring`, and `commission_basis=gross`. Earnings on `/stats` and in the CSV are that rate times the gross amount of each paid invoice. Set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID`, and `STRIPE_WEBHOOK_SECRET` on the server. `STRIPE_PUBLISHABLE_KEY` is stored for later and is not sent to the browser. Leave `PLUS_OPEN` unset in production. After payment, the success page shows a restore code (also the subscription description in the Customer Portal). Enter it on another browser to unlock YapChess+ there. Cancel from the portal at the end of the paid period. Stripe is the source of truth: the entitlement id lives on the Customer and Subscription, and the browser keeps a signed httpOnly cookie. The counts live in memory and in `data/stats.json` and `data/creators.json` on that machine, so a new deploy or a free-tier restart clears them. A persistent disk mounted at `data/` would keep the files; that is optional and not required to run the app.
- Next resigns the game, blocks that opponent for the session, and queues again. More than 5 skips in a minute is refused and does not end the game.
- Reports are written to the logs and block a rematch for the session. There is no public report inbox.

## Voice

Voice is peer-to-peer. The server only forwards signaling. Google STUN is on by default, which is enough for many laptops. Phones on carrier NAT usually need TURN.

Preferred: a Metered credential minted when two players are matched and deleted when that game ends (resign, checkmate, timeout, disconnect, next stranger, or abort). It also expires after three hours if the delete call does not get through. Both browsers get that username and password in the match payload, with Google STUN and Metered's global TURN addresses. `/config.json` stays STUN-only.

```bash
METERED_DOMAIN=yourapp.metered.live
METERED_SECRET_KEY=
```

Do not commit the secret. A new Metered credential can take up to a couple of minutes to propagate, so a relay candidate may not appear for the first minute or two of a game. The game still starts immediately.

If `METERED_DOMAIN` or `METERED_SECRET_KEY` is unset, or Metered does not answer within about three seconds, the match uses the static TURN account below when those three are set. That fallback is only inside the match payload. Matching still happens if both are missing.

```bash
TURN_URLS=turn:your-turn-host:3478?transport=udp,turn:your-turn-host:3478?transport=tcp
TURN_USERNAME=
TURN_CREDENTIAL=
```

Without TURN the game still plays. The board shows Connecting, Live, Listen only, or Failed, and Retry voice does an ICE restart. A mic denial can fall back to listen-only.

`PUBLIC_URL` should be the https origin players actually open, for example `https://yapchess.example.com`. Invite links and the Open Graph image use it. Browsers only expose the microphone on https (or localhost).

TURN bandwidth is the cost that grows if the app gets popular. The chess server itself only sees moves and signaling.

## Deploy

Any host that runs a single long-lived Node process and supports WebSockets works. Serverless platforms that freeze the process will drop games.

Fly.io: `fly launch --no-deploy` then `fly secrets set PUBLIC_URL=https://your-app.fly.dev METERED_DOMAIN=yourapp.metered.live METERED_SECRET_KEY=...` and `fly deploy`. `fly.toml` keeps a machine awake. Confirm `PORT` is what Fly injects (it is) and the health check path is `/health`.

Render: the `render.yaml` blueprint uses the Dockerfile. Set `PUBLIC_URL`, `METERED_DOMAIN`, and `METERED_SECRET_KEY` in the dashboard. The static `TURN_*` variables are the fallback. Use a plan that does not spin the service down while people are playing.

Railway: point it at the Dockerfile, set the same variables, and give the service a public https domain.

Then open `/health` and confirm `ok: true`. `turnMode` is `metered`, `static`, or `none`. `turn: true` means one of those TURN paths is configured. Neither field includes a secret.

## Environment

See [`.env.example`](.env.example).

| Variable | Purpose |
| --- | --- |
| `PORT` / `HOST` | Listen address. Hosts that inject `PORT` override the default. |
| `PUBLIC_URL` | Absolute origin for invites and social previews. |
| `RECONNECT_GRACE_MS` | How long a dropped player can rejoin the same game. |
| `FLEX_WAIT_MS` | How long to wait for the same time control before matching any. |
| `SKIP_LIMIT` / `SKIP_WINDOW_MS` | Next rate limit. |
| `SESSION_IDLE_MS` | When to forget a disconnected lobby session. |
| `MAX_PER_IP` | Socket cap per IP so one NAT can't fill the process. |
| `STUN_URLS` | Public STUN. Defaults to Google. |
| `METERED_DOMAIN` / `METERED_SECRET_KEY` | Per-game TURN credentials. The secret never leaves the server. |
| `TURN_URLS` / `TURN_USERNAME` / `TURN_CREDENTIAL` | Fallback TURN, sent only to the two players in a match. |
| `ENABLE_TEST_HOOKS` | Leave off. Enables `/debug/invariants` and a test-only board position hook. |

Logs are JSON lines on stdout: `ts`, `level`, `msg`, and the fields for that event.
