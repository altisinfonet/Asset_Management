-- 1061_notification_channel_post_by_channel [V1.1-3; ED-108]: the posts of one channel (the sweep cancels those of a
-- paused channel, and deleting a channel deletes them). The index of 1060 on (channel, dedupe_key) is partial and
-- serves neither.
--
-- Expand-only (ED-64): one index.

create index notification_channel_post_channel_idx on app.notification_channel_post
  (tenant_id, channel_id, created_at);
