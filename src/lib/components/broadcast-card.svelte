<script>
	/**
	 * A live broadcast: the channel, what it plays right now and for how long, who listens, and a button to listen along.
	 * Every card is the same height, whatever its deck count: the decks get two lines (one deck's title may wrap
	 * onto both), and past two decks a footer line says how many more. The listen button sits in the header row, so there is no row of its own.
	 */
	import {resolve} from '$app/paths'
	import {appState} from '#lib/app-state.svelte.js'
	import {joinBroadcast} from '#lib/broadcast.js'
	import {calculateSeekTime} from '#lib/broadcast-utils.js'
	import {formatDuration} from '#lib/dates.js'
	import {findListeningDeck} from '#lib/deck.js'
	import {inArray} from '@tanstack/db'
	import {tracksCollection} from '#lib/collections/tracks.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {isDbId} from '#lib/utils.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import Icon from '#lib/components/icon.svelte'
	import * as m from '#lib/paraglide/messages.js'

	/** @type {{broadcast: import('#lib/types.js').BroadcastWithChannel}} */
	let {broadcast} = $props()

	const channel = $derived(broadcast.channels)
	// A channel can broadcast several decks at once; the card shows each one
	const decks = $derived(broadcast.decks?.length ? broadcast.decks : [undefined])
	// Decks carry only the track id; the title and duration come from the track.
	// Unsaved (ephemeral) tracks aren't in the database and bring their own title;
	// one of their ids in the query would fail the lookup for the saved ones too.
	const trackIds = $derived(decks.map((d) => d?.track_id).filter((id) => isDbId(id)))
	const tracksQuery = useLiveQuery((q) => {
		const ids = trackIds
		return ids.length ? q.from({t: tracksCollection}).where(({t}) => inArray(t.id, ids)) : null
	})
	const tracksById = $derived(
		new Map(
			/** @type {import('#lib/types.js').Track[]} */ (tracksQuery.data ?? []).map((t) => [t.id, t])
		)
	)
	const MAX_DECK_ROWS = 2
	const listeners = $derived(channelPresence[channel.slug]?.broadcast ?? 0)
	const isListening = $derived(
		!!findListeningDeck(appState.decks, appState.active_deck_id, channel.id)
	)

	// A clock for the elapsed times; a second is enough
	let now = $state(Date.now())
	$effect(() => {
		const id = setInterval(() => (now = Date.now()), 1000)
		return () => clearInterval(id)
	})

	$effect(() => {
		const slug = channel.slug
		watchPresence(slug)
		return () => unwatchPresence(slug)
	})

	const rows = $derived.by(() => {
		void now
		return decks.map((deck) => {
			const track = deck?.track_id ? tracksById.get(deck.track_id) : undefined
			// Saved in the broadcasting channel: the title opens it there. Anything else
			// (another channel's track, an unsaved one found via Discogs) stays plain text.
			const href =
				track?.id && track.slug === channel.slug
					? resolve('/[slug]/tracks/[tid]/(tabs)', {slug: channel.slug, tid: track.id})
					: undefined
			return {
				title: track?.title ?? deck?.track_title,
				href,
				playing: deck?.is_playing ?? true,
				position: deck ? calculateSeekTime(deck, {duration: track?.duration}) : undefined
			}
		})
	})
	const liveMinutes = $derived(
		Math.max(
			0,
			Math.floor((now - Date.parse(broadcast.created_at ?? broadcast.track_played_at)) / 60000)
		)
	)
	const liveFor = $derived(
		liveMinutes < 60
			? m.broadcast_card_live_minutes({count: liveMinutes})
			: m.broadcast_card_live_hours({
					hours: Math.floor(liveMinutes / 60),
					minutes: liveMinutes % 60
				})
	)
</script>

<article
	class="broadcast-card"
	data-playing={rows.some((row) => row.playing)}
	data-single={rows.length === 1}
>
	<a href={resolve('/[slug]', {slug: channel.slug})}>
		<ChannelAvatar id={channel.image} alt={channel.name} />
	</a>
	<header>
		<a href={resolve('/[slug]', {slug: channel.slug})}>@{channel.slug}</a>
		<small><mark>{m.status_live_short()}</mark> {liveFor}</small>
	</header>
	<button
		type="button"
		class="btn"
		class:primary={!isListening}
		aria-pressed={isListening}
		onclick={() => joinBroadcast(appState.active_deck_id, channel.id)}
	>
		<Icon icon="signal" />
		{isListening ? m.broadcast_card_listening() : m.broadcasts_join()}
	</button>
	<ul>
		{#each rows.slice(0, MAX_DECK_ROWS) as row, i (i)}
			<li data-playing={row.playing}>
				<span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>
				{#if row.href && row.title}
					<a class="title" href={row.href}>{row.title}</a>
				{:else}
					<span class="title">{row.title ?? m.broadcast_card_between_tracks()}</span>
				{/if}
				{#if row.position != null}<time>{formatDuration(row.position)}</time>{/if}
			</li>
		{/each}
	</ul>
	{#if rows.length > MAX_DECK_ROWS || listeners}
		<footer>
			{#if rows.length > MAX_DECK_ROWS}
				<small>{m.broadcast_card_more_decks({count: rows.length - MAX_DECK_ROWS})}</small>
			{/if}
			{#if listeners}
				<small>
					<Icon icon="users" size={14} />
					{listeners === 1
						? m.presence_count_listener_one({count: listeners})
						: m.presence_count_listener_other({count: listeners})}
				</small>
			{/if}
		</footer>
	{/if}
</article>

<style>
	.broadcast-card {
		display: grid;
		grid-template-columns: 3rem 1fr auto;
		grid-template-areas:
			'avatar header action'
			'track track track'
			'footer footer footer';
		align-items: center;
		gap: var(--space-1) var(--space-2);
		width: min(20rem, 85vw);
		padding: var(--space-2);
		border: 1px solid var(--accent-6);
		border-radius: var(--border-radius);
		background: linear-gradient(135deg, var(--accent-3), var(--color-card) 60%);

		> a {
			grid-area: avatar;
			position: relative;
			display: flex;
			/* Same corners as the image, so the ring hugs it instead of floating round it */
			border-radius: var(--media-radius);
			/* The ring breathes while the deck plays */
			outline: 2px solid var(--accent-9);
			outline-offset: 2px;
		}
	}

	header {
		grid-area: header;
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-width: 0;

		a {
			font-weight: 600;
			text-decoration: none;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		small {
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
			color: var(--gray-10);
		}

		mark {
			padding: 0 var(--space-1);
			border-radius: var(--border-radius);
			background: light-dark(var(--accent-9), var(--accent-7));
			color: light-dark(var(--gray-1), var(--gray-12));
			font-weight: 700;
		}
	}

	.broadcast-card > button {
		grid-area: action;
		min-height: 44px;
	}

	ul {
		grid-area: track;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
		min-width: 0;
		/* Two deck lines, used or not, so every card is as tall */
		height: calc(2lh + var(--space-1));
		overflow: hidden;
	}

	/* A single deck may use both lines for a long title */
	[data-single='true'] li {
		align-items: flex-start;

		.title {
			white-space: normal;
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
		}

		.bars {
			margin-top: 0.3lh;
		}
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		min-width: 0;

		.title {
			flex: 1;
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}

		a.title {
			color: inherit;
			text-decoration: none;

			&:hover,
			&:focus-visible {
				text-decoration: underline;
			}
		}

		time {
			font-variant-numeric: tabular-nums;
			font-size: var(--font-3);
			color: var(--gray-10);
		}
	}

	footer {
		grid-area: footer;
		display: flex;
		align-items: center;
		justify-content: flex-start;

		gap: var(--space-2);

		small {
			display: inline-flex;
			align-items: center;
			gap: var(--space-1);
			color: var(--gray-10);
		}
	}

	.bars {
		display: inline-flex;
		align-items: flex-end;
		gap: 2px;
		height: 0.9em;
		flex-shrink: 0;

		i {
			width: 3px;
			height: 40%;
			background: var(--accent-9);
			border-radius: 1px;
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.broadcast-card[data-playing='true'] {
			> a {
				animation: breathe 2.4s ease-in-out infinite;
			}
		}

		li[data-playing='true'] {
			.bars i {
				animation: bar 0.9s ease-in-out infinite alternate;
			}

			.bars i:nth-child(2) {
				animation-delay: -0.3s;
			}

			.bars i:nth-child(3) {
				animation-delay: -0.6s;
			}
		}
	}

	@keyframes breathe {
		50% {
			outline-offset: 4px;
			outline-color: var(--accent-6);
		}
	}

	@keyframes bar {
		from {
			height: 20%;
		}
		to {
			height: 100%;
		}
	}
</style>
