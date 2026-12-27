# Krikbuzz Live

A mobile-first cricket match centre built with React, TypeScript, Tailwind CSS and Express.

[Open the live match centre](https://krikbuzz-live-bq9p.onrender.com) · [API health](https://krikbuzz-live-bq9p.onrender.com/api/health)

## Test logins

Visitors can watch, open the scorecard and ask questions without an account.
For a fan login, choose **Sign up**, use a unique email address and a password of
8–128 characters, then log out and sign back in with the same details. Use a
second account in an incognito window to check live chat and rankings. Individual
accounts keep each tester's predictions independent. Admin access is provisioned
privately as described in Step 3.

## Step 1 · Run the app

Use Node.js 24.12 or later. From the repository root, run the following commands.

```sh
npm ci
npm run dev
```

Open [the match centre](http://127.0.0.1:3000). You can watch the match without an AI key or a separate database installation. See Step 7 to enable chat posting and AI features.
To change the port or host, copy the settings from `.env.example` into your local `.env`. Never commit secrets.

## Follow a request

1. `client/main.tsx` renders the React component in `client/App.tsx`.
2. The browser requests `GET /api/matches/demo/snapshot`, then subscribes to `/ws` using the snapshot sequence.
3. `server/hub.ts` sends any missing deliveries before switching to live broadcasts. The separate `GET /api/health` check runs `SELECT 1` and returns `{"status":"ok"}` when available.
4. `server/main.ts` serves both the API and the UI on one port. Vite handles source files during development. Express serves the compiled `dist/` directory in production.

## Step 2 · Inspect the database

With the app running, open [the match list](http://127.0.0.1:3000/api/matches).
The server reads the India vs Australia fixture from PostgreSQL. The first delivery
changes the fixture from `scheduled` to `live` automatically.

When `DATABASE_URL` is empty, PGlite stores PostgreSQL data in `.data/postgres`.
Run one local server at a time. Stop it with Control+C. The data persists across restarts.
For a hosted deployment, set `DATABASE_URL` to the provider's TLS connection string in the
host's secret settings. The Node.js server shares up to five PostgreSQL connections.
Switching databases does not copy local data.

On startup, [database.ts](server/db/database.ts) runs [schema.sql](server/db/schema.sql)
in a transaction. The script creates missing tables and inserts the demo fixture only
if it is absent. See [the data model](ARCHITECTURE.md) for the key constraints.

### View local rows in the VS Code terminal

Run `npm run db` for table counts or `npm run db -- users` to see registered accounts.
Replace `users` with `sessions`, `matches`, `balls`, `predictions`, `summaries` or `chat` to inspect another table.
The command reads up to 25 rows from a temporary copy of the local PGlite directory and
deletes the copy afterwards. Password and session hashes are excluded. Run it again to refresh.
If the server is writing during the copy, the newest changes may be missing. For a consistent
view, stop the server with Control+C before inspecting. This command never connects to a hosted database.

## Step 3 · Accounts and permissions

Choose **Sign up** in the header. Enter a display name, email address and a password of
8–128 characters. Refresh the page to check session persistence. Select your name to
see your role and log out. Each public signup creates a fan account.

| Request | Inputs and result |
| --- | --- |
| `POST /api/auth/signup` | JSON with `name`, `email` and `password`. Returns a token and user (201). |
| `POST /api/auth/login` | JSON with `email` and `password`. Returns a new token and user (200). |
| `GET /api/auth/me` | Returns the signed-in user or 401. |
| `POST /api/auth/logout` | Revokes the current session (204). |
| `GET /api/admin/stats` | Returns the fan count for an admin. Guests receive 401 and fans receive 403. |

API clients send `Authorization: Bearer <token>` on protected requests. The web app uses
an HttpOnly session cookie. Set `COOKIE_SECURE=true` on HTTPS hosts, including when a proxy handles TLS.

To create an admin for local testing, set both `ADMIN_EMAIL` and `ADMIN_PASSWORD` privately in
`.env` with an unused email and a unique password. Restart the server and log in with those
credentials. Startup refuses to convert a fan or overwrite a different password. Removing these
settings later leaves the database account intact. No admin credentials ship with the repository.

## Step 4 · Follow the simulator

The server generates a delivery about every 2.5 seconds, even with no browser open.
Refresh [the match list](http://127.0.0.1:3000/api/matches) to see the latest `seq` and
`score`. Use `npm run db -- balls` in a second terminal for the latest 25 deliveries.

| Request | Result |
| --- | --- |
| `GET /api/matches` | The current scorecard, player stats, innings, chase target and last result. |
| `GET /api/matches/demo/balls?since=5` | A `balls` array with every delivery after sequence 5 in ascending order. |
| `POST /api/matches/demo/simulate` | One extra delivery and the updated scorecard. Requires an admin bearer token. |

The simulation uses illustrative lineups, weighted outcomes, one-run wides and no-balls,
and bowled dismissals. Only legal deliveries advance overs and the simulator's balls-faced
count. A no-ball grants a free hit. Five bowlers rotate through 20 overs. India bats first,
Australia chases, and a tie stands. The next delivery after a result starts a new game.
`score.lastResult` keeps the previous outcome available after the restart.

## Step 5 · Watch the live match

Open the match centre in two tabs. Scores, batter and bowler figures and the current over
update together. Choose **Full scorecard** to inspect all players and switch innings during
the chase. Filter the feed by boundaries or wickets. Each delivery immediately shows
the players and outcome. Hover over the sparkle on a generated line to see its provider.

The first page load retrieves up to 256 recent deliveries. The browser keeps the last score
visible when offline and automatically reconnects with its cursor. To inspect the protocol,
open Chrome DevTools → Network → WS and select the request to `/ws?matchId=demo&since=<seq>`.
Its Messages tab shows one JSON event per delivery. The development server also opens a
separate Vite hot-reload socket.

## Step 6 · Predictions and leaderboard

Log in and choose a runs range under the scoreboard. **Lock pick** saves one prediction
for the displayed team and over. **My picks** shows your last 20 predictions, actual runs,
and points. Guests can follow the public leaderboard. The top 100 players are ranked by
total points across the looping demo, with equal totals sharing a rank.

You can also pick one event to happen at least once in the same over. Choose **Wide**,
**No-ball**, **Free hit**, **Wicket**, **Four** or **Six**. Tap the selected event again to
clear it. Both selections lock together. **My picks** shows the event result separately
from the runs score. Only the runs range earns leaderboard points.

- An exact range earns 10 points, an adjacent range earns 3 and the opposite extreme earns 0.
- The first delivery locks the over, including a wide or no-ball. All extras count.
- A chase or all-out finish settles a shortened over using the runs actually scored.
  A future over that never starts is void and excluded from totals.

Read `nextOver` from `GET /api/matches` for the active innings and over numbers.
Send them to `POST /api/matches/demo/predictions` with a bearer token and JSON such as
`{"innings":1,"over":2,"bucket":"6-10"}`. The accepted ranges are `0-5`, `6-10` and `11+`.
Late and duplicate submissions return 409. Use `GET /api/matches/demo/predictions` with the
same authentication for personal history or `GET /api/matches/demo/leaderboard` for rankings.
The optional JSON field `event` accepts `wide`, `no-ball`, `free-hit`, `wicket`, `four` or `six`.
The returned `eventHit` is true for a hit, false for a miss and null for a pending, void or omitted event.
Run `npm run db -- predictions` to view the local records.

## Step 7 · Fan chat

Open **Fan chat** below the scorecard in two browser windows. Guests can read the
latest 50 messages. Log in to send a message of up to 280 characters. Reload the
second window to check persistence. Inspect local rows with `npm run db -- chat`.

**Local moderation on macOS or Linux.** With Ollama installed, run `npm run ai:local`
in a separate terminal. It serves models from the ignored `.data/models` directory
on 127.0.0.1 port 11439. On a fresh checkout, download the model once from another
terminal with `OLLAMA_HOST=127.0.0.1:11439 ollama pull qwen2.5:0.5b`. Keep Ollama
running alongside `npm run dev`. Stop each process with Control+C.

**Automatic fallback.** Set `AI_PROVIDER=auto` in your server environment. Add
`GEMINI_API_KEY` and [create a Groq key](https://console.groq.com/keys) for
`GROQ_API_KEY`. Restart the server after editing `.env`. Keys stay on the backend.
The server skips missing keys and tries Gemini, Groq and Ollama in order. Only the
submitted chat text goes to the moderation provider. For local-only processing
choose `AI_PROVIDER=ollama`. If every provider fails, chat stays readable and
posting returns 503. See the [Gemini API](https://ai.google.dev/api/generate-content),
[Groq API](https://console.groq.com/docs/api-reference) and
[Ollama chat API](https://docs.ollama.com/api/chat) for provider details.

| Request | Result |
| --- | --- |
| `GET /api/matches/demo/chat` | Latest 50 messages in ascending ID order. |
| `POST /api/matches/demo/chat` | Send `{"text":"What a six!"}` with a bearer token. Returns 201 and the saved message. |
| `/ws?matchId=demo&since=0` | Each accepted message arrives as `{"type":"chat","message":{...}}` alongside the ball stream. |

Abusive messages receive 422. A sixth accepted post within a rolling 10-second
window would exceed the limit, so the server returns 429. Limits apply per fan
per match. Like any classifier, a small local model can miss abuse or flag harmless text.

## Step 8 · Commentary, questions and innings recaps

Start the model as described in Step 7 and run `npm run dev`. The same provider settings
apply to all four AI tasks. To check Groq locally, set `GEMINI_RPM=0` for that
server process with `AI_PROVIDER=auto` and a valid Groq key. Look for the provider
under the answer. Remove the override to restore Gemini as the first choice.

- **Ball by ball** updates the score first. Gemini, Groq or Ollama writes a short line using
  only that delivery's data. Use `npm run db -- balls` to inspect the saved text and provider.
- **Ask the match** is public. Select a suggestion or type a question such as “Who is the
  top scorer?”, “How many sixes has Kohli hit?”, “What happened in the last over?” or
  “Who is on strike?”. The number under each answer identifies the last delivery included.
  A match-wide top scorer includes both innings during a chase. Add “in this innings”
  to restrict the comparison. Ties include every leader. The model writes the answer
  using facts from the simulator's stored scorecard and delivery history.
- **Last innings** appears after an innings finishes. Its three highlights cover batting,
  bowling and the target or result. Run `npm run db -- summaries` to see stored recaps.

Send JSON such as `{"question":"Who has taken the most wickets?"}` to
`POST /api/matches/demo/ask`. The response includes `answer`, `seq`, `provider`, `refused` and `ai`. Unknown
matches return 404. Empty questions and questions longer than 240 characters return 400.
The question handler recognizes a limited English cricket vocabulary. It may decline
unfamiliar phrasing. Questions about future outcomes, weather or outside records receive
a model-written refusal. The server sends the question and the relevant facts to the
provider. Avoid including personal information in questions.

The server checks generated figures against the scorecard. If no provider returns
acceptable text, the score and delivery records keep updating, the missing commentary
or recap stays absent, and questions return HTTP 503 with a retry message. On reconnect,
`GET /api/matches/demo/insights` restores recent commentary and the latest recap.
The demo keeps scoring when nobody is connected. Cloud commentary, recaps and
recovery wait for a live viewer. The first live batch can include the last five
recent idle balls. Then six deliveries share one cloud request, typically four
requests per minute. The first ball in a full batch waits about 12.5 seconds plus
generation time. Scores appear immediately. Each line is checked independently.
The server can reuse a verified answer for 30 seconds only if the match, innings,
question and newly retrieved facts still match. It never substitutes scripted text.
Recaps, questions, moderation and retries also consume quota. Compare the expected
traffic with the [Groq limits for your account](https://console.groq.com/settings/limits).
See Step 10 to cap usage.

## Step 9 · Install, offline mode, voice and wicket alerts

For an offline reload, stop the development server and run the production build.

```sh
npm run build
npm start
```

Open [the match centre](http://127.0.0.1:3000) online and wait for a few deliveries.
Use the same browser and address throughout these checks. Hosted deployments need HTTPS.

1. **Install.** Select **Install Krikbuzz Live** at the bottom of the page. Follow the
   browser prompt or instructions. The browser decides whether installation is available.
   See the [PWA installation guide](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable).
2. **Offline scorecard.** Switch Chrome DevTools → Network to Offline, then reload normally.
   The latest saved score, last delivery time, full scorecard and recent balls remain visible.
   Reconnect to resume live updates. The development worker skips caching Vite source files.
3. **Ask by voice.** In a browser with [speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition),
   tap the microphone in **Ask the match** and say “Who is the top scorer?”. The final
   transcript is sent automatically. The browser may send audio to its speech service.
   Krikbuzz receives only the text. Use **Read aloud** to speak an answer where supported.
   Typed questions remain available without microphone permission.
4. **Wicket alerts.** Log in, tap the scoreboard bell, choose **Notify me this game** and
   allow notifications. Leave the tab to check background delivery. Click the notification
   to return to the match. Alerts belong to this device and stop at the result, including
   if you log out earlier. To stop sooner, use the bell and **Turn off alerts**.
   Browser and OS settings affect delivery. See [Web Push subscriptions](https://developer.mozilla.org/en-US/docs/Web/API/PushManager/subscribe).

Local file-backed PostgreSQL generates development keys in ignored `.data/web-push.json`.
With hosted PostgreSQL, generate a stable key pair once using
`npx web-push generate-vapid-keys` in a private terminal. Store `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` and an HTTPS contact URL or mailto address for `VAPID_SUBJECT` in
the host's secrets. Never commit the private key. The hosted app disables alerts if
keys are absent. The [web-push library](https://github.com/web-push-libs/web-push)
handles payload encryption and signing.

## Step 10 · Production settings and reliability

Use one continuously running Node.js web process with HTTPS, WebSocket upgrades at
`/ws` and persistent PostgreSQL. Set the build command to `npm ci --include=dev && npm run build`,
the start command to `npm run start:hosted` and the health path to `/api/health`.
The hosted command reads the host environment directly, binds to `0.0.0.0` by default,
uses the supplied `PORT` and sets Secure cookies. For a local production preview use
`npm run build && npm start` instead.

| Host setting | Configuration |
| --- | --- |
| `DATABASE_URL` | Required. Use the TLS connection URL from the PostgreSQL host. |
| `AI_PROVIDER`, `GEMINI_API_KEY` | Use `auto` and the server-side key for Gemini. |
| `GROQ_API_KEY`, `GROQ_MODEL` | Optional second cloud provider. The default is `openai/gpt-oss-20b`. The host can use Groq alone if Gemini is unconfigured. |
| `OLLAMA_URL`, `OLLAMA_MODEL` | Hosted mode skips Ollama unless a URL is set. Use a private endpoint reachable from the host. For local-model-only hosting, set `AI_PROVIDER=ollama` and supply the endpoint. |
| `GEMINI_RPM`, `GEMINI_DAILY_LIMIT` | Defaults to 10 calls per rolling minute and 500 per UTC day. Zero skips Gemini. |
| `GROQ_RPM`, `GROQ_DAILY_LIMIT` | Both models share a 10 calls/minute cap. Daily cap optional. Zero skips Groq. |
| `GROQ_120B_FALLBACK` | With the default 20B model, try Groq GPT-OSS 120B on throttling or low allowance. Set to `false` to disable. |
| `GEMINI_INTERACTIVE_RESERVE`, `GROQ_INTERACTIVE_RESERVE` | Reserve 40 and 10 daily calls respectively for Q&A and moderation, capped at 20% of a configured daily cap. Groq also checks each model's remaining allowance against its full reserve. Zero disables that reserve. |
| `TRUST_PROXY_HOPS` | Defaults to 0. Set to 1 only behind exactly one trusted proxy that sets the client IP and prevents direct access. Use the actual fixed proxy count on other hosts. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | See Step 9 for hosted push notifications. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Optional private credentials for first-time admin provisioning. |

Background work stops using each cloud provider after 60% of its rolling
minute cap (rounded up). Interactive tasks can use the remaining capacity.
Each Groq model has its own cooldown. If a model reports low daily allowance,
the server checks for replenishment on interactive responses or after 15 minutes.
If all capacity is exhausted, some commentary may be delayed or missing.

The caps are shared across AI tasks in one process and reset on restart. Configure
provider-side spending limits separately. On HTTP 429 the server respects the affected
provider's retry delay. The laptop's loopback address only works on the laptop.
If all providers are unavailable, the server
keeps scoring and can retry missing commentary twice. A safety block ends generation.

Per client IP, signup allows 12 attempts per minute, login allows 15 failed attempts,
and questions and manual deliveries each allow 30 requests. A limit returns HTTP 429
with Retry-After. The separate chat limit remains five accepted messages per fan per
match in ten seconds. The public health check tests database access. Verify AI output,
sign-in and WebSocket replay separately on the live URL.

## Step 11 · Deploy from GitHub

The [Render blueprint](render.yaml) describes one free Node web service. Use a
persistent PostgreSQL database in the same region when possible. Supply the
database connection URL and AI and push credentials as private environment
variables in the hosting dashboard. Never commit the values. The server applies
the schema on first startup. The app, API and WebSockets share the same origin.
In auto mode the score, replay and predictions can start with only the database.
Without a configured model, chat posting and questions return 503 and the feed
shows recorded outcomes without generated prose.

After deployment, open `/api/health` on the public domain. Confirm the score moves,
then run `TEST_URL=https://your-service.example npm run test:live` against that
domain. Repeat the browser check in a fresh incognito window. A free instance can
sleep between visits. The first request after a sleep can take longer than the
normal health or browser test timeout.

## Verify changes

- `npm test` checks scoring rules, the API contract, permissions, rollback, restart and ordered history in isolated databases.
- `npm run test:browser` checks screen sizes, scorecard controls, offline recovery and keyboard retry with Google Chrome. Start the server first. Set `TEST_URL` to target a different address.
- `npm run test:live` connects 50 clients to the running server, checks three consecutive live deliveries per client, then disconnects one client and verifies replay. The timing check compares database timestamps with the test machine's clock, so use synchronized clocks. Set `TEST_URL` to test your own deployment.
- For browser tests that create a temporary account, start a separate server with
  `DATABASE_URL='' PGLITE_DIR='memory://' PORT=37172 npm run dev`. In another terminal, run
  `TEST_AUTH=1 TEST_URL=http://127.0.0.1:37172 npm run test:browser`. Stop the test server with Control+C.
- Include `TEST_PICKS=1` alongside `TEST_AUTH=1` to verify a saved prediction and a live
  leaderboard update in a separate browser session. Use a fresh test server for this check.
- Include `TEST_CHAT=1` alongside `TEST_AUTH=1` on a fresh test server to verify live chat,
  moderation and reconnect history. This check needs a running moderation provider.
- Use `TEST_INSIGHTS=1 npm run test:browser` with a working model to check commentary,
  questions, refusal and reload in Chrome. API tests use isolated model responses.
- `npm run build` type-checks the project and creates the production frontend.
- `npm run test:devices` checks the built app in Chrome using an isolated database. It verifies
  the manifest, offline reload, reconnection, voice controls and notification handling.
  Speech, subscription and OS notification interfaces are simulated. Test actual microphone
  input and background delivery separately on a supported device.
- `npm start` serves that build. Stop the development server first if using the same port.

## Feature status

The match centre supports accounts, the simulator, a live scoreboard, scorecards, delivery
history, single-server WebSocket replay, prediction scoring, live rankings and moderated fan chat.
It also includes model-written commentary, match answers and three-highlight innings recaps.
Production builds include an installable app, offline scorecard, voice questions, read-aloud
answers and opt-in Web Push alerts. Admin controls are available through the API.
Multi-server broadcasting is pending.

## AI usage log

- Step 1. Codex assisted with project scaffolding, the match centre empty state, the health endpoint, tests and documentation.
- Step 2. Codex assisted with PostgreSQL setup, schema design, match listing and persistence tests.
- Step 3. Codex assisted with authentication, account forms, session handling, role checks and tests.
- Step 4. Codex assisted with scoring, automatic deliveries, match history, access checks and replay tests.
- Step 5. Codex assisted with WebSocket broadcasts, reconnect handling, responsive scorecards and load tests.
- Step 6. Codex assisted with prediction locking, scoring, leaderboard updates and multi-browser tests.
- Step 6 extension. Codex added optional event picks, settlement and tests for free hits and no-balls.
- Step 7. Codex assisted with match chat, rate limiting, Gemini and Ollama moderation, and chat tests.
- Step 8. Codex assisted with model-written commentary, scorecard retrieval, statistical checks, innings summaries and provider failure tests.
- Step 9. Codex assisted with offline scorecard storage, service worker caching, Web Push, voice controls, browser tests and documentation.
- Step 10. Codex assisted with idle commentary batching, quota controls, persistent retries, request limits, hosted startup and production tests.
- Step 10 extension. Codex assisted with Groq fallback, per-provider quotas, commentary grouping, the provider migration and verification.
- Step 11. Codex assisted with repository checks, a clean build from GitHub and the free web service configuration.
- Step 12. Codex assisted with viewer-aware batching, Groq model fallback, question caching and regression tests.
