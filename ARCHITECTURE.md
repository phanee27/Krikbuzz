# Krikbuzz Live architecture

## Request path

```mermaid
flowchart LR
  Browser[React] -->|GET /api/health| API[Express]
  Client[API client] -->|GET /api/matches| API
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

## Why delivery numbers and sequence numbers differ

A wide followed by a four can produce two records for over 1, ball 1. They have distinct sequences,
for example 1 and 2. A client that saw the wide can later request sequences greater than 1.
The primary key on `(match_id, seq)` supports this ordered lookup. The planned simulator will
keep incrementing the innings number across repeated games under the same demo ID.

## Write consistency

The next simulator step will lock the match row, append one delivery and update the current score
in a single transaction. If either write fails, both roll back. This saves space compared with copying
the full scorecard into each delivery. Reconstructing an earlier score requires replaying deliveries.
The database enforces uniqueness. The application still needs to enforce timing rules such as locking
predictions when an over starts.
