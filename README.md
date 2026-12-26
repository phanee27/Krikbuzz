# Krikbuzz Live

A mobile-first cricket match centre built with React, TypeScript, Tailwind CSS and Express.

## Step 1 · Run the app

Use Node.js 24.12 or later. From the repository root, run the following commands.

```sh
npm ci
npm run dev
```

Open [the match centre](http://127.0.0.1:3000). No separate database installation or AI key is required.
To change the port or host, copy the settings from `.env.example` into your local `.env`. Never commit secrets.

## Follow a request

1. `client/main.tsx` renders the React component in `client/App.tsx`.
2. On first render or a connection check, the browser requests `GET /api/health`.
3. `server/app.ts` checks the database with `SELECT 1` before answering with HTTP 200 and `{"status":"ok"}`. React displays the result and offers a retry after failure.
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
Replace `users` with `sessions`, `matches`, `balls`, `predictions` or `chat` to inspect another table.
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

## Verify changes

- `npm test` checks scoring rules, the API contract, permissions, rollback, restart and ordered history in isolated databases.
- `npm run test:browser` checks screen sizes, connection failure and keyboard recovery with Google Chrome. Start the server first. Set `TEST_URL` to target a different address.
- For browser tests that create a temporary account, start a separate server with
  `DATABASE_URL='' PGLITE_DIR='memory://' PORT=37172 npm run dev`. In another terminal, run
  `TEST_AUTH=1 TEST_URL=http://127.0.0.1:37172 npm run test:browser`. Stop the test server with Control+C.
- `npm run build` type-checks the project and creates the production frontend.
- `npm start` serves that build. Stop the development server first if using the same port.

## Feature status

The match centre supports account creation, login, logout and database health checks.
The simulator, scorecard, delivery history and admin controls are available through the API.
The live scoreboard UI, WebSocket replay, prediction scoring, chat and AI are pending.

## AI usage log

- Step 1. Codex assisted with project scaffolding, the match centre empty state, the health endpoint, tests and documentation.
- Step 2. Codex assisted with PostgreSQL setup, schema design, match listing and persistence tests.
- Step 3. Codex assisted with authentication, account forms, session handling, role checks and tests.
- Step 4. Codex assisted with scoring, automatic deliveries, match history, access checks and replay tests.
