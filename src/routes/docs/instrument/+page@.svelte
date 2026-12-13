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
	import {
		parseSource,
		parseView,
		serializeSource,
		serializeView,
		viewFromUrl,
		viewToUrl,
		type View,
		type ViewSource
	} from '#lib/views.js'
	import {createView, viewsCollection, type SavedView} from '#lib/collections/views.js'
	import {copyToClipboard} from '#lib/share.js'
	import {queryView} from '#lib/views.svelte.js'

	type Place = 'start' | 'choose' | 'tags' | 'channels' | 'station' | 'records' | 'now' | 'saved'
	type Target = {to: Place; label: string; source?: ViewSource; options?: Omit<View, 'sources'>}
	type Choice = Target & {icon: string; image?: string; track?: Track; savedView?: SavedView}
	const explore: Choice = {icon: 'code-branch', label: 'Play …', to: 'choose'}
	const tag = (name: string): Choice => ({
		icon: 'hash',
		label: '#' + name,
		to: 'records',
		source: {tags: [name], tagsMode: 'all'}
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
		const shared = new URLSearchParams(location.search).get('view')
		if (shared) openView(parseView(shared))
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
	const view: View = $derived({...here.options, sources: [here.source ?? {}]})
	const saved = useLiveQuery(viewsCollection)
	const uri = $derived(serializeView(view))
	const isSaved = $derived(saved.data.some((v) => v.uri === uri))
	let feedback = $state('')
	let mix = $state<string[] | null>(null)
	const parts = $derived.by(() => {
		const s = here.source
		return (
			mix ?? [
				...(s?.channels ?? []).map((c) => '@' + c),
				...(s?.tags ?? []).map((t) => '#' + t),
				...(s?.mention ? ['mention:@' + s.mention] : []),
				...(s?.search ? [s.search] : [])
			]
		)
	})
	const results = queryView(() => view, {keepPrevious: false})
	const exit = $derived.by(() => {
		const slug = here.source?.channels?.[0]
		if (here.to === 'station' && slug) return resolve('/[slug]', {slug})
		if (here.source) return viewToUrl(resolve('/search'), view)
		if (here.to === 'channels' || here.to === 'tags') return resolve(`explore/${here.to}`)
		if (here.to === 'choose' || here.to === 'saved') return resolve('/search')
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
			{icon: 'hash', label: 'Tags', to: 'tags'},
			...(saved.data.length ? [{icon: 'favorite-fill', label: 'Saved', to: 'saved' as const}] : [])
		],
		saved: () =>
			saved.data.map((savedView) => ({
				icon: 'favorite-fill',
				label: savedView.name,
				to: 'records',
				savedView
			})),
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
	const choices = $derived.by(() => {
		if (!mix || here.to === 'tags' || here.to === 'channels') return graph[here.to]()
		const tracks = here.to === 'now' && current ? [current] : matches
		const slugs = new Set(tracks.flatMap((t) => (t.slug ? [t.slug] : [])))
		const related = [
			...Array.from(slugs, (s) => station(s)),
			...links('', tracks),
			...graph.channels().slice(0, 2),
			...graph.tags(),
			...graph.channels()
		]
		return [
			...new Map(related.filter((o) => !parts.includes(o.label)).map((o) => [o.label, o])).values()
		]
	})
	let mixOffset = $state(0)
	const pageOffset = $derived(mix ? mixOffset : here.offset)
	const offset = $derived(pageOffset < choices.length ? pageOffset : 0)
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
		const start = offset + batch < choices.length ? offset + batch : 0
		if (mix) mixOffset = start
		else here.offset = start
		if (here.to === 'channels' && !start) void drawChannels()
	}
	function openView({sources, ...options}: View) {
		if (sources.length !== 1) {
			feedback = 'One source at a time'
			return
		}
		const source = sources[0]
		const label = serializeSource(source)
		const stationOnly =
			source.channels?.length === 1 &&
			Object.keys(source).length === 1 &&
			!Object.values(options).some(Boolean)
		visit(!label ? 'choose' : stationOnly ? 'station' : 'records', label, source, options)
	}
	function combine(labels: string[]) {
		if (!labels.length) return visit('choose')
		// R4 unions channels and intersects tags within a single source.
		const source = parseSource([...new Set(labels)].join(' '))
		openView({...here.options, offset: undefined, sources: [source]})
	}
	function back() {
		feedback = ''
		if (mix) mix = null
		else trail.pop()
	}
	function search(form: HTMLFormElement) {
		const input = form.querySelector('input')
		const text = input?.value.trim()
		if (!text) return
		if (mix) combine([...mix, text])
		else {
			const url = text.startsWith('http') && URL.canParse(text) ? new URL(text) : null
			try {
				openView(
					url?.searchParams.has('q')
						? viewFromUrl(url)
						: parseView(url?.searchParams.get('view') ?? text)
				)
			} catch {
				feedback = 'Invalid view link'
			}
		}
		input?.blur()
	}
	async function share() {
		feedback = ''
		const url = new URL(location.pathname, location.origin)
		url.searchParams.set('view', uri)
		if (navigator.clipboard && (await copyToClipboard(url.href).catch(() => false)))
			feedback = 'Link copied'
		else window.prompt('Copy this link', url.href)
	}
	function visit(to: Place, label = '', source?: ViewSource, options?: Target['options']) {
		mix = null
		feedback = ''
		trail.push({to, label, source, options, offset: 0})
	}
	function take({to, label, track, source, savedView}: Choice) {
		if (savedView) return openView(parseView(savedView.uri))
		if (mix && source) {
			if (!mix.length) mix = [label]
			else if (!mix.includes(label)) combine([...mix, label])
			return
		}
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
	let drag = $state<{item: string; x: number; y: number; over?: string}>()
	function grab(event: PointerEvent & {currentTarget: HTMLButtonElement}) {
		const el = event.currentTarget
		const item = el.dataset.token
		if (!item || !event.isPrimary || event.button !== 0) return
		el.setPointerCapture(event.pointerId)
		el.onpointermove = ({clientX: x, clientY: y}) => {
			if (!drag && Math.hypot(x - event.clientX, y - event.clientY) < 8) return
			const over = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-token]')
				?.dataset.token
			drag = {item, x, y, over}
		}
		el.onlostpointercapture = el.onpointercancel = () => {
			drag = undefined
			el.onpointermove = null
		}
		el.onpointerup = () => {
			if (!drag) return
			const stop = (e: Event) => e.stopImmediatePropagation()
			el.addEventListener('click', stop, {once: true, capture: true})
			setTimeout(() => el.removeEventListener('click', stop, true), 350)
			const {over} = drag
			drag = undefined
			if (over && item !== over) {
				if (parts.includes(item) && parts.includes(over)) return
				const extend = mix || parts.includes(over) || parts.includes(item)
				combine([...(extend ? parts : []), item, over])
			} else if (!over && el.hasAttribute('data-part')) combine(parts.filter((p) => p !== item))
		}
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
	{#if drag}<output style:left={drag.x + 'px'} style:top={drag.y + 'px'}>{drag.item}</output>{/if}
	<section style:--columns={columns}>
		{#if deck?.playlist_track}
			<VolumeControl deckId={deck.id} />
			{@const slug = current?.slug}
			{@const image = channelArt(slug)}
			<nav aria-label="Player">
				<button
					disabled={!slug}
					aria-label={`@${slug}`}
					data-token={slug ? '@' + slug : undefined}
					onpointerdown={grab}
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
				<button type="button" aria-label="Back" title="Back" onclick={back}>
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
				{#key mix ?? here}
					<input
						type="search"
						name="q"
						aria-label="Find music"
						placeholder={mix ? 'Add #tag or @channel' : 'Search, #tag, @channel'}
						value={!mix && here.source ? here.label : ''}
					/>{/key}
				<button aria-label="Search"><Icon icon="search" size={24} /></button>
				<button
					type="button"
					aria-label="Combine"
					title="Combine tags and channels"
					aria-pressed={!!mix}
					onclick={() => {
						mixOffset = here.to === 'tags' || here.to === 'channels' ? here.offset : 0
						mix = mix ? null : parts
						feedback = ''
					}}
				>
					<Icon icon={mix ? 'close' : 'add'} size={24} />
				</button>
			</form>
			{#if parts.length || mix}
				<aside aria-label="View">
					{#each parts as part (part)}
						<button
							data-token={part}
							data-part
							onpointerdown={grab}
							class:over={drag?.over === part}
							aria-label={`Remove ${part}`}
							onclick={() => combine(parts.filter((p) => p !== part))}
						>
							{part} ×
						</button>
					{/each}
					{#if mix}<small>{parts.length ? 'Add another' : 'Drag together or tap two'}</small>
					{:else}
						<div>
							<button
								title="Save view"
								aria-label="Save view"
								disabled={isSaved}
								onclick={() => {
									createView(here.label, view)
									feedback = 'Saved'
								}}
							>
								<Icon icon={isSaved ? 'favorite-fill' : 'favorite'} />
							</button>
							<button title="Copy link" aria-label="Copy link" onclick={share}>
								<Icon icon="share" />
							</button>
						</div>
					{/if}
				</aside>
			{/if}
			{#if feedback}<small role="status">{feedback}</small>{/if}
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
			{#each visible as choice, i (choice.track?.id ?? choice.savedView?.id ?? choice.label)}
				<button
					style:--slot={slot(i)}
					data-token={choice.source ? choice.label : undefined}
					onpointerdown={grab}
					class:over={drag?.over === choice.label && drag.item !== choice.label}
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
				<button onclick={back}>{loading ? '…' : 'No matches · Back'}</button>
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
	section > div {
		flex-wrap: wrap;
	}
	.many span {
		width: min(20vw, 5.25rem);
	}
	.many button {
		gap: 0.4rem;
	}
	section > div,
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
	section > div button {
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
	[data-token] span,
	[data-part] {
		touch-action: none;
		cursor: grab;
	}
	aside {
		display: flex;
		align-items: center;
		justify-content: center;
		flex-wrap: wrap;
		gap: 0.3rem;
	}
	aside div {
		display: flex;
	}
	aside button,
	form button:not(:first-child) {
		min-height: 44px;
		min-width: 44px;
		border-radius: 2rem;
	}
	[data-part],
	[aria-pressed='true'],
	output {
		background: var(--color-control);
	}
	.over span,
	[data-part].over {
		outline: 3px solid currentColor;
		outline-offset: 3px;
	}
	@media (width < 370px) {
		[data-part] {
			padding-inline: 0.3rem;
			font-size: 0.85rem;
		}
	}
	[role='status'] {
		position: fixed;
		bottom: 4rem;
		background: var(--color-control);
		padding: 0.5rem 1rem;
		border-radius: 2rem;
		pointer-events: none;
		animation: fade 2.5s forwards;
	}
	@keyframes fade {
		80% {
			opacity: 1;
		}
		to {
			opacity: 0;
		}
	}
	output {
		position: fixed;
		translate: -50% -120%;
		border-radius: 2rem;
		padding: 0.7rem;
		z-index: 2;
		pointer-events: none;
		box-shadow: var(--shadow-modal);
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
