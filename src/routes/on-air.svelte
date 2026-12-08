<script module>
	// Most listeners seen per broadcast session (its row's created_at), kept while the tab lives.
	// Not read in markup: the component keeps its own $state peak.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const peaks = new Map()
</script>

<script>
	/**
	 * What the homepage adds below your channel card while you broadcast from this tab: who is
	 * listening, how long you have been live, what played and the link to share; re-posts of
	 * your tracks; what comes next on each deck on air; what played since you went live. What
	 * each deck plays now is on the decks themselves, Stop and Auto on the card.
	 *
	 * The broadcast sends every local deck that isn't listening to someone else (see
	 * getBroadcastDeckState in broadcast.js), playing or paused, and listeners open one deck for
	 * each. So every such deck is on air here too; with one, nothing says "Deck 1".
	 */
	import {resolve} from '$app/paths'
	import {eq, inArray} from '@tanstack/db'
	import {createQuery} from '@tanstack/svelte-query'
	import {sdk} from '@radio4000/sdk'
	import {appState} from '#lib/app-state.svelte.js'
	import {broadcastsCollection} from '#lib/collections/broadcasts.js'
	import {captureEventsCollection} from '#lib/collections/capture-events.js'
	import {getTrackWithMeta, tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import {daysAgoIso, formatDuration} from '#lib/dates.js'
	import {getLocale} from '#lib/paraglide/runtime.js'
	import {sortedDeckIds} from '#lib/deck.js'
	import {getActiveQueue} from '#lib/player/queue.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import {channelUrl, copyToClipboard} from '#lib/share.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {isDbId} from '#lib/utils.js'
	import Icon from '#lib/components/icon.svelte'
	import * as m from '#lib/paraglide/messages.js'
	import {toHistoryPlays} from './history/history-plays.js'
	import {upcomingSchedule} from './on-air-schedule.js'
	import {sessionPlays} from './on-air-session.js'
	import PlayRows from './play-rows.svelte'

	/** Recent play and end events looked through for this session's: about 500 plays */
	const SESSION_SCAN = 1000
	const MENTIONS_COUNT = 5
	/** Up next shows this many rows per deck; a line counts the rest */
	const UP_NEXT = 5
	/** This session shows the last this many; Show all has the rest */
	const SESSION_ROWS = 20
	const MENTIONS_DAYS = 7

	/** @type {{channel: import('#lib/types.js').Channel}} */
	let {channel} = $props()

	let now = $state(Date.now())
	$effect(() => {
		const id = setInterval(() => (now = Date.now()), 1000)
		return () => clearInterval(id)
	})

	// The session is the broadcast row's created_at: when you went live
	const rowQuery = useLiveQuery((q) =>
		q
			.from({b: broadcastsCollection})
			.where(({b}) => eq(b.channel_id, channel.id))
			.findOne()
	)
	const session = $derived(rowQuery.data?.created_at ?? undefined)
	const liveMinutes = $derived(
		session ? Math.max(0, Math.floor((now - Date.parse(session)) / 60000)) : 0
	)
	const liveFor = $derived(
		liveMinutes < 60
			? m.home_onair_minutes({count: liveMinutes})
			: m.home_onair_hours({
					hours: Math.floor(liveMinutes / 60),
					minutes: liveMinutes % 60
				})
	)

	// The decks on air, in the order the broadcast sends them and listeners open them
	const decks = $derived(
		sortedDeckIds(appState.decks)
			.map((id) => appState.decks[id])
			.filter((d) => d && !d.listening_to_channel_id)
	)
	const multi = $derived(decks.length > 1)
	/** "Deck 2", by its place among the decks on air @param {number | undefined} id */
	function deckLabel(id) {
		const at = decks.findIndex((d) => d.id === id)
		return at === -1 ? '' : m.broadcasts_deck_label({number: at + 1})
	}

	$effect(() => {
		watchPresence(channel.slug)
		return () => unwatchPresence(channel.slug)
	})
	const listeners = $derived(channelPresence[channel.slug]?.broadcast ?? 0)
	let peak = $state(0)
	$effect(() => {
		if (!session) return
		peak = Math.max(peaks.get(session) ?? 0, listeners)
		peaks.set(session, peak)
	})

	/** @param {string} id */
	function loadedTrack(id) {
		watchTracks()
		return tracksCollection.get(id)
	}

	/** A loaded track, with the YouTube duration cached on this device when the track has none
	 * @param {string} id */
	function scheduledTrack(id) {
		const track = loadedTrack(id)
		if (!track || track.duration != null) return track
		const duration = getTrackWithMeta(track).youtube_data?.duration
		return duration ? {...track, duration} : track
	}

	// Up next per deck, as a possible schedule: the order next() plays (see on-air-schedule.ts),
	// from the end of the deck's current track, each starting when the ones before it have played
	const schedules = $derived(
		decks.map((deck) => {
			const track = deck.playlist_track ? scheduledTrack(deck.playlist_track) : undefined
			const duration =
				deck.media_duration && Number.isFinite(deck.media_duration)
					? deck.media_duration
					: (track?.duration ?? NaN)
			const remaining = Number.isFinite(duration)
				? Math.max(0, duration - (deck.media_current_time ?? 0))
				: NaN
			const slots = upcomingSchedule(
				getActiveQueue(deck),
				deck.playlist_track,
				scheduledTrack,
				now + (Number.isFinite(remaining) ? remaining * 1000 : 0),
				{startKnown: Number.isFinite(remaining), max: UP_NEXT, min: UP_NEXT}
			)
			// What's queued after the current track to the queue's end, beyond the rows shown
			const queue = getActiveQueue(deck)
			const rest = queue.slice(queue.indexOf(deck.playlist_track ?? '') + 1)
			const queuedMs = rest.reduce((sum, id) => {
				const t = scheduledTrack(id)
				return sum + (t && !t.playback_error && t.duration ? t.duration * 1000 : 0)
			}, 0)
			return {
				deck,
				slots,
				more: Math.max(0, rest.length - slots.length),
				queuedMs,
				unknown: slots.some((s) => s.earliest || (!s.duration && !s.skip))
			}
		})
	)
	/** "1h 20m", "45m" @param {number} ms */
	function queuedTime(ms) {
		const minutes = Math.round(ms / 60000)
		const h = Math.floor(minutes / 60)
		const min = minutes % 60
		return h ? (min ? `${h}h ${min}m` : `${h}h`) : `${min}m`
	}
	const clock = $derived(new Intl.DateTimeFormat(getLocale(), {hour: '2-digit', minute: '2-digit'}))

	// What played on air since going live, newest first (see on-air-session.ts). The same track
	// can play twice, so rows are plays, keyed by their event.
	const eventsQuery = useLiveQuery((q) =>
		q
			.from({ev: captureEventsCollection})
			.where(({ev}) => inArray(ev.event, ['player:track_play', 'player:track_end']))
			.orderBy(({ev}) => ev.created_at, {direction: 'desc', stringSort: 'lexical'})
			.limit(SESSION_SCAN)
	)
	// A track saved as unplayable, the one the deck stopped on, never reached the air either
	const sessionEvents = $derived(
		session
			? sessionPlays(
					eventsQuery.data ?? [],
					session,
					decks.map((d) => ({
						id: d.id,
						trackId: d.playlist_track,
						played: d.is_playing || (d.media_current_time ?? 0) > 0
					}))
				)
			: []
	)
	const played = $derived(
		toHistoryPlays(sessionEvents, scheduledTrack).filter((play) => !play.track.playback_error)
	)
	// Which deck each play was on (plays record it since this change), and which plays are on now:
	// the newest on each deck, while that deck still has its track
	const playDeck = $derived(
		new Map(
			sessionEvents.map((e) => [e.id, /** @type {number | undefined} */ (e.properties?.deck_id)])
		)
	)
	const playingNow = $derived.by(() => {
		/** @type {string[]} */
		const ids = []
		for (const deck of decks) {
			// Plays from before decks were recorded have none: then the newest with the deck's track
			const latest =
				sessionEvents.find((e) => e.properties?.deck_id === deck.id) ??
				sessionEvents.find(
					(e) => e.properties?.deck_id == null && e.properties?.track_id === deck.playlist_track
				)
			if (latest && latest.properties?.track_id === deck.playlist_track) ids.push(latest.id)
		}
		return ids
	})

	// Re-posts of your tracks into other channels: "Add to my radio" credits the source as
	// `via @slug`, which lands in the track's mentions. Same query as /[slug]/mentions, narrowed
	// to the last week and to re-posts: credited with via, or one of your own URLs.
	const mentionsQuery = createQuery(() => ({
		queryKey: ['tracks', 'reposts', channel.slug],
		queryFn: async () => {
			const lower = channel.slug.toLowerCase()
			const {data, error} = await sdk.supabase
				.from('channel_tracks')
				.select('id, slug, title, url, description, created_at')
				.overlaps('mentions', [...new Set([channel.slug, lower, `@${lower}`])])
				.neq('slug', channel.slug)
				.gte('created_at', daysAgoIso(MENTIONS_DAYS))
				.order('created_at', {ascending: false})
				.limit(50)
			if (error) throw error
			return data ?? []
		},
		refetchInterval: 60_000
	}))
	const reposts = $derived.by(() => {
		watchTracks()
		const own = []
		for (const t of tracksCollection.state.values()) if (t.slug === channel.slug) own.push(t.url)
		const via = `via @${channel.slug.toLowerCase()}`
		return (mentionsQuery.data ?? [])
			.filter((t) => own.includes(t.url) || t.description?.toLowerCase().includes(via))
			.flatMap(({id, slug, title, created_at}) =>
				id && slug && created_at ? [{id, slug, title, created_at}] : []
			)
			.slice(0, MENTIONS_COUNT)
	})
	/** "5 minutes ago", in the app's language @param {string} iso */
	function ago(iso) {
		const minutes = Math.round((Date.parse(iso) - now) / 60000)
		const rtf = new Intl.RelativeTimeFormat(getLocale(), {numeric: 'auto'})
		if (minutes > -60) return rtf.format(minutes, 'minute')
		if (minutes > -1440) return rtf.format(Math.round(minutes / 60), 'hour')
		return rtf.format(Math.round(minutes / 1440), 'day')
	}

	const shareUrl = $derived(channelUrl(channel))
	let copied = $state(false)
	async function copy() {
		if (!(await copyToClipboard(shareUrl))) return
		copied = true
		setTimeout(() => (copied = false), 1500)
	}
</script>

<!-- What only the dashboard knows; what each deck plays is on the decks -->
<section data-onair aria-label={m.home_onair_title()}>
	<h2><Icon icon="signal" size={16} /> {m.home_onair_title()}</h2>
	<dl>
		<div>
			<dt>{m.home_onair_listeners()}</dt>
			<dd>
				{listeners}
				{#if peak > listeners}<small>{m.home_onair_peak({count: peak})}</small>{/if}
			</dd>
		</div>
		<div>
			<dt>{m.home_onair_live_for()}</dt>
			<dd>{liveFor}</dd>
		</div>
		<div>
			<dt>{m.home_onair_played()}</dt>
			<dd>{played.length}</dd>
		</div>
	</dl>
	<form onsubmit={(e) => (e.preventDefault(), copy())}>
		<label for="onair-share" class="visually-hidden">{m.home_onair_share()}</label>
		<input
			id="onair-share"
			type="text"
			readonly
			value={shareUrl}
			onfocus={(e) => e.currentTarget.select()}
		/>
		<button type="submit" class="btn">{copied ? m.share_copied() : m.share_copy()}</button>
	</form>
</section>

{#if reposts.length}
	<section data-onair-list data-mentions>
		<header><h2>{m.home_onair_mentions()}</h2></header>
		<ol>
			{#each reposts as track (track.id)}
				<li>
					<a href={resolve('/[slug]', {slug: track.slug})}>@{track.slug}</a>
					<a href={resolve('/[slug]/tracks/[tid]/(tabs)', {slug: track.slug, tid: track.id})}
						>{track.title}</a
					>
					<time datetime={track.created_at}>{ago(track.created_at)}</time>
				</li>
			{/each}
		</ol>
	</section>
{/if}

<!-- What comes next on each deck on air, as a possible schedule; a heading per deck only with several -->
<section data-onair-list>
	<header><h2>{m.home_onair_up_next()}</h2></header>
	<div data-decks={multi || undefined}>
		{#each schedules as { deck, slots, unknown, more, queuedMs } (deck.id)}
			<div>
				{#if multi}<h3>{deckLabel(deck.id)}</h3>{/if}
				{#if slots.length}
					<ol data-schedule>
						{#each slots as slot, i (i)}
							<li class:skip={slot.skip}>
								<time datetime={new Date(slot.start).toISOString()}
									>{slot.earliest ? '≥ ' : ''}{clock.format(slot.start)}</time
								>
								{#if isDbId(slot.track.id) && slot.track.slug}
									<a
										href={resolve('/[slug]/tracks/[tid]/(tabs)', {
											slug: slot.track.slug,
											tid: slot.track.id
										})}
										>{slot.track.title}{#if slot.track.slug !== channel.slug}<small
												>@{slot.track.slug}</small
											>{/if}</a
									>
								{:else}
									<span data-title>{slot.track.title}</span>
								{/if}
								<span
									>{slot.skip
										? m.home_onair_schedule_skip()
										: slot.duration
											? formatDuration(slot.duration)
											: '?'}</span
								>
							</li>
						{/each}
					</ol>
					{#if more}
						<p data-more>
							{[
								m.home_onair_more({count: more}),
								queuedMs && m.home_onair_queued({time: queuedTime(queuedMs)})
							]
								.filter(Boolean)
								.join(' · ')}
						</p>
					{/if}
					{#if unknown || !deck.is_playing || slots.at(-1)?.last}
						<p>
							{#if slots.at(-1)?.last}{m.home_onair_schedule_stops()}{/if}
							{#if !deck.is_playing}{m.home_onair_schedule_paused()}{/if}
							{#if unknown}{m.home_onair_schedule_unknown()}{/if}
						</p>
					{/if}
				{:else}
					<p>{m.home_onair_up_next_empty()}</p>
				{/if}
			</div>
		{/each}
	</div>
</section>

<!-- Every play on air, newest first -->
<section data-onair-list>
	<header>
		<h2>{m.home_onair_session()}</h2>
		<a href={resolve('/history')}>{m.home_show_all()}</a>
	</header>
	{#if played.length}
		<PlayRows
			plays={played.slice(0, SESSION_ROWS)}
			ownSlug={channel.slug}
			status={(play) =>
				playingNow.includes(play.id)
					? decks.find((d) => d.playlist_track === play.track.id)?.is_playing
						? m.home_onair_now_playing()
						: m.home_onair_paused()
					: undefined}
			tag={(play) => {
				const id = playDeck.get(play.id)
				return multi && id != null ? deckLabel(id) : undefined
			}}
		/>
	{:else}
		<p>{m.home_onair_session_empty()}</p>
	{/if}
</section>

<style>
	section {
		margin-inline: var(--space-2);
		min-width: 0;
	}

	[data-onair-list] > header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-1);

		h2 {
			margin: 0;
			font-size: var(--font-5);
		}

		a {
			font-size: var(--font-3);
			color: var(--gray-10);
		}
	}

	/* One line each: who, which track, when; the title gives way */
	[data-mentions] ol {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;

		li {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr) auto;
			align-items: baseline;
			gap: var(--space-2);
			padding: var(--space-2) var(--space-3);
			border-radius: var(--border-radius);
			background: var(--color-card);
		}

		a:first-child {
			color: var(--accent-9);
			text-decoration: none;
		}

		a:nth-child(2) {
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
			color: inherit;
		}

		time {
			font-size: var(--font-3);
			color: var(--gray-10);
			white-space: nowrap;
		}
	}

	/* Rows line up with the section headings */
	section :global(.track-with-channel) {
		padding-inline: 0;
	}

	/* A strip: On air, the numbers, the link. Narrow, the link gets its own row */
	[data-onair] {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-2) var(--space-3);
		border-radius: var(--border-radius);
		background: var(--color-card);

		h2 {
			display: inline-flex;
			align-items: center;
			gap: 0.35em;
			margin: 0;
			font-size: var(--font-4);
			color: var(--accent-9);
			white-space: nowrap;
		}

		dl {
			display: flex;
			flex-wrap: wrap;
			gap: var(--space-1) var(--space-3);
			margin: 0;

			dt {
				font-size: var(--font-2);
				color: var(--gray-10);
			}

			dd {
				margin: 0;
				font-variant-numeric: tabular-nums;
				white-space: nowrap;

				small {
					font-size: var(--font-2);
					color: var(--gray-10);
				}
			}
		}

		form {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: var(--space-1);

			input {
				min-width: 0;
			}
		}

		@container home (width >= 50rem) {
			grid-template-columns: auto auto minmax(12rem, 1fr);

			form {
				grid-column: auto;
			}
		}
	}

	/* Several decks: a schedule each, side by side when there's room */
	[data-decks] {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr));
		gap: var(--space-3);

		h3 {
			margin: 0 0 var(--space-1);
			font-size: var(--font-3);
			color: var(--gray-10);
		}
	}

	/* Start, title and length on one line */
	[data-schedule] {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-variant-numeric: tabular-nums;

		li {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr) auto;
			align-items: baseline;
			gap: 0 var(--space-2);
			padding: var(--space-1) var(--space-2);
			border-radius: var(--border-radius);
			background: var(--color-card);
		}

		li.skip {
			color: var(--gray-9);

			a,
			[data-title] {
				text-decoration: line-through;
			}
		}

		time,
		span:not([data-title]) {
			font-size: var(--font-3);
			color: var(--gray-10);
			white-space: nowrap;
		}

		/* Muted, so the titles lead */
		time {
			color: var(--gray-8);
		}

		a,
		[data-title] {
			min-width: 0;
			overflow: hidden;
			color: inherit;
			text-decoration: none;
			text-overflow: ellipsis;
			white-space: nowrap;

			small {
				margin-inline-start: 0.4em;
				color: var(--gray-10);
			}

			@media (hover: hover) and (pointer: fine) {
				&:hover {
					text-decoration: underline;
				}
			}
		}
	}

	[data-onair-list] p {
		margin-top: var(--space-1);
		font-size: var(--font-3);
		color: var(--gray-10);
	}

	[data-onair-list] > p {
		margin-block: 0;
		color: var(--gray-10);
	}
</style>
