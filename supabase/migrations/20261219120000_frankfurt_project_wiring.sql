-- Handoff moved to a Supabase project in Frankfurt (eu-central-1) on 2026-12-19. Earlier migrations
-- hard-code the old Tokyo project's address; this points the alert triggers and the cleanup job here.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE OR REPLACE FUNCTION public.trigger_notify_client_error()
RETURNS TRIGGER AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://ttcvyqpydbdqeqtwckod.supabase.co/functions/v1/notify-telemetry',
    body := jsonb_build_object('type', TG_OP, 'table', TG_TABLE_NAME, 'schema', TG_TABLE_SCHEMA, 'record', row_to_json(NEW)),
    headers := '{"Content-Type": "application/json"}'::jsonb
  );
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW; -- never fail the error insert because the alert failed
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.feature_ideas_notify()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM net.http_post(
    url := 'https://ttcvyqpydbdqeqtwckod.supabase.co/functions/v1/notify-telemetry',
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

-- Expired files, error reports, usage counts and ideas are cleaned up every 10 minutes
-- (cleanup-storage runs without JWT verification, so no key is needed here)
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'cleanup-expired-handoff-files';
SELECT cron.schedule(
  'cleanup-expired-handoff-files',
  '*/10 * * * *',
  $cron$
  SELECT net.http_post(
    url := 'https://ttcvyqpydbdqeqtwckod.supabase.co/functions/v1/cleanup-storage',
    headers := '{"Content-Type": "application/json"}'::jsonb,
    body := '{}'::jsonb
  );
  $cron$
);
