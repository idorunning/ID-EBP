-- Runs the nightly YouTube check (edge function youtube-videos) at 02:20 UTC, and records the
-- missing YouTube channel id for the Lviv State University of Internal Affairs.
-- snapshot: staging.candidate_channels

update staging.candidate_channels set yt_channel_id = 'UC0ehMQ_Nh7d8lHtRokDXI5w'
  where url = 'https://www.youtube.com/c/lvduvs1' and yt_channel_id is null;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('youtube-videos-nightly', '20 2 * * *', '
 select net.http_post(url:=''https://hvwmystbqlocjixvwgfl.supabase.co/functions/v1/youtube-videos'',
  headers:=jsonb_build_object(''Content-Type'',''application/json'',''x-cron-token'',(select decrypted_secret from vault.decrypted_secrets where name=''openalex_cron_token'')),
  body:=''{}''::jsonb, timeout_milliseconds:=120000) ');
  end if;
end $$;
