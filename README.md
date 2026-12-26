# Krikbuzz Live

A mobile-first cricket match centre built with React, TypeScript, Tailwind CSS and Express.

## Step 1 · Run the app

Use Node.js 24.12 or later. From the repository root, run the following commands.

```sh
npm ci
npm run dev
```

Open [the match centre](http://127.0.0.1:3000). No database or AI key is required for this step.
To change the port or host, copy the settings from `.env.example` into your local `.env`. Never commit secrets.

## Follow a request

1. `client/main.tsx` renders the React component in `client/App.tsx`.
2. On first render or a connection check, the browser requests `GET /api/health`.
3. `server/app.ts` answers with HTTP 200 and `{"status":"ok"}`. React displays the result and offers a retry after failure.
4. `server/main.ts` serves both the API and the UI on one port. Vite handles source files during development. Express serves the compiled `dist/` directory in production.

## Verify changes

- `npm test` checks the API contract on a temporary local port.
- `npm run test:browser` checks screen sizes, connection failure and keyboard recovery with Google Chrome. Start the server first. Set `TEST_URL` to target a different address.
- `npm run build` type-checks the project and creates the production frontend.
- `npm start` serves that build. Stop the development server first if using the same port.

## Feature status

The initial screen checks API reachability. It has no live match or account data yet.
PostgreSQL, simulation, WebSocket replay, authentication, predictions, chat and AI are pending.

## AI usage log

- Step 1. Codex assisted with project scaffolding, the match centre empty state, the health endpoint, tests and documentation.
