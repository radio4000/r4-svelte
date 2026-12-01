<script>
	/** A live broadcast: the channel, what it plays right now and for how long, who listens, and a button to listen along. */
	import {resolve} from '$app/paths'
	import {appState} from '#lib/app-state.svelte.js'
	import {joinBroadcast} from '#lib/broadcast.js'
	import {calculateSeekTime} from '#lib/broadcast-utils.js'
	import {formatDuration} from '#lib/dates.js'
	import {findListeningDeck} from '#lib/deck.js'
	import {eq} from '@tanstack/db'
	import {tracksCollection} from '#lib/collections/tracks.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import Icon from '#lib/components/icon.svelte'
	import * as m from '#lib/paraglide/messages.js'

	/** @type {{broadcast: import('#lib/types.js').BroadcastWithChannel}} */
	let {broadcast} = $props()

	const channel = $derived(broadcast.channels)
	const deck = $derived(broadcast.decks?.[0])
	// Decks carry only the track id; the title and duration come from the track
	const trackQuery = useLiveQuery((q) => {
		const id = deck?.track_id
		return id ? q.from({t: tracksCollection}).where(({t}) => eq(t.id, id)) : null
	})
	const track = $derived(
		/** @type {import('#lib/types.js').Track | undefined} */ (trackQuery.data?.[0])
	)
	const title = $derived(track?.title ?? deck?.track_title)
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

	const position = $derived.by(() => {
		void now
		return deck ? calculateSeekTime(deck, {duration: track?.duration}) : undefined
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

<article class="broadcast-card" data-playing={deck?.is_playing ?? true}>
	<a href={resolve('/[slug]', {slug: channel.slug})}>
		<ChannelAvatar id={channel.image} alt={channel.name} />
	</a>
	<header>
		<a href={resolve('/[slug]', {slug: channel.slug})}>@{channel.slug}</a>
		<small><mark>{m.status_live_short()}</mark> {liveFor}</small>
	</header>
	<p>
		<span class="bars" aria-hidden="true"><i></i><i></i><i></i></span>
		<span class="title">{title ?? m.broadcast_card_between_tracks()}</span>
		{#if position != null}<time>{formatDuration(position)}</time>{/if}
	</p>
	<footer>
		{#if listeners}
			<small>
				<Icon icon="users" size={14} />
				{listeners === 1
					? m.presence_count_listener_one({count: listeners})
					: m.presence_count_listener_other({count: listeners})}
			</small>
		{/if}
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
	</footer>
</article>

<style>
	.broadcast-card {
		display: grid;
		grid-template-columns: 3rem 1fr;
		grid-template-areas:
			'avatar header'
			'track track'
			'footer footer';
		gap: var(--space-1) var(--space-2);
		width: min(18rem, 80vw);
		padding: var(--space-2);
		border: 1px solid var(--accent-6);
		border-radius: var(--border-radius);
		background: linear-gradient(135deg, var(--accent-3), var(--gray-2) 60%);

		> a {
			grid-area: avatar;
			position: relative;
			border-radius: 50%;
			/* The avatar breathes while the deck plays */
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

	p {
		grid-area: track;
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin: 0;
		min-width: 0;

		.title {
			flex: 1;
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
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
		justify-content: space-between;

		button {
			margin-inline-start: auto;
		}
		gap: var(--space-1);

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
