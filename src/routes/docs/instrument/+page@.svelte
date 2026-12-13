<script lang="ts">
	import {onMount} from 'svelte'
	import {goto} from '$app/navigation'
	import {resolve} from '$app/paths'
	import {extractTokens} from '@radio4000/sdk'
	import {ensureActiveDeck, loadDeckView, next, playTrack, togglePlayPause} from '#lib/api.js'
	import {appState} from '#lib/app-state.svelte.js'
	import {getFeaturedPool, pickFeatured} from '#lib/collections/featured.js'
	import {fetchTopTags} from '#lib/collections/tags.js'
	import {tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import Icon from '#lib/components/icon.svelte'
	import type {Channel, Track} from '#lib/types.js'
	import {channelAvatarUrl, seededRandom, shuffleArray, trackImageUrl} from '#lib/utils.js'
	import type {View, ViewSource} from '#lib/views.js'
	import {queryView} from '#lib/views.svelte.js'

	type Place = 'start' | 'choose' | 'tags' | 'channels' | 'records' | 'now'
	type Target = {to: Place; label: string; source?: ViewSource}
	type Choice = Target & {icon: string; image?: string; track?: Track}
	const explore: Choice = {icon: 'code-branch', label: 'Play …', to: 'choose'}
	const tag = (name: string): Choice => ({
		icon: 'hash',
		label: '#' + name,
		to: 'records',
		source: {tags: [name]}
	})
	const station = (slug: string, image?: string | null): Choice => ({
		icon: 'radio',
		label: '@' + slug,
		to: 'records',
		source: {channels: [slug]},
		image: image ? channelAvatarUrl(image) : undefined
	})
	const cover = (image?: string) => (image ? `url("${image}")` : undefined)
	function artwork(track?: Track) {
		return track?.provider === 'youtube' && track.media_id
			? trackImageUrl(track.media_id)
			: undefined
	}

	let tags = $state.raw<string[]>([])
	let channels = $state.raw<Channel[]>()
	onMount(() => {
		fetchTopTags()
			.then((names) => (tags = shuffleArray(names)))
			.catch(() => (tags = ['dub', 'jazz', 'house']))
		getFeaturedPool().then((pool) => (channels = pickFeatured(pool)))
	})
	const deck = $derived(appState.decks[appState.active_deck_id])
	const current = $derived.by(() => {
		watchTracks()
		return deck?.playlist_track ? tracksCollection.get(deck.playlist_track) : undefined
	})
	const trail = $state<(Target & {offset: number})[]>([{to: 'start', label: '', offset: 0}])
	const here = $derived(trail.at(-1)!)
	const seed: View = $derived({sources: [tags.length ? {tags: [tags[0]]} : {}]})
	const surprise = queryView(() => seed)
	const picks = $derived(surprise.tracks.filter((t) => !t.playback_error))
	const view: View = $derived({sources: [here.source ?? {}]})
	const results = queryView(() => view)
	// Never offer a previous branch's cached rows while the next one loads.
	const matches = $derived(
		results.tracks.filter(
			(t) =>
				!t.playback_error &&
				(!here.source?.channels || t.slug === here.source.channels[0]) &&
				(!here.source?.tags || here.source.tags.every((name) => t.tags?.includes(name)))
		)
	)

	const graph: Record<Place, () => Choice[]> = {
		start: () => [explore, {icon: 'play-fill', label: 'Just play', to: 'now'}],
		choose: () => [
			{icon: 'radio', label: 'Channels', to: 'channels'},
			{icon: 'hash', label: 'Tags', to: 'tags'}
		],
		channels: () => (channels ?? []).map((c) => station(c.slug, c.image)),
		tags: () => tags.map(tag),
		records: () =>
			matches.map((track) => ({
				icon: 'play-fill',
				label: track.title,
				to: 'now',
				image: artwork(track),
				track
			})),
		now: () => [
			...(current?.slug
				? [station(current.slug, channels?.find((c) => c.slug === current.slug)?.image)]
				: []),
			...extractTokens(current?.description ?? '').tags.map(tag),
			explore
		]
	}
	const loading = $derived(
		results.loading || (here.to === 'channels' && !channels) || (here.to === 'tags' && !tags.length)
	)
	const choices = $derived(graph[here.to]())
	const offset = $derived(here.offset < choices.length ? here.offset : 0)
	const visible = $derived(choices.slice(offset, offset + 3))

	function visit(to: Place, label = '', source?: ViewSource) {
		trail.push({to, label, source, offset: 0})
	}
	function take({to, label, track, source}: Choice) {
		if (to !== 'now') return visit(to, label, source)
		const pool = track ? matches : picks
		const pick = track ?? pool[Math.floor(Math.random() * pool.length)]
		if (!pick) return
		const {id} = ensureActiveDeck()
		loadDeckView(
			id,
			track ? view : seed,
			pool.map((t) => t.id)
		)
		void playTrack(id, pick.id, null, 'user_click_track')
		visit('now')
	}
</script>

<svelte:head><title>Instrument · Radio4000</title></svelte:head>

<dialog
	aria-label="Radio4000 instrument"
	{@attach (d) => {
		d.showModal()
		d.focus()
	}}
	onclose={() => goto(resolve('docs'))}
>
	<section>
		{#if deck?.playlist_track}
			<nav aria-label="Player" class:central={here.to === 'now'}>
				{#if here.to === 'now'}<button aria-label="Back" onclick={() => trail.pop()}
						><Icon icon="arrow-left" /></button
					>{/if}
				<button
					aria-label={deck.is_playing ? 'Pause' : 'Play'}
					onclick={() => togglePlayPause(deck.id)}
				>
					<span class:playing={deck.is_playing} style:background-image={cover(artwork(current))}>
						<Icon
							icon={deck.is_playing ? 'pause' : 'play-fill'}
							size={here.to === 'now' ? 32 : 18}
						/>
					</span>
				</button>
				<button onclick={() => (here.to === 'now' ? togglePlayPause(deck.id) : visit('now'))}
					>{current?.title ?? '…'}</button
				>
				<button aria-label="Next" onclick={() => next(deck.id, 'user_next')}
					><Icon icon="next-fill" /></button
				>
			</nav>
		{/if}
		{#if trail.length > 1}
			{#if here.to !== 'now' || !deck?.playlist_track}
				<button aria-label={`Back ${here.label}`} onclick={() => trail.pop()}
					><Icon icon="arrow-left" />{here.label}</button
				>
			{/if}
			<svg
				aria-hidden="true"
				viewBox="0 0 300 48"
				width="100%"
				height="48"
				preserveAspectRatio="none"
			>
				{#each visible as _, i (i)}
					{@const x = 150 + (i - (visible.length - 1) / 2) * 100}
					<path d={`M150 0 C150 30 ${x} 12 ${x} 48`} fill="none" stroke="currentColor" />
				{/each}
			</svg>
		{/if}
		<div>
			{#each visible as choice (choice.track?.id ?? choice.label)}
				<button
					onclick={() => take(choice)}
					disabled={choice.to === 'now' && !choice.track && !picks.length}
				>
					<span
						data-icon={choice.icon}
						style:background-image={cover(choice.image)}
						style:--hue={seededRandom(choice.label)() * 360}
					>
						<Icon icon={choice.icon} size={30} />
					</span>
					{choice.label}
				</button>
			{:else}
				<button onclick={() => trail.pop()}>{loading ? '…' : 'No matches · Back'}</button>
			{/each}
		</div>
		{#if choices.length > 3}
			<button
				aria-label="More"
				onclick={() => (here.offset = offset + 3 < choices.length ? offset + 3 : 0)}
				><Icon icon="shuffle" /></button
			>
		{/if}
	</section>
</dialog>

<style>
	dialog {
		outline: none;
		width: 100%;
		height: 100%;
		max-width: none;
		max-height: none;
		border: 0;
		background: var(--color-interface);
		color: inherit;
		padding: 0;
	}
	section {
		min-height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: safe center;
		width: min(96vw, 36rem);
		margin: auto;
		padding-block: 2rem;
	}
	div,
	nav {
		display: flex;
		justify-content: center;
		width: 100%;
	}
	nav {
		margin-bottom: 1.5rem;
		align-items: center;
	}
	.central {
		margin: 0;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.central button:nth-child(3) {
		order: 1;
		width: 100%;
		font-size: var(--font-6);
	}
	button {
		background: transparent;
		border: none;
		height: auto;
		min-height: 44px;
		min-width: 44px;
		white-space: normal;
		overflow-wrap: anywhere;
		color: inherit;
		flex-shrink: 1;
		gap: 0.5rem;
	}
	div button {
		flex-direction: column;
		width: calc(100% / 3);
		gap: 1rem;
		justify-content: flex-start;
		padding: 0.25rem;
		font-size: var(--font-4);
	}
	svg {
		opacity: 0.4;
	}
	span {
		display: grid;
		place-items: center;
		width: min(26vw, 8rem);
		aspect-ratio: 1;
		border-radius: 50%;
		color: #202023;
		background: #ff7358 center/cover;
		position: relative;
		isolation: isolate;
		transition: transform 0.2s;
	}
	span::before {
		content: '';
		pointer-events: none;
		position: absolute;
		inset: 0;
		border-radius: inherit;
		background: repeating-radial-gradient(circle, #1111 0 1px, transparent 1px 5px);
		z-index: -1;
	}
	[data-icon='radio'],
	[data-icon='code-branch'] {
		background-color: #93b5ff;
	}
	[data-icon='code-branch'] {
		box-shadow:
			-0.55rem -0.65rem #9ed5a5,
			0.55rem -0.65rem #ffd461;
	}
	[data-icon='hash'] {
		background-color: oklch(82% 0.16 var(--hue));
	}
	span :global(i) {
		background: #fffaf0;
		padding: 0.5rem;
		border-radius: 50%;
	}
	nav span {
		width: 4.5rem;
	}
	.central span {
		width: min(38vw, 11rem);
	}
	button:disabled span {
		opacity: 0.45;
	}
	button:is(:hover, :focus-visible) span {
		transform: scale(1.09) rotate(-8deg);
	}
	button:active span {
		transform: scale(0.92);
	}
	@media (prefers-reduced-motion: no-preference) {
		div button {
			animation: grow 0.25s var(--ease-out);
		}
		@keyframes grow {
			from {
				scale: 0.8;
				opacity: 0;
			}
		}
		.playing::before {
			border: 3px dashed currentColor;
			animation: spin 14s linear infinite;
		}
		@keyframes spin {
			to {
				rotate: 1turn;
			}
		}
	}
</style>
