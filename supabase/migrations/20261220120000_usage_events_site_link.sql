-- Adds the 'site_link' event: what a phone visitor's tap on "send this site to your computer" did
-- (shared, copied, cancelled or failed), with the visit's entry point and device kind.

ALTER TABLE public.usage_events DROP CONSTRAINT IF EXISTS usage_events_event_check;
ALTER TABLE public.usage_events
  ADD CONSTRAINT usage_events_event_check CHECK (event IN ('visit', 'paired', 'transfer', 'unpaired', 'site_link'));
