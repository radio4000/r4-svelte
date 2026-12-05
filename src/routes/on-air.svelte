<script module>
	// Most listeners seen per broadcast session (its row's created_at), kept while the tab lives.
	// Not read in markup: the component keeps its own $state peak.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const peaks = new Map()
</script>

<script>
	/**
	 * The homepage while you broadcast from this tab: a dashboard for running your station.
	 * What is on air and how long it has left, how long you have been live, who is listening,
	 * the link to share, what comes next in the broadcast deck's queue and what played since
	 * you went live. Stop, and Auto when the deck can run on auto radio.
	 */
	import {resolve} from '$app/paths'
	import {eq} from '@tanstack/db'
	import {createQuery} from '@tanstack/svelte-query'
	import {sdk} from '@radio4000/sdk'
	import {appState} from '#lib/app-state.svelte.js'
	import {rejoinAutoRadio} from '#lib/api.js'
	import {broadcastsCollection} from '#lib/collections/broadcasts.js'
	import {captureEventsCollection} from '#lib/collections/capture-events.js'
	import {tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import {daysAgoIso, formatDuration} from '#lib/dates.js'
	import {getLocale} from '#lib/paraglide/runtime.js'
	import {createDeckDisplay} from '#lib/player/deck-display.svelte.js'
	import {getActiveQueue} from '#lib/player/queue.js'
	import {resyncAutoRadio, leaveAutoRadio} from '#lib/player/auto-radio-actions.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import {channelUrl, copyToClipboard} from '#lib/share.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import AutoRadioButton from '#lib/components/auto-radio-button.svelte'
	import BroadcastToggle from '#lib/components/broadcast-toggle.svelte'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import Icon from '#lib/components/icon.svelte'
	import TrackCard from '#lib/components/track-card.svelte'
	import Tracklist from '#lib/components/tracklist.svelte'
	import * as m from '#lib/paraglide/messages.js'
	import {toHistoryPlays} from './history/history-plays.js'

	const UP_NEXT_COUNT = 5
	const SESSION_COUNT = 10
	/** Recent plays looked through for this session's; a long session counts up to this many */
	const SESSION_SCAN = 500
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

	const upNext = $derived.by(() => {
		const queue = getActiveQueue(deck)
		const at = deck?.playlist_track ? queue.indexOf(deck.playlist_track) : -1
		return queue
			.slice(at + 1, at + 1 + UP_NEXT_COUNT)
			.map(loadedTrack)
			.filter((t) => !!t)
	})

	// What this browser played since going live, newest first; listening to others doesn't count.
	// The track on air counts too, though it may have started before you went live.
	const playsQuery = useLiveQuery((q) =>
		q
			.from({ev: captureEventsCollection})
			.where(({ev}) => eq(ev.event, 'player:track_play'))
			.orderBy(({ev}) => ev.created_at, {direction: 'desc', stringSort: 'lexical'})
			.limit(SESSION_SCAN)
	)
	const played = $derived.by(() => {
		if (!session) return []
		const since = Date.parse(session)
		const events = (playsQuery.data ?? []).filter(
			(ev) => !ev.properties?.broadcast && Date.parse(ev.created_at) >= since
		)
		const tracks = toHistoryPlays(events, loadedTrack).map((p) => p.track)
		const onAir = display.displayTrack
		return onAir && tracks[0]?.id !== onAir.id ? [onAir, ...tracks] : tracks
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

<section data-onair aria-label={m.home_onair_title()}>
	<header>
		<a href={resolve('/[slug]', {slug: channel.slug})}>
			<ChannelAvatar id={channel.image} alt={channel.name} />
		</a>
		<hgroup>
			<p><Icon icon="signal" size={14} /> {m.home_onair_title()}</p>
			<h2><a href={resolve('/[slug]', {slug: channel.slug})}>{channel.name}</a></h2>
		</hgroup>
		<menu>
			{#if deck?.auto_radio}
				<li>
					<AutoRadioButton
						class="btn"
						live
						drifted={!!deck.auto_radio_drifted}
						showLabel
						onclick={() =>
							deck?.auto_radio_drifted ? resyncAutoRadio(deckId) : leaveAutoRadio(deckId)}
					/>
				</li>
			{:else if display.autoRadioAvailable}
				<li><AutoRadioButton class="btn" showLabel onclick={() => rejoinAutoRadio(deckId)} /></li>
			{/if}
			<li><BroadcastToggle {channel} card /></li>
		</menu>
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
		{#if upNext.length}
			<Tracklist tracks={upNext} {deckId} />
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
			<Tracklist tracks={played.slice(0, SESSION_COUNT)} {deckId} />
		{:else}
			<p>{m.home_onair_session_empty()}</p>
		{/if}
	</section>
</div>

<p data-onair-feed>
	<a href={resolve('/explore/tracks/network')}>{m.home_onair_see_feed()}</a>
</p>

<style>
	section,
	[data-onair-feed] {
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
			display: grid;
			grid-template-columns: 3.5rem minmax(0, 1fr);
			grid-template-areas: 'avatar title' 'actions actions';
			align-items: center;
			gap: var(--space-2) var(--space-3);

			> a {
				grid-area: avatar;
			}
		}

		hgroup {
			grid-area: title;
			min-width: 0;
			margin: 0;

			p {
				display: inline-flex;
				align-items: center;
				gap: 0.25em;
				margin: 0;
				font-size: var(--font-3);
				color: var(--accent-9);
			}

			h2 {
				margin: 0;
				overflow-wrap: anywhere;
				a {
					text-decoration: none;
				}
			}
		}

		menu {
			grid-area: actions;
			display: flex;
			gap: var(--space-1);
			margin: 0;
			padding: 0;

			> li {
				display: flex;
				flex: 1 1 auto;
			}

			:global(.btn) {
				flex: 1;
				justify-content: center;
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

		@container home (width >= 50rem) {
			> header {
				grid-template-columns: 3.5rem minmax(0, 1fr) auto;
				grid-template-areas: 'avatar title actions';
			}
		}
	}

	[data-onair-list] > p,
	[data-onair-feed] {
		margin-block: 0;
		color: var(--gray-10);
	}

	[data-onair-feed] {
		font-size: var(--font-3);

		a {
			color: inherit;
		}
	}
</style>
