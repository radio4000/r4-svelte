<script module>
	// Most listeners seen per broadcast session (its row's created_at), kept while the tab lives.
	// Not read in markup: the component keeps its own $state peak.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const peaks = new Map()
</script>

<script>
	/**
	 * What the homepage adds below your channel card while you broadcast from this tab: what is
	 * on air and how long it has left, how long you have been live, who is listening, the link
	 * to share, re-posts of your tracks, what comes next in the broadcast deck's queue and what
	 * played since you went live. Auto when the deck can run on auto radio; Stop is on the card.
	 */
	import {resolve} from '$app/paths'
	import {eq, inArray} from '@tanstack/db'
	import {createQuery} from '@tanstack/svelte-query'
	import {sdk} from '@radio4000/sdk'
	import {appState} from '#lib/app-state.svelte.js'
	import {rejoinAutoRadio} from '#lib/api.js'
	import {broadcastsCollection} from '#lib/collections/broadcasts.js'
	import {captureEventsCollection} from '#lib/collections/capture-events.js'
	import {getTrackWithMeta, tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import {daysAgoIso, formatDuration} from '#lib/dates.js'
	import {getLocale} from '#lib/paraglide/runtime.js'
	import {createDeckDisplay} from '#lib/player/deck-display.svelte.js'
	import {getActiveQueue} from '#lib/player/queue.js'
	import {resyncAutoRadio, leaveAutoRadio} from '#lib/player/auto-radio-actions.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import {channelUrl, copyToClipboard} from '#lib/share.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import AutoRadioButton from '#lib/components/auto-radio-button.svelte'
	import Icon from '#lib/components/icon.svelte'
	import TrackCard from '#lib/components/track-card.svelte'
	import * as m from '#lib/paraglide/messages.js'
	import {toHistoryPlays} from './history/history-plays.js'
	import {upcomingSchedule} from './on-air-schedule.js'
	import {sessionPlays} from './on-air-session.js'
	import {playTrack} from '#lib/api.js'

	/** Recent play and end events looked through for this session's: about 500 plays */
	const SESSION_SCAN = 1000
	const MENTIONS_COUNT = 5
	const MENTIONS_DAYS = 7

	/** @type {{channel: import('#lib/types.js').Channel, deckId: number}} */
	let {channel, deckId} = $props()

	const deck = $derived(appState.decks[deckId])
	// deckId is fixed for this component's life: the homepage keys it on the deck
	// svelte-ignore state_referenced_locally
	const display = createDeckDisplay(deckId)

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

	const duration = $derived(
		Number.isFinite(deck?.media_duration) && (deck?.media_duration ?? 0) > 0
			? /** @type {number} */ (deck?.media_duration)
			: (display.displayTrack?.duration ?? NaN)
	)
	const position = $derived(deck?.media_current_time ?? 0)
	const remaining = $derived(Number.isFinite(duration) ? Math.max(0, duration - position) : NaN)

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

	// Up next as a possible schedule: the order next() plays (see on-air-schedule.ts), each
	// starting when the ones before it have played. Counts from the current track's end.
	const schedule = $derived(
		upcomingSchedule(
			getActiveQueue(deck),
			deck?.playlist_track,
			scheduledTrack,
			now + (Number.isFinite(remaining) ? remaining * 1000 : 0),
			{startKnown: Number.isFinite(remaining)}
		)
	)
	const longest = $derived(Math.max(1, ...schedule.map((s) => s.duration ?? 0)))
	const scheduleUnknown = $derived(schedule.some((s) => s.earliest || (!s.duration && !s.skip)))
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
	const played = $derived(
		session
			? toHistoryPlays(sessionPlays(eventsQuery.data ?? [], session), scheduledTrack).filter(
					(play) => !play.track.playback_error
				)
			: []
	)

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

<section data-onair aria-label={m.home_onair_title()}>
	<header>
		<h2><Icon icon="signal" size={16} /> {m.home_onair_title()}</h2>
		{#if deck?.auto_radio}
			<AutoRadioButton
				class="btn"
				live
				drifted={!!deck.auto_radio_drifted}
				showLabel
				onclick={() =>
					deck?.auto_radio_drifted ? resyncAutoRadio(deckId) : leaveAutoRadio(deckId)}
			/>
		{:else if display.autoRadioAvailable}
			<AutoRadioButton class="btn" showLabel onclick={() => rejoinAutoRadio(deckId)} />
		{/if}
	</header>

	{#if display.displayTrack}
		<figure>
			<TrackCard track={display.displayTrack} {deckId} showSlug />
			<figcaption>
				<progress
					max={Number.isFinite(duration) ? duration : 1}
					value={Number.isFinite(duration) ? position : 0}
				></progress>
				<span>
					<time>{formatDuration(position, '-:--')}</time>
					<time>{m.home_onair_left({time: formatDuration(remaining, '-:--')})}</time>
				</span>
			</figcaption>
		</figure>
	{/if}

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
		<label for="onair-share">{m.home_onair_share()}</label>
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

<div data-onair-lists>
	<section data-onair-list>
		<header><h2>{m.home_onair_up_next()}</h2></header>
		{#if schedule.length}
			<ol data-schedule>
				{#each schedule as slot, i (i)}
					<li class:skip={slot.skip}>
						<time datetime={new Date(slot.start).toISOString()}
							>{slot.earliest ? '≥ ' : ''}{clock.format(slot.start)}</time
						>
						<button
							type="button"
							onclick={() => playTrack(deckId, slot.track.id, null, 'user_click_track')}
							title={m.common_play()}
							>{slot.track.title}{#if slot.track.slug !== channel.slug}
								<small>@{slot.track.slug}</small>{/if}</button
						>
						<span
							>{slot.skip
								? m.home_onair_schedule_skip()
								: slot.duration
									? formatDuration(slot.duration)
									: '?'}</span
						>
						{#if slot.duration}
							<meter
								min="0"
								max={longest}
								value={slot.duration}
								aria-hidden="true"
								style:--fill="{(slot.duration / longest) * 100}%"
							></meter>
						{/if}
					</li>
				{/each}
			</ol>
			{#if scheduleUnknown || !deck?.is_playing || schedule.at(-1)?.last}
				<p>
					{#if schedule.at(-1)?.last}{m.home_onair_schedule_stops()}{/if}
					{#if !deck?.is_playing}{m.home_onair_schedule_paused()}{/if}
					{#if scheduleUnknown}{m.home_onair_schedule_unknown()}{/if}
				</p>
			{/if}
		{:else}
			<p>{m.home_onair_up_next_empty()}</p>
		{/if}
	</section>

	<section data-onair-list>
		<header>
			<h2>{m.home_onair_session()}</h2>
			<a href={resolve('/history')}>{m.home_see_all()}</a>
		</header>
		{#if played.length}
			<!-- Same rows as Up next: when it started (or that it's on now), the track, its length -->
			<ol data-schedule data-session>
				{#each played as play, i (play.id)}
					<li>
						{#if i === 0 && play.track.id === deck?.playlist_track}
							<span data-now>{m.home_onair_now_playing()}</span>
						{:else}
							<time datetime={play.created_at}>{clock.format(new Date(play.created_at))}</time>
						{/if}
						<button
							type="button"
							onclick={() => playTrack(deckId, play.track.id, null, 'user_click_track')}
							title={m.common_play()}
							>{play.track.title}{#if play.track.slug !== channel.slug}
								<small>@{play.track.slug}</small>{/if}</button
						>
						<span>{play.track.duration ? formatDuration(play.track.duration) : ''}</span>
					</li>
				{/each}
			</ol>
		{:else}
			<p>{m.home_onair_session_empty()}</p>
		{/if}
	</section>
</div>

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

	/* Start, title and length on one line, a bar as long as the track below it */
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
			button {
				text-decoration: line-through;
			}
		}

		time,
		span {
			font-size: var(--font-3);
			color: var(--gray-10);
			white-space: nowrap;
		}

		button {
			all: unset;
			cursor: pointer;
			min-width: 0;
			overflow: hidden;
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

		/* Drawn by hand: meter styling differs per browser */
		meter {
			grid-column: 1 / -1;
			appearance: none;
			width: 100%;
			height: 3px;
			margin-top: 2px;
			border: 0;
			border-radius: 2px;
			background: linear-gradient(var(--accent-9), var(--accent-9)) no-repeat 0 0 / var(--fill) 100%;

			&::-webkit-meter-bar,
			&::-webkit-meter-optimum-value {
				background: none;
				border: 0;
			}
			&::-moz-meter-bar {
				background: none;
			}
		}
	}

	[data-onair-list] > [data-schedule] + p {
		margin-top: var(--space-1);
		font-size: var(--font-3);
	}

	[data-session] [data-now] {
		color: var(--accent-9);
	}

	/* Wide, what comes and what went sit side by side */
	[data-onair-lists] {
		display: grid;
		gap: var(--space-3);

		@container home (width >= 50rem) {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			margin-inline: var(--space-2);

			> section {
				margin-inline: 0;
			}
		}
	}

	/* Rows line up with the section headings */
	section :global(.track-with-channel) {
		padding-inline: 0;
	}

	[data-onair] {
		display: grid;
		gap: var(--space-3);
		padding: var(--space-3);
		border-radius: var(--border-radius);
		background: var(--color-card);

		> header {
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: var(--space-2);
			min-height: 2.25rem;

			h2 {
				display: inline-flex;
				align-items: center;
				gap: 0.35em;
				margin: 0;
				font-size: var(--font-5);
				color: var(--accent-9);
			}
		}

		figure {
			margin: 0;
			min-width: 0;
		}

		figcaption {
			display: grid;
			gap: var(--space-1);
			margin-top: var(--space-1);

			progress {
				width: 100%;
				height: 0.4rem;
				accent-color: var(--accent-9);
			}

			span {
				display: flex;
				justify-content: space-between;
				font-size: var(--font-3);
				color: var(--gray-10);
				font-variant-numeric: tabular-nums;
			}
		}

		dl {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: var(--space-2);
			margin: 0;

			dt {
				font-size: var(--font-3);
				color: var(--gray-10);
			}

			dd {
				margin: 0;
				font-size: var(--font-5);
				font-variant-numeric: tabular-nums;

				small {
					display: block;
					font-size: var(--font-2);
					color: var(--gray-10);
				}
			}
		}

		form {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			gap: var(--space-1);

			label {
				grid-column: 1 / -1;
				font-size: var(--font-3);
				color: var(--gray-10);
			}

			input {
				min-width: 0;
			}
		}
	}

	[data-onair-list] > p {
		margin-block: 0;
		color: var(--gray-10);
	}
</style>
