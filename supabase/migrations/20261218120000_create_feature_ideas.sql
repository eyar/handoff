-- Ideas and feedback sent from the "Share an idea" form (see public/modules/ideas.js).
-- Holds only what the visitor typed: the idea and, if they want a reply, an email address. No room id,
-- IP address or user agent. Time is rounded to the hour. Rows are deleted after 90 days by cleanup-storage.

CREATE TABLE IF NOT EXISTS public.feature_ideas (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT date_trunc('hour', NOW()),
  idea TEXT NOT NULL CHECK (char_length(btrim(idea)) BETWEEN 3 AND 500),
  email TEXT CHECK (email IS NULL OR (char_length(email) <= 254 AND email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
);

CREATE INDEX IF NOT EXISTS idx_feature_ideas_created_at ON public.feature_ideas (created_at);

-- Clients can't choose the timestamp, and a flood of submissions is turned away: at most 30 an hour overall
CREATE OR REPLACE FUNCTION public.feature_ideas_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  NEW.created_at := date_trunc('hour', NOW());
  IF (SELECT count(*) FROM public.feature_ideas WHERE created_at >= date_trunc('hour', NOW())) >= 30 THEN
    RAISE EXCEPTION 'Too many ideas this hour' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS feature_ideas_before_insert ON public.feature_ideas;
CREATE TRIGGER feature_ideas_before_insert
BEFORE INSERT ON public.feature_ideas
FOR EACH ROW EXECUTE FUNCTION public.feature_ideas_before_insert();

-- Alerts the developer through notify-telemetry, like error reports. The email address is never sent
-- along, only whether there is one.
CREATE OR REPLACE FUNCTION public.feature_ideas_notify()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://kljzghiiovsvymixqgrf.supabase.co/functions/v1/notify-telemetry',
    body := jsonb_build_object('record', jsonb_build_object(
      'event_type', 'feature_idea',
      'error_message', NEW.idea,
      'error_details', jsonb_build_object('wantsReply', NEW.email IS NOT NULL),
      'created_at', NEW.created_at
    )),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- never lose the idea because the alert failed
END;
$$;

DROP TRIGGER IF EXISTS feature_ideas_notify ON public.feature_ideas;
CREATE TRIGGER feature_ideas_notify
AFTER INSERT ON public.feature_ideas
FOR EACH ROW EXECUTE FUNCTION public.feature_ideas_notify();

ALTER TABLE public.feature_ideas ENABLE ROW LEVEL SECURITY;

-- Anonymous visitors may send an idea, never read them
DROP POLICY IF EXISTS "Allow anon insert to feature_ideas" ON public.feature_ideas;
CREATE POLICY "Allow anon insert to feature_ideas"
ON public.feature_ideas FOR INSERT TO anon
WITH CHECK (true);
