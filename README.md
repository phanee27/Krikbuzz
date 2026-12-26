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
The server reads the India vs Australia fixture from PostgreSQL. The initial status is
`scheduled`, with sequence 0 and a null score until the simulator delivers the first ball.

When `DATABASE_URL` is empty, PGlite stores PostgreSQL data in `.data/postgres`.
Run one local server at a time. Stop it with Control+C. The data persists across restarts.
For a hosted deployment, set `DATABASE_URL` to the provider's TLS connection string in the
host's secret settings. The Node.js server shares up to five PostgreSQL connections.
Switching databases does not copy local data.

On startup, [database.ts](server/db/database.ts) runs [schema.sql](server/db/schema.sql)
in a transaction. The script creates missing tables and inserts the demo fixture only
if it is absent. See [the data model](ARCHITECTURE.md) for the key constraints.

## Verify changes

- `npm test` checks the API contract, constraints, rollback and persistence in isolated databases.
- `npm run test:browser` checks screen sizes, connection failure and keyboard recovery with Google Chrome. Start the server first. Set `TEST_URL` to target a different address.
- `npm run build` type-checks the project and creates the production frontend.
- `npm start` serves that build. Stop the development server first if using the same port.

## Feature status

The initial screen checks API and database reachability. The match list is available through the API.
Simulation, WebSocket replay, authentication, prediction scoring, chat and AI are pending.

## AI usage log

- Step 1. Codex assisted with project scaffolding, the match centre empty state, the health endpoint, tests and documentation.
- Step 2. Codex assisted with PostgreSQL setup, schema design, match listing and persistence tests.
