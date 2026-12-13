<script lang="ts">
	import {onMount} from 'svelte'
	import {goto} from '$app/navigation'
	import {resolve} from '$app/paths'
	import {extractTokens, sdk} from '@radio4000/sdk'
	import {inArray} from '@tanstack/db'
	import {
		ensureActiveDeck,
		getMediaPlayer,
		loadDeckView,
		next,
		playTrack,
		togglePlayPause
	} from '#lib/api.js'
	import {appState} from '#lib/app-state.svelte.js'
	import {channelsCollection} from '#lib/collections/channels.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {fetchTopTags} from '#lib/collections/tags.js'
	import {tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import Icon from '#lib/components/icon.svelte'
	import LinkEntities from '#lib/components/link-entities.svelte'
	import Tag from '#lib/components/tag.svelte'
	import VolumeControl from '#lib/components/volume-control.svelte'
	import type {Track} from '#lib/types.js'
	import {channelAvatarUrl, seededRandom, shuffleArray, trackImageUrl} from '#lib/utils.js'
	import {parseSource, viewToUrl, type View, type ViewSource} from '#lib/views.js'
	import {queryView} from '#lib/views.svelte.js'

	type Place = 'start' | 'choose' | 'tags' | 'channels' | 'station' | 'records' | 'now'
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
		to: 'station',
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
	let channels = $state.raw<Choice[]>()
	async function drawChannels() {
		const {data} = await sdk.supabase
			.from('random_channels_with_tracks')
			.select('slug,image')
			.gt('track_count', 0)
			.limit(60)
		channels = (data ?? []).flatMap((c) => (c.slug ? [station(c.slug, c.image)] : []))
	}
	onMount(() => {
		fetchTopTags(96)
			.then((names) => (tags = shuffleArray(names)))
			.catch(() => (tags = ['dub', 'jazz', 'house']))
		void drawChannels()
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
	const results = queryView(() => view, {keepPrevious: false})
	const exit = $derived.by(() => {
		const slug = here.source?.channels?.[0]
		if (here.to === 'station' && slug) return resolve('/[slug]', {slug})
		if (here.source) return viewToUrl(resolve('/search'), view)
		if (here.to === 'channels' || here.to === 'tags') return resolve(`explore/${here.to}`)
		if (here.to === 'choose') return resolve('/search')
		return current?.slug
			? resolve('/[slug]/tracks/[tid]/(tabs)', {slug: current.slug, tid: current.id})
			: resolve('/')
	})
	let video = $state(false)
	// Use the top layer without moving or reloading the playing iframe.
	$effect(() => {
		if (!video || current?.provider !== 'youtube') return
		const screen = getMediaPlayer(deck.id)?.closest('media-controller')
		if (!(screen instanceof HTMLElement)) return
		screen.popover = 'manual'
		screen.showPopover()
		return () => {
			screen.popover = null
		}
	})
	// Never offer a previous branch's cached rows while the next one loads.
	const matches = $derived(
		results.tracks.filter(
			(t) =>
				!t.playback_error &&
				(!here.source?.channels ||
					here.source.channels.some((s) => s.toLowerCase() === t.slug?.toLowerCase())) &&
				(!here.source?.tags || here.source.tags.every((name) => t.tags?.includes(name)))
		)
	)

	function links(description: string | null | undefined, tracks: Track[], slug?: string | null) {
		const tokens = extractTokens(description ?? '')
		const mentions = new Set([...tokens.mentions, ...tracks.flatMap((t) => t.mentions ?? [])])
		const hashtags = new Set([...tokens.tags, ...tracks.flatMap((t) => t.tags ?? [])])
		const stations = [...mentions].filter((m) => m !== slug).map((m) => station(m))
		return [...stations, ...Array.from(hashtags, tag)]
	}
	const graph: Record<Place, () => Choice[]> = {
		start: () => [explore, {icon: 'play-fill', label: 'Just play', to: 'now'}],
		choose: () => [
			{icon: 'radio', label: 'Channels', to: 'channels'},
			{icon: 'hash', label: 'Tags', to: 'tags'}
		],
		channels: () => channels ?? [],
		station: () => {
			const slug = here.source?.channels?.[0]
			const c = results.channels.find((c) => c.slug === slug)
			const branches = links(c?.description, matches, slug)
			if (!branches.length) return graph.records()
			return [
				{
					...here,
					icon: 'code-branch',
					to: 'records',
					image: c?.image ? channelAvatarUrl(c.image) : undefined
				},
				...branches
			]
		},
		tags: () => tags.map(tag),
		records: () => {
			const word = here.source?.search?.toLowerCase()
			const records = matches.map<Choice>((track) => ({
				icon: 'play-fill',
				label: track.title,
				to: 'now',
				image: artwork(track),
				track
			}))
			if (word && matches.some((t) => t.tags?.includes(word))) records.unshift(tag(word))
			return records
		},
		now: () => [...links(current?.description, current ? [current] : [], current?.slug), explore]
	}
	const loading = $derived(
		results.loading || (here.to === 'channels' && !channels) || (here.to === 'tags' && !tags.length)
	)
	const choices = $derived(graph[here.to]())
	const offset = $derived(here.offset < choices.length ? here.offset : 0)
	let width = $state(0)
	const columns = $derived(width >= 720 && choices.length > 3 ? 5 : 3)
	const batch = $derived(columns * 2)
	const visible = $derived(choices.slice(offset, offset + batch))
	const slot = (i: number) => (i % columns) - (Math.min(columns, visible.length) - 1) / 2
	const covers = useLiveQuery((q) => {
		const slugs = visible.flatMap((o) =>
			o.to === 'station' && !o.image ? (o.source?.channels ?? []) : []
		)
		if (current?.slug) slugs.push(current.slug)
		return slugs.length
			? q.from({c: channelsCollection}).where(({c}) => inArray(c.slug, slugs))
			: null
	})
	function channelArt(slug?: string | null) {
		const image = covers.data?.find((c) => c.slug === slug)?.image
		return image ? channelAvatarUrl(image) : undefined
	}

	function more() {
		here.offset = offset + batch < choices.length ? offset + batch : 0
		if (here.to === 'channels' && !here.offset) void drawChannels()
	}
	function search(form: HTMLFormElement) {
		const input = form.querySelector('input')
		if (!input) return
		const label = input.value.trim()
		if (!label) return
		const source = parseSource(label)
		visit(
			source.channels?.length === 1 && Object.keys(source).length === 1 ? 'station' : 'records',
			label,
			source
		)
		input.blur()
	}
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
<svelte:window bind:innerWidth={width} />

<dialog
	aria-label="Radio4000 instrument"
	{@attach (d) => {
		d.showModal()
		d.focus()
	}}
	onclose={() => goto(exit)}
>
	<a href={exit} title="Open in Radio4000">↗ R4</a>
	<section style:--columns={columns}>
		{#if deck?.playlist_track}
			<VolumeControl deckId={deck.id} />
			{@const slug = current?.slug}
			{@const image = channelArt(slug)}
			<nav aria-label="Player">
				<button
					disabled={!slug}
					aria-label={`@${slug}`}
					title={`@${slug}`}
					onclick={() => slug && take(station(slug))}
				>
					<span data-icon="radio" style:background-image={cover(image)}>
						{#if !image}<Icon icon="radio" />{/if}
					</span>
				</button>
				<button
					aria-label={deck.is_playing ? 'Pause' : 'Play'}
					onclick={() => togglePlayPause(deck.id)}
				>
					<span class:playing={deck.is_playing} style:background-image={cover(artwork(current))}>
						<Icon icon={deck.is_playing ? 'pause' : 'play-fill'} size={32} />
					</span>
				</button>
				<button
					class="title"
					title={current?.title}
					onclick={() => (here.to === 'now' ? togglePlayPause(deck.id) : visit('now'))}
				>
					<small>{current?.title ?? '…'}</small>
				</button>
				{#if current?.provider === 'youtube' && typeof HTMLElement.prototype.showPopover === 'function'}
					<button
						class="flip"
						aria-label={video ? 'Show record' : 'Show video'}
						onclick={() => (video = !video)}
					>
						<Icon icon={video ? 'radio' : 'tv'} size={23} />
					</button>
				{/if}
				<button class="next" aria-label="Next" onclick={() => next(deck.id, 'user_next')}>
					<Icon icon="next-fill" size={26} />
				</button>
			</nav>
			{#key deck.playlist_track}
				<p>
					{#if slug}<Tag onclick={() => take(station(slug))}>@{slug}</Tag>{/if}
					<LinkEntities
						text={current?.description}
						onTagClick={(name) => take(tag(name))}
						onMentionClick={(name) => take(station(name))}
					/>
				</p>
			{/key}
		{/if}
		{#if trail.length > 1}
			<form
				role="search"
				onsubmit={(e) => {
					e.preventDefault()
					search(e.currentTarget)
				}}
			>
				<button type="button" aria-label="Back" title="Back" onclick={() => trail.pop()}>
					<span
						data-icon={here.source?.tags ? 'hash' : undefined}
						style:--hue={seededRandom(here.label)() * 360}
					>
						<svg
							aria-hidden="true"
							width="26"
							height="26"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
						>
							<path d="m9 4-6 6 6 6M3 10h11a6 6 0 0 1 6 6v3" />
						</svg>
					</span>
				</button>
				{#key here}
					<input
						type="search"
						name="q"
						aria-label="Find music"
						placeholder="Search, #tag, @channel"
						value={here.source ? here.label : ''}
					/>{/key}
				<button aria-label="Search"><Icon icon="search" size={24} /></button>
			</form>
			<svg
				aria-hidden="true"
				viewBox="0 0 300 48"
				width="100%"
				height="48"
				preserveAspectRatio="none"
			>
				{#each visible.slice(0, columns) as _, i (i)}
					{@const x = 150 + (slot(i) * 300) / columns}
					<path d={`M150 0 C150 30 ${x} 12 ${x} 48`} fill="none" stroke="currentColor" />
				{/each}
			</svg>
		{/if}
		<div class:many={choices.length > 3}>
			{#each visible as choice, i (choice.track?.id ?? choice.label)}
				<button
					style:--slot={slot(i)}
					onclick={() => take(choice)}
					disabled={choice.to === 'now' && !choice.track && !picks.length}
				>
					<span
						data-icon={choice.icon}
						style:background-image={cover(choice.image ?? channelArt(choice.source?.channels?.[0]))}
						style:--hue={seededRandom(choice.label)() * 360}
					>
						<Icon icon={choice.icon} size={30} />
					</span>
					<small title={choice.label}>{choice.label}</small>
				</button>
			{:else}
				<button onclick={() => trail.pop()}>{loading ? '…' : 'No matches · Back'}</button>
			{/each}
		</div>
		{#if choices.length > batch}
			<button aria-label="More" onclick={more}><Icon icon="shuffle" size={28} /></button>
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
		width: min(96vw, 44rem);
		margin: auto;
		padding-block: 2rem 4rem;
	}
	form {
		display: flex;
		align-items: center;
		max-width: 100%;
	}
	input {
		min-width: 0;
		height: 46px;
		border-radius: 2rem;
		padding-inline: 1rem;
	}
	dialog :global(.volume) {
		position: fixed;
		right: 1rem;
		bottom: max(0.25rem, env(safe-area-inset-bottom));
		width: min(9rem, 50vw - 3.25rem);
		z-index: 1;
		background: var(--color-interface);
		border-radius: 2rem;
	}
	dialog :global(.volume :is(input, media-mute-button)) {
		height: 48px;
		min-width: 44px;
		border: none;
		background: none;
	}
	div {
		flex-wrap: wrap;
	}
	.many span {
		width: min(20vw, 5.25rem);
	}
	.many button {
		gap: 0.4rem;
	}
	div,
	nav {
		display: flex;
		justify-content: center;
		width: 100%;
	}
	section:has(form, nav) {
		justify-content: flex-start;
		padding-top: max(1rem, 50svh - 15rem);
	}
	section:has(nav) {
		padding-top: max(1rem, 50svh - 25rem);
	}
	p {
		width: min(94%, 34rem);
		height: 3lh;
		margin: 0;
		overflow: auto;
		overflow-wrap: anywhere;
		white-space: pre-line;
		text-align: center;
		font-size: var(--font-4);
		line-height: 1.5;
	}
	p :global(button) {
		white-space: normal;
	}
	nav {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		grid-template-rows: minmax(152px, auto) 4.5rem;
		place-items: center;
	}
	.title {
		grid-area: 2 / 1 / 3 / -1;
		width: 100%;
		font-size: var(--font-6);
	}
	small {
		display: -webkit-box;
		line-clamp: 3;
		-webkit-line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		font: inherit;
		line-height: 1.25;
		max-width: 100%;
	}
	div small {
		height: 3.75em;
	}
	button {
		background: transparent;
		border: none;
		height: auto;
		min-height: 64px;
		min-width: 64px;
		white-space: normal;
		overflow-wrap: anywhere;
		color: inherit;
		flex-shrink: 1;
		gap: 0.5rem;
	}
	div button {
		flex-direction: column;
		width: calc(100% / var(--columns));
		gap: 1rem;
		justify-content: flex-start;
		padding: 0.25rem;
		font-size: var(--font-4);
	}
	section > svg {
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
	a {
		position: fixed;
		bottom: max(0.25rem, env(safe-area-inset-bottom));
		left: 1rem;
		z-index: 1;
		padding: 0.9rem;
		border-radius: 2rem;
		background: var(--color-interface);
		color: inherit;
	}
	.flip,
	.next {
		grid-area: 1/3;
	}
	.flip {
		align-self: end;
		min-height: 44px;
	}
	:global(media-controller.video[popover='manual']:popover-open) {
		position: fixed;
		position-anchor: --record;
		inset: auto;
		top: max(1rem, 50svh - 25rem);
		top: anchor(top);
		left: 50%;
		translate: -50%;
		margin: 0;
		width: min(52vw, 16rem);
		height: min(38vw, 11rem);
		max-height: none;
		border: 0;
		border-radius: 1rem;
		padding: 0;
		pointer-events: none;
		opacity: 1;
		overflow: hidden;
		transition: none;
	}
	nav span {
		width: min(38vw, 11rem);
	}
	nav span:not([data-icon]) {
		anchor-name: --record;
	}
	nav [data-icon='radio'] {
		width: 3.5rem;
	}
	form button span {
		width: 3rem;
	}
	form button span:not([data-icon]) {
		background: #e4dfd6;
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
		div span {
			animation: deal 0.45s cubic-bezier(0.25, 0.9, 0.3, 1.18) calc((2 + var(--slot)) * 40ms)
				backwards;
		}
		@keyframes deal {
			from {
				translate: calc(-125% * var(--slot)) 100%;
				scale: 0.25;
				rotate: -130deg;
				opacity: 0;
			}
			35% {
				opacity: 1;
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
