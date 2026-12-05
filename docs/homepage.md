# Homepage & browse

## Routes

| Route                 | Purpose                                                       |
| --------------------- | ------------------------------------------------------------- |
| `/`                   | Personalized homepage — your channel, followed channels, feed |
| `/explore/feed`       | Reverse-chronological track timeline from followed channels   |
| `/explore/channels/*` | Channel browser                                               |
| `/explore/tracks/*`   | Track browser                                                 |
| `/explore/tags/*`     | Tag browser                                                   |
| `/feed`               | Legacy redirect to `/explore/feed`                            |
| `/channels/*`         | Legacy redirects to `/explore/channels/*`                     |
| `/tracks/*`           | Legacy redirects to `/explore/tracks/*`                       |
| `/tags/*`             | Legacy redirects to `/explore/tags/*`                         |

---

## Homepage (`/`)

The homepage is one column of sections, top to bottom:

- **Your channel** (signed in): avatar, name, track and follower counts, whether it is live (here or elsewhere), Play, Add track, one broadcast button (Broadcast, or Stop while live), and your tags: the ones chosen in the description's #tags if it has any, else the most-used, most first. Each tag chip plays your tracks with it, opens them, or searches the tag everywhere. A dismissible checklist follows until the channel has a track, a follow and an image. When only the follow is missing, the checklist sits at the top of the latest tracks instead.
- **Live now**: channels broadcasting, the ones you follow first. It is always there, one card tall: a placeholder while it loads, and "Nobody's live right now" when no one is, with a hint to go live if you have a channel. Each deck's track title links to the track on the channel when it is saved there; an unsaved one, such as a Discogs find, stays plain text.
- **Latest tracks**: the newest 7 from the channels you follow, else from everyone, and a link to more. The list keeps the height of 7 rows, so a short or empty feed moves nothing below it.
- **Recently played** (signed in): your last 20 plays on this device, any channel, from local play history, with Show all to /history; hidden when there are none. Same rows as the on-air This session (`play-rows.svelte`); a title opens the track.
- **Channels you follow**, minus the live ones.
- **Featured channels**: a daily pick from the quality pool, 20 for visitors. Signed in, only when you follow no one (12), as a way to find channels; it shows once your follows are in, below the feed, so it moves nothing.

While you broadcast from this tab, the on-air parts join the homepage under your channel card, which stays as it is with its tags, Auto and Stop (`src/routes/on-air.svelte`). The broadcast sends every local deck that isn't listening to someone else, playing or paused, and listeners open one deck for each, so all of them are on air. First a strip: listeners now and this session's peak, how long you've been live, how many tracks played, and the channel link to copy. Recent mentions follow: the last week's re-posts of your tracks into other channels (`via @you`, or one of your URLs), rechecked every minute, hidden when there are none. Then Decks, a timeline with a lane per deck on air (labelled only when there are several) and a "now" line across them: this session's plays before it, each lasting until the deck's next play, and after it a possible schedule from the deck's next track, in the order `next()` plays, about an hour ahead (`on-air-timeline.ts`, `on-air-schedule.ts`). Blocks are as long as their tracks; an unknown length draws dashed and the starts after it are the earliest, tracks saved as unplayable are a thin mark, and the deck stops where an unplayable last track ends its queue. A block's title opens the track and nothing plays on a click. This session lists the last 20 plays on air under it, with Show all for the rest (`on-air-session.ts`, rows in `play-rows.svelte`): the track you went live on counts, failed plays don't, and repeats show. Play events record their deck (`deck_id`) for the lanes. Live now, the feed, follows and featured are hidden while on air; the checklist moves below. Live from another tab or device, the homepage stays as it is.

The sticky header is the same for everyone: the search, on one row. Visitors get popular tags in a row below it that scrolls sideways. Visitors also get network stats in a footer and a welcome dialog. How channels are displayed (grid, list, map) is chosen on `/explore`, not here.

Each section loads on its own and holds still while it does. A section that is always there reserves its size with a skeleton until its rows arrive. Live keeps one card's height whether it is loading, empty or live, so it can sit near the top and land any time without moving what is below. Every card is that height whatever its deck count: two deck lines (one deck's title may wrap onto both), and "+N more" in its footer past two. Following may not show at all, so it sits below the latest tracks. Signed in, the latest tracks wait for your own follows (`authStatus.followsChecked`), so everyone's tracks never show first and then swap out.

### Feed

The feed is a **reverse-chronological track timeline from followed channels** — what curators you follow have been adding recently. Conceptually: a social reading list for music, not a recommendation engine.

It lives at `/explore/tracks/network` and shows every track your followed channels added in the last 30 days, grouped by day, whether or not you have visited those channels.

## Featured channels algorithm

Used on the homepage (top 3) and as the default filter on `/explore/channels/featured` (top 12).

```ts
function featuredScore(channel) {
	const followers = channel.followers?.length ?? 0
	const tracks = channel.track_count ?? 0
	const latest = channel.latest_track_at
	let recency = 0
	if (latest) {
		const days = (Date.now() - new Date(latest).getTime()) / 86400000
		if (days <= 30) recency = 3
		else if (days <= 90) recency = 2
		else if (days <= 180) recency = 1
	}
	return followers * 3 + Math.log(tracks + 1) * 2 + recency
}
```

Quality pool (`getFeaturedPool`): channels with artwork and at least 10 tracks, active in the last 30 days, then scored and sliced client-side. No DB changes needed.

`featuredScore` lives in `src/lib/utils.ts`.

---

## Browse routes

`/explore/channels/featured` is the canonical browse entry for channels. It uses `<Channels defaultFilter="featured" />`. The `featured` filter:

- Fetches a quality pool from remote (track_count ≥ 10, has image, limit 50)
- Scores client-side with `featuredScore`
- Shows top 12 in the grid
- Hides sort controls (pre-ranked, sorting would be confusing)
- Info button (circle-info icon) opens a dialog explaining the ranking

`featured` is also the default for `channels_filter` in `appState`.

Legacy `/channels/*`, `/tracks/*`, `/tags/*`, and `/feed` URLs remain as redirect shims so old links and bookmarks still work.

---

## Files

| File                                                                                                                             | Role                                           |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `src/routes/+page.svelte`                                                                                                        | Personalized homepage                          |
| `src/routes/+page.js`                                                                                                            | Homepage route config                          |
| `src/routes/explore/channels/[filter]/+page.svelte`                                                                              | Channel browser                                |
| `src/routes/explore/tracks/[filter]/+page.svelte`                                                                                | Track browser                                  |
| `src/routes/explore/tags/[filter]/+page.svelte`                                                                                  | Tag browser                                    |
| `src/routes/feed/**/+page.js`, `src/routes/channels/**/+page.js`, `src/routes/tracks/**/+page.js`, `src/routes/tags/**/+page.js` | Legacy redirect shims                          |
| `src/lib/components/channels.svelte`                                                                                             | Added `featured` filter + `defaultFilter` prop |
| `src/lib/utils.ts`                                                                                                               | `featuredScore(channel)`                       |
| `src/lib/components/layout-header.svelte`                                                                                        | Header nav                                     |
