# Krikbuzz Live architecture

## Request path

```mermaid
flowchart LR
  Browser[React] -->|Initial snapshot| API[Express]
  Client[API client] -->|Match list and delivery history| API
  API -->|Admin delivery| Sim[Simulator]
  Timer[2.5 second timer] --> Sim
  Sim --> DB
  Sim -->|Committed delivery| Hub[WebSocket hub]
  Hub -->|Ordered balls| Browser
  Sim -->|Committed wickets| Alerts[Web Push sender]
  Alerts -->|Encrypted alert| Push[Browser push service]
  Push --> Worker[Service worker]
  Worker -->|Notification click| Browser
  Hub -->|Replay| DB
  API -->|Chat text or question and verified facts| Model[Gemini, Groq or Ollama]
  Sim -->|After broadcast| Insights[Commentary and recaps]
  Insights --> Model
  Insights --> DB
  Insights -->|Saved commentary or summary| Hub
  API -->|Committed chat message| Hub
  API --> DB[Database adapter]
  DB -->|Local| PGlite[(PGlite)]
  DB -->|DATABASE_URL supplied| PG[(Hosted PostgreSQL)]
```

The server opens one database before accepting requests. The embedded database keeps local setup simple.
Hosted PostgreSQL lets multiple processes share a single source of match data.

## Data model

| Table | What it stores | Key rule |
| --- | --- | --- |
| users | Identity, password hash and role | Emails are unique ignoring case. Accounts default to fan. |
| sessions | Token hashes and expiry times | Each session belongs to one user. |
| matches | Fixture, current scorecard and latest sequence | Restarting the server preserves the existing demo row. |
| balls | Compact delivery history and commentary | Each sequence number is unique within its match. |
| predictions | A fan's selected bucket and eventual points | The same fan cannot enter twice for the same match, innings and over. |
| innings_summaries | Three highlights, team, score and AI status | One recap per match and innings. |
| wicket_alerts | Browser subscription, fan and game number | A push endpoint has at most one active registration. |
| chat | Messages, senders and timestamps | Indexes support per-match history and recent posts by a fan. |

## Authentication and authorization

1. The public signup route reads only the name, email and password. PostgreSQL supplies
   the default fan role. The server provisions an admin separately from its environment.
2. The server derives a password hash using asynchronous scrypt and a fresh salt. A signup
   transaction saves the new account and its first session together.
3. Signup and login generate a random 32-byte bearer token. Only its SHA-256 digest and a
   seven-day expiry are stored with the user ID. The web client uses an HttpOnly,
   SameSite=Strict cookie scoped to `/api` and supplies `X-Krikbuzz: web` on mutations.
4. Protected routes look up the session and current user role on every request. This costs
   a database lookup and allows immediate revocation. A supplied Authorization header
   takes priority over the cookie. Logout deletes only that session.
5. Startup and hourly maintenance use the expiry index to remove up to 1,000 expired
   sessions at a time. Request limits for signup, login, questions and manual deliveries
   use per-process IP counters. Forwarded IPs require an explicit trusted proxy count.
   Hosted mode enforces Secure cookies. The production build restricts scripts and
   connections to its own origin and prevents iframe embedding.

## Why delivery numbers and sequence numbers differ

A wide followed by a four can produce two records for over 1, ball 1. They have distinct sequences,
for example 1 and 2. A client that saw the wide can later request sequences greater than 1.
The primary key on `(match_id, seq)` supports this ordered lookup. The simulator keeps
incrementing the innings number across repeated games under the same demo ID. Odd innings
are India batting and even innings are Australia chasing.

The history endpoint captures the latest committed sequence before reading the first page.
It streams one JSON array in batches of 256 deliveries through that sequence, so new writes
cannot extend a response indefinitely. The initial snapshot and reconnecting insights
query each read at most 256 recent rows. The demo adds about 1.04 million deliveries
per 30 days. Preserve all sequences for replay and monitor database and index size.
A large deployment would need range partitioning or an archive that still serves
the same cursor contract. Each event includes its delivery time in Unix milliseconds.

## Scoring

`playBall` takes the previous score and a drawn outcome. It returns the event and the next
score without changing the previous state. A completed over swaps the batters' ends. A single
on ball six swaps them twice, so the same batter faces the next over. Run rate uses
`6 × runs / legalBalls`. For example, 1.1 overs represents seven legal balls.

## Write consistency

The simulator locks the match row, appends one delivery and updates the current score
in a single transaction. The next delivery time is stored on the same row. A concurrent timer
checks that deadline under the lock, while a manual admin request can bypass the wait.
If either write fails, both roll back. This saves space compared with copying
the full scorecard into each delivery. Reconstructing an earlier score requires replaying deliveries.
The database enforces uniqueness. The prediction transaction shares the simulator's match lock.

## Prediction timing and scoring

The server reads the score with `SELECT ... FOR UPDATE` and computes the eligible over
while it holds that lock. If the simulator writes the first ball first, the eligible over
has already advanced. If the prediction wins the lock, it is saved before that ball.
The primary key prevents two picks from the same fan even under simultaneous requests.
During over 20, the open target is over 1 of the next innings. If an innings finishes
sooner, the target changes on the final delivery.

At the sixth legal delivery or the end of an innings, the delivery transaction also sets
the actual runs and points on pending picks. A future pick in an innings that ends early
becomes void. The update excludes already scored rows, including zero-point results.
If scoring fails the entire delivery rolls back. After commit, the server broadcasts
the ball immediately and queries the top 100 once for a separate `leaderboard` event.
This event does not advance the delivery cursor. Reconnecting clients fetch the current
standings and, when signed in, their own history. Public results exclude email addresses
and individual picks.

An optional event shares the run prediction's row, cutoff and transaction. At settlement,
`eventsInOver` derives the observed events from the ordered deliveries in `score.thisOver`.
Repeated occurrences count as one hit. A no-ball makes a free hit due until the next legal
delivery. If the chase ends on the no-ball, only the no-ball occurred. Event hits are
stored separately from the points used in the leaderboard.

## Reconnection and delivery order

1. The browser loads a scorecard and recent history through sequence N, then opens
   `/ws?matchId=demo&since=N`. A ball committed between these requests is already in PostgreSQL.
2. The hub registers the listener before reading the database. While history is being sent,
   it remembers the highest sequence announced by the simulator. It reads another batch
   if that number has advanced beyond the last sent ball.
3. Once caught up, the next consecutive ball goes straight to the client. The hub ignores
   duplicates and replays gaps from storage. Live deliveries include a scorecard. During
   replay only the final event through each captured sequence carries that scorecard.
4. The browser buffers replay events until it receives the matching score, retains up to
   256 recent deliveries, and retries a failed connection with an increasing delay capped at
   eight seconds. A socket with a cursor ahead of the server needs a fresh snapshot.

The hub serializes each live message once, then distributes it to the sockets on this
process. It pings clients to detect dead connections and limits buffering for slow readers.
At larger scale the first constraints are network bandwidth and per-process connection count.
Multiple instances would need shared notifications, for example Redis pub/sub, while
PostgreSQL would continue to supply replay data.

## Fan chat

1. The API authenticates the sender, validates one line of up to 280 characters and
   checks the last ten seconds of posts in the match. At most five requests per fan
   can be in progress on one server.
2. A short rule list catches common explicit abuse. For other text, the moderator asks
   for a structured allow/block verdict. Gemini failures, timeouts and malformed
   results fall back to Groq and then Ollama. A block is final. Without a usable verdict the API
   rejects the post. No database connection is held during model inference.
3. Before inserting, a short transaction locks the sender's user row and checks
   the rolling limit again. Concurrent sends by that fan take turns at this point.
   The chat index supports checking for a fifth recent message. This limit survives
   server restarts and works across processes using the same PostgreSQL database.
4. The hub sends the committed message to sockets subscribed to its match. Chat IDs
   are independent of delivery sequences. On each connection the browser merges
   the latest 50 records with WebSocket events and HTTP acknowledgements by ID.
   This handles a live message arriving during a history fetch. Older messages remain
   in storage. The UI intentionally shows only the most recent 50.

## AI and factual accuracy

[model.ts](server/model.ts) accepts free text for answers and commentary and three
free-text fields for an innings recap. Only moderation uses a fixed set of verdicts.
In automatic mode, a timeout, provider error or failed content check advances to the
next configured provider. Gemini has up to six seconds, Groq five and Ollama eight.
One 14-second deadline limits the whole chain for a single request. A provider
safety block ends generation. Groq uses strict JSON schemas for moderation, batches
and recaps with GPT-OSS 20B and 120B. Other configured Groq models need JSON mode.
The server validates drafts from every provider with the same task-specific checks.

The two cloud providers have separate rolling-minute and UTC-day caps across all
tasks in this process. Background work pauses at 60% of either minute cap or at the daily
interactive reserve. Groq 20B can switch to 120B on rate limits or a low
remaining allowance. The models share app caps and have independent cooldowns. This
leaves capacity for questions and moderation. An HTTP 429 pauses only the affected model. The server
reads Retry-After and Gemini's RetryInfo delay, including quota resets longer than
a minute. A failed Ollama connection pauses local requests for ten seconds. Counters
reset on restart. Each cloud key goes only to its provider's fixed API endpoint.
Hosted mode requires an explicit Ollama endpoint for local-model fallback.

### Delivery updates

1. The simulator commits a ball and scorecard together. The hub publishes the ball
   immediately with the players and outcome. Admin and timed deliveries share the
   publisher in [main.ts](server/main.ts).
2. [insights.ts](server/insights.ts) sends that delivery's facts to a model in the
   background. It checks for the relevant player, conflicting outcomes, extra numbers
   and unsupported details such as bowling speed.
3. The worker saves the line and its provider by match ID and sequence. A
   `commentary` event updates the displayed ball without moving the replay cursor.
   Older rows without a provider are excluded from the generated text.
4. At innings end the server ranks batters by runs and bowlers by wickets, breaking
   bowling ties by economy. The model writes three highlights covering the batting
   leader, bowling figures and chase target or final result. Ollama receives each
   section separately to reduce confusion between figures. A `summary` event includes
   the innings number so a delayed recap cannot replace a newer one.

The cloud worker waits for a live WebSocket viewer. It keeps up to five recent
idle balls for the first live group and defers the latest idle recap in memory.
Groups of six share one request. A timer flushes partial groups after 15 seconds,
and innings end also flushes them. Ollama handles individual deliveries. Each line
is verified independently. Rejected lines can go to local Ollama or wait in the
database without triggering a burst of cloud calls. Up to eight jobs run with up
to 32 waiting.

The same transaction that inserts a delivery schedules a recovery check 45 seconds
later. Saving valid text or receiving a safety block clears the due date. A task every
ten seconds checks capacity and claims up to eight due rows, newest first, with
`FOR UPDATE SKIP LOCKED`. Cloud backfill is limited to one group per minute. It releases locks before generation and allows one more recovery attempt two
minutes later. A conditional update lets only the first saved line broadcast. Missing
lines survive restarts as pending work until these attempts are spent. Recaps remain
best effort. Reconnection restores recent lines without advancing the delivery cursor.

### Match questions

[questions.ts](server/questions.ts) reads one stored scorecard and its sequence.
Identical in-flight questions share work only for the same match and sequence. At
most 16 distinct questions run at once. The server discards the shared promise when
it settles. A separate cache holds up to 128 verified answers for 30 seconds.
Reuse requires the same match, innings, exact question and fresh evidence,
including any required figures and names. Failures and refusals are never cached.
Delivery queries use the same innings and stop at that sequence. The server selects
facts for the topic and calculates statistics, including ties, before asking the model
to write the answer. Unrecognized questions go to the model with no facts and a
request for a refusal. If neither provider produces acceptable text the API returns 503.

[grounding.ts](server/grounding.ts) resolves numeric references such as `[runs]`
against the selected facts. When a model repeats the value immediately after its key,
the server merges them only if the full value matches that specific field. A standalone
literal figure must match a unique field. The checks reject missing required references, unknown numbers, conflicting
units and unrelated roster names. These checks cannot verify every implication in
natural language. Unfamiliar questions, ambiguous names and small local models can
lead to refusals, failed validation or misleading wording.

## Offline scorecard and installation

The production build hashes the service worker and public app assets to name a cache.
Installation precaches the HTML, icons, manifest, stadium, fonts and Vite bundles.
Activation removes obsolete Krikbuzz caches. Navigation tries the network first and uses
cached HTML on failure. API, auth and chat requests bypass the cache. The development
worker handles push events without caching source files.

The React client saves a public scorecard and up to 24 recent deliveries in local storage.
If a fresh page cannot fetch the initial snapshot, it displays the saved score with an
offline indicator and the delivery time. It keeps trying to fetch a fresh snapshot.
A tab already open when connectivity drops uses its live sequence for WebSocket replay.
Storage can be unavailable or evicted, so an offline first visit cannot supply a scorecard.

## Voice questions and wicket alerts

The microphone starts one English (India) speech recognition session after a click.
The final transcript follows the typed question path. Cancelling or leaving the component
aborts recognition. Read-aloud uses the browser's speech synthesis on demand.

The bell retrieves the application public key. After a signed-in fan opts in, the browser
creates a subscription and posts it to `/api/matches/demo/alerts`. The server restricts
outbound destinations to known HTTPS push services. It checks the game number under
a match row lock so a late request cannot subscribe to a new game. Two consecutive
innings share a game number. A device can check or remove its own registration by
presenting the endpoint and its subscription secret.

The server publishes each committed ball to sockets before starting notification work.
Only a scored wicket triggers delivery. Replays do not resend alerts. Web Push runs in
batches of 16 with a 45-second TTL, and stale endpoints returning 404 or 410 are removed.
The last wicket is eligible before cleanup at the result. Push delivery is best effort,
with no retry queue. The worker shows the batter, bowler, score and overs. A click
focuses the match tab or opens the match centre.
