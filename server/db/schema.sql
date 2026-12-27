-- The server hashes passwords and session tokens before inserting them.
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires_at);

-- Keep one current scorecard per match. The simulator will update it in
-- the same transaction that inserts a ball and advances last_seq.
CREATE TABLE IF NOT EXISTS matches (
  id text PRIMARY KEY,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'live', 'finished')),
  last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
  score jsonb
);

-- Also upgrade existing local databases created before the simulator.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS next_ball_at timestamptz NOT NULL DEFAULT now();

-- seq counts ALL deliveries, including wides and no-balls. It never resets.
-- innings is a running counter across repeated games under the demo ID.
CREATE TABLE IF NOT EXISTS balls (
  match_id text NOT NULL REFERENCES matches(id),
  seq integer NOT NULL CHECK (seq > 0),
  innings integer NOT NULL CHECK (innings > 0),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  ball_no smallint NOT NULL CHECK (ball_no BETWEEN 1 AND 6),
  batter text NOT NULL,
  bowler text NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('0','1','2','3','4','5','6','W','Wd','Nb')),
  commentary text,
  delivered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (match_id, seq)
);
-- Older rows used sentence fragments selected from a fixed list. Preserve them
-- for history, but only show prose with a recorded generation provider.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary_provider text;
-- Replace the original two-provider check once, including on existing installations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='balls'::regclass
                 AND conname='balls_commentary_provider_v2_check') THEN
    ALTER TABLE balls DROP CONSTRAINT IF EXISTS balls_commentary_provider_check;
    ALTER TABLE balls ADD CONSTRAINT balls_commentary_provider_v2_check
      CHECK (commentary_provider IN ('Gemini','Groq','Ollama'));
  END IF;
END $$;
-- Older deliveries have no due date. Only new inserts opt into crash recovery.
ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary_due_at timestamptz;
ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary_retries smallint NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS balls_commentary_due ON balls (commentary_due_at)
  WHERE commentary_due_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS balls_innings ON balls (match_id, innings, seq);

-- NULL means the over has not been scored. Zero means a scored miss.
CREATE TABLE IF NOT EXISTS predictions (
  match_id text NOT NULL REFERENCES matches(id),
  innings integer NOT NULL CHECK (innings > 0),
  over_no smallint NOT NULL CHECK (over_no BETWEEN 1 AND 20),
  user_id uuid NOT NULL REFERENCES users(id),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  points smallint CHECK (points IN (0, 3, 10)),
  PRIMARY KEY (match_id, innings, over_no, user_id)
);

ALTER TABLE predictions ADD COLUMN IF NOT EXISTS actual_runs integer;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS voided boolean NOT NULL DEFAULT false;
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS event_pick text
  CHECK (event_pick IN ('wide', 'no-ball', 'free-hit', 'wicket', 'four', 'six'));
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS event_hit boolean;
CREATE INDEX IF NOT EXISTS fan_predictions ON predictions (match_id, user_id, innings, over_no);

CREATE TABLE IF NOT EXISTS chat (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 280),
  sent_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS chat_history ON chat (match_id, id);
CREATE INDEX IF NOT EXISTS chat_rate_limit ON chat (match_id, user_id, sent_at);

INSERT INTO matches (id, name) VALUES ('demo', 'India vs Australia')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS innings_summaries (
  match_id text NOT NULL REFERENCES matches(id),
  innings integer NOT NULL CHECK (innings > 0),
  summary jsonb NOT NULL,
  PRIMARY KEY (match_id, innings)
);

-- Alerts are scoped to one browser and one game of the looping demo.
CREATE TABLE IF NOT EXISTS wicket_alerts (
  endpoint text PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  game integer NOT NULL CHECK (game > 0),
  p256dh text NOT NULL,
  auth text NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_by_game ON wicket_alerts (match_id, game);
