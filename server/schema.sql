CREATE TABLE IF NOT EXISTS users(
 id uuid PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL,
 password text NOT NULL, role text NOT NULL DEFAULT 'fan' CHECK(role IN ('fan','admin'))
);
CREATE TABLE IF NOT EXISTS sessions(
 digest text PRIMARY KEY, fan uuid REFERENCES users NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS matches(
 id text PRIMARY KEY, seq integer DEFAULT 0 NOT NULL, due timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS balls(
 match text REFERENCES matches, seq integer, innings integer NOT NULL, data jsonb NOT NULL,
 PRIMARY KEY(match,seq)
);
CREATE INDEX IF NOT EXISTS by_innings ON balls(match,innings,seq);
CREATE TABLE IF NOT EXISTS predictions(
 match text REFERENCES matches, innings integer, over_no integer, fan uuid REFERENCES users,
 bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')), points integer,
 PRIMARY KEY(match,innings,over_no,fan)
);
CREATE TABLE IF NOT EXISTS chat(
 id serial PRIMARY KEY, match text REFERENCES matches NOT NULL, fan uuid REFERENCES users NOT NULL,
 body text NOT NULL, sent timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS recent_chat ON chat(match,fan,sent);
CREATE TABLE IF NOT EXISTS summaries(
 match text REFERENCES matches, innings integer, highlights jsonb NOT NULL, PRIMARY KEY(match,innings)
);
CREATE TABLE IF NOT EXISTS subscriptions(endpoint text PRIMARY KEY, data jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key text PRIMARY KEY, value jsonb NOT NULL);
