# Broadcast feature

This allows any user to broadcast (sync) their `appState.decks` to listeners in realtime via Supabase.

A user broadcasts as their channel — one `broadcast` row per channel (PK `channel_id`). The row's `decks` JSONB column mirrors the broadcaster's local deck state (`BroadcastDeckState[]`): broadcasting ships _all_ the broadcaster's non-listener decks. To keep a deck off air, pause or remove it.

Joining replaces the listener's current decks — they're torn down, then one listener deck is spawned per broadcaster deck (matched by `track_id`, else positionally). When the broadcaster changes tracks, seeks, or adjusts any deck — including volume — listeners update.

Sending is an observer: `broadcast.js` watches the broadcaster's decks. Deck and playback code don't call it.

Broadcast cleanup is handled inside `broadcast.js` liveness monitoring (not UI handlers).

## Going off air

While live, the broadcaster rewrites its row every 15–20s, which bumps `track_played_at`. That column is the heartbeat. A row more than a minute old is treated as gone: every listing of live broadcasts (`broadcastsCollection`) drops it, and checks again every 10s, so a crashed or offline tab disappears within about a minute.

Closing the tab backdates the heartbeat, so the broadcast disappears at once. It doesn't delete the row, because a reload looks the same as a close, and a delete would kick listeners off. After a reload, the broadcast resumes the first time that deck plays again, as long as the row is still there.

Stale rows are deleted by a pg_cron job on production, every 5 minutes, for rows older than 10 minutes. It isn't in the supabase repo's migrations.

## Live elsewhere

Only the window that started a broadcast sends it. Your other tabs and devices see your channel's row in `broadcastsCollection` with no deck of theirs on air, and show "Live elsewhere" in place of Broadcast, with Listen along and Stop. Broadcast isn't offered there, so two windows never send at once. Playing music there stays local.

Stop from any window deletes the row. The sending window hears the delete over realtime and stops sending. If it missed that, its next heartbeat finds no row to update and stops then: heartbeats only update the row, only Broadcast creates it.

## Drift and resync

Listeners continuously compare local playback against expected broadcast position.

## Files

- `src/lib/broadcast.js` — core logic (realtime channels, join, send, liveness)
- `src/lib/broadcast-teardown.js` — a listener's subscriptions and leaving them
- `src/lib/broadcast-utils.js` — pure wire-format and sync helpers (tested)
- `src/lib/collections/broadcasts.js` — collection with realtime subscription
- `src/routes/broadcast/+page.svelte` — the broadcaster's on-air view: whether your own channel is live.
- `src/lib/components/broadcast-controls.svelte` — UI
