# Broadcast feature

This allows any user to broadcast (sync) their `appState.decks` to listeners in realtime via Supabase.

A user broadcasts as their channel — one `broadcast` row per channel (PK `channel_id`). The row's `decks` JSONB column mirrors the broadcaster's local deck state (`BroadcastDeckState[]`): broadcasting ships _all_ the broadcaster's non-listener decks. To keep a deck off air, pause or remove it.

Joining replaces the listener's current decks — they're torn down, then one listener deck is spawned per broadcaster deck (matched by `track_id`, else positionally). When the broadcaster changes tracks, seeks, or adjusts any deck — including volume — listeners update.

Sending is an observer: `broadcast.js` watches the broadcaster's decks. Deck and playback code don't call it.

Broadcast cleanup is handled inside `broadcast.js` liveness monitoring (not UI handlers).

## Going off air

Closing a deck keeps the broadcast on air while another local deck is open: `removeDeck` hands the deck's `broadcasting_channel_id` to the next one. Closing the last deck, or Stop, ends it.

While live, the broadcaster rewrites its row every 15–20s, which bumps `track_played_at`. That column is the heartbeat. A row more than a minute old is treated as gone: every listing of live broadcasts (`broadcastsCollection`) drops it, and checks again every 10s, so a crashed or offline tab disappears within about a minute.

Closing the tab sets the heartbeat to 1970, so the broadcast disappears at once. It doesn't delete the row, because a reload looks the same as a close, and a delete would kick listeners off. After a reload, the broadcast resumes the first time any local deck plays, as long as its session is still there.

Stale rows are deleted by a pg_cron job on production, every 5 minutes, for rows older than 10 minutes. It isn't in the supabase repo's migrations.

## Sessions

Each broadcast is a session, named by its row's `created_at`, which is set on insert and never updated. Only the window holding the session sends. Its heartbeat, resume, close and stop only touch the row while the session matches. A window whose session is gone (stopped, or replaced by a newer broadcast) stops sending, and listeners ignore its state messages, which carry the session.

Starting inserts the row, never upserts. The channel is the primary key, so when two windows press Broadcast at once only one insert lands; the other shows "Live elsewhere". A closed tab's row, or one not written to for a minute, is deleted first, in the same statement that checks it. That minute is judged by server time: the database stamps `updated_at` on every write, and the server's clock comes from a response's Date header. A browser clock that runs fast can't declare a live broadcast stale.

## Live elsewhere

Your other tabs and devices see your channel live in `broadcastsCollection` with no deck of theirs on air. In the nav they show "Live elsewhere" in place of Broadcast: one status item, a menu with Listen and Stop. The homepage card says "Live elsewhere" by your stats and has one button, Stop (`BroadcastToggle card`); Listen is on your card in Live now. Playing music there stays local. Stop there ends the session it sees; the sending window hears the delete over realtime, or its next heartbeat misses, and it stops sending.

## Drift and resync

Listeners continuously compare local playback against expected broadcast position.

A listener can play, pause, skip and seek. That detaches the deck (`deck.listening_detached`): `syncDeckToBroadcastState` skips it, so the 5 s state messages stop pulling it back, until Sync (`resyncBroadcastDeck`) clears the flag and jumps to the broadcaster's track and position. Session-only; joining again starts attached.

## Files

- `src/lib/broadcast.js` — core logic (realtime channels, join, send, liveness)
- `src/lib/broadcast-teardown.js` — a listener's subscriptions and leaving them
- `src/lib/broadcast-session.js` — starting, refreshing and ending a session (tested)
- `src/lib/broadcast-utils.js` — pure wire-format and sync helpers (tested)
- `src/lib/collections/broadcasts.js` — collection with realtime subscription
- `src/routes/broadcast/+page.svelte` — the broadcaster's on-air view: whether your own channel is live.
- `src/lib/components/broadcast-controls.svelte` — UI
