<script>
	import {onMount} from 'svelte'
	import {resolve} from '$app/paths'
	import {page} from '$app/state'
	import {goto} from '$app/navigation'
	import BackLink from '#lib/components/back-link.svelte'
	import Seo from '#lib/components/seo.svelte'
	import {SvelteSet} from 'svelte/reactivity'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import {analyzeChannel} from './spam-detector.js'
	import {sdk} from '@radio4000/sdk'
	import {spamDecisionsCollection} from '#lib/collections/spam-decisions.js'
	import {createQuery, keepPreviousData} from '@tanstack/svelte-query'
	import {normalizeTrackMedia} from '#lib/collections/tracks.js'
	import AdminCodeDialog from '#lib/components/admin-code-dialog.svelte'
	import {isAdmin as checkAdmin, moderate as moderateSlug} from '#lib/moderation.js'
	import {quarantinedQueryKey, fetchQuarantined} from '#lib/moderation.js'
	import {splitReview} from './review.js'

	// Review small channels, and bigger ones whose account is young: bots now add more than
	// a handful of tracks. Old big channels stay out, their tracks would be too many to load.
	const MAX_TRACK_COUNT = 10
	const YOUNG_ACCOUNT_DAYS = 730
	const MIN_CONFIDENCE = 0.5
	const TRACK_SLUG_BATCH_SIZE = 25

	// Everyone can review; only admins quarantine and see the quarantined accounts.
	const isAdmin = $derived(checkAdmin())

	function chunk(values, size) {
		const chunks = []
		for (let index = 0; index < values.length; index += size) {
			chunks.push(values.slice(index, index + size))
		}
		return chunks
	}

	async function fetchTracksForSlugs(slugs) {
		// ~100 batches: one after another took 10s+, and channels that only score on their
		// tracks were missing until then. Six at a time.
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ ([])
		const batches = chunk(slugs, TRACK_SLUG_BATCH_SIZE)
		for (const group of chunk(batches, 6)) {
			const results = await Promise.all(
				group.map((slugBatch) =>
					sdk.supabase.from('channel_tracks').select('*').in('slug', slugBatch)
				)
			)
			for (const {data, error} of results) {
				if (error) throw error
				tracks.push(.../** @type {Array<import('#lib/types.js').Track>} */ (data ?? []))
			}
		}
		return tracks.map(normalizeTrackMedia)
	}

	const channelsQuery = createQuery(() => ({
		queryKey: ['spam-angel', 'channels', MAX_TRACK_COUNT, YOUNG_ACCOUNT_DAYS],
		queryFn: async () => {
			const since = new Date(Date.now() - YOUNG_ACCOUNT_DAYS * 864e5).toISOString()
			const {data, error} = await sdk.supabase
				.from('channels_with_tracks')
				.select('*')
				.or(`track_count.lt.${MAX_TRACK_COUNT},created_at.gte.${since}`)
				.order('created_at', {ascending: false})
			if (error) throw error
			return data ?? []
		},
		staleTime: 5 * 60 * 1000
	}))

	// The quarantined accounts, from the database: whoever quarantined them, here, in r4.el
	// or in the SQL editor. Admins still see their channels, so they leave the review.
	const quarantinedQuery = createQuery(() => ({
		queryKey: quarantinedQueryKey,
		queryFn: fetchQuarantined,
		enabled: isAdmin
	}))

	const quarantined = $derived(quarantinedQuery.data ?? [])
	const quarantinedSlugs = $derived(
		new Set(quarantined.flatMap((account) => account.channel_slugs))
	)

	const review = $derived(splitReview(channelsQuery.data ?? [], quarantinedSlugs))
	const allChannels = $derived(review.channels)
	// A disabled query stays pending: wait for the quarantined accounts only as an admin.
	const loading = $derived(channelsQuery.isPending || (isAdmin && quarantinedQuery.isPending))
	const error = $derived(channelsQuery.error?.message ?? null)

	// Fetch tracks for every candidate channel, grouped by slug. Supabase encodes `.in()`
	// filters in the URL, so split slug batches to avoid URI-too-long/CORS-looking failures.
	// `channels_with_tracks` only has track_count — the actual rows come from `channel_tracks`.
	// The slugs include quarantined channels, see splitReview, and a new key (new channels)
	// keeps the previous tracks until its own arrive.
	const slugs = $derived(review.trackSlugs)

	const tracksQuery = createQuery(() => ({
		queryKey: ['spam-angel', 'tracks', slugs],
		queryFn: async () => {
			if (!slugs.length) return []
			return fetchTracksForSlugs(slugs)
		},
		enabled: slugs.length > 0,
		staleTime: 5 * 60 * 1000,
		placeholderData: keepPreviousData
	}))

	// Most spam only shows once its tracks are in: say so while they load or if they fail.
	const tracksLoading = $derived(slugs.length > 0 && tracksQuery.isPending)
	const tracksError = $derived(tracksQuery.error?.message ?? null)

	const tracksBySlug = $derived.by(() => {
		/** @type {Record<string, Array<import('#lib/types.js').Track>>} */
		const map = {}
		for (const track of tracksQuery.data ?? []) {
			if (!track.slug) continue
			;(map[track.slug] ??= []).push(track)
		}
		return map
	})

	function analyze(ch, tracks = (ch.slug && tracksBySlug[ch.slug]) || []) {
		return {...ch, tracks, analysis: analyzeChannel(ch, tracks)}
	}

	// Channels with strong spam signals, sorted by confidence (highest first).
	const analyzedCandidates = $derived(
		allChannels
			.map((ch) => analyze(ch))
			.filter((ch) => ch.analysis.confidence >= MIN_CONFIDENCE)
			.sort((a, b) => b.analysis.confidence - a.analysis.confidence)
	)

	// Quarantined channels the review didn't load (older and bigger ones), with their tracks.
	const extraSlugs = $derived(
		[...quarantinedSlugs].filter((s) => !channelsQuery.data?.some((ch) => ch.slug === s)).sort()
	)
	const extraQuery = createQuery(() => ({
		queryKey: ['spam-angel', 'quarantined-channels', extraSlugs],
		queryFn: async () => {
			const {data, error} = await sdk.supabase
				.from('channels_with_tracks')
				.select('*')
				.in('slug', extraSlugs)
			if (error) throw error
			const tracks = await fetchTracksForSlugs(extraSlugs)
			return (data ?? []).map((ch) =>
				analyze(
					ch,
					tracks.filter((t) => t.slug === ch.slug)
				)
			)
		},
		enabled: isAdmin && channelsQuery.isSuccess && extraSlugs.length > 0,
		placeholderData: keepPreviousData
	}))

	// One card per quarantined channel, scored like the review, with its account's dates.
	const quarantinedChannels = $derived.by(() => {
		const bySlug = new Map(
			[...(channelsQuery.data ?? []).map((ch) => analyze(ch)), ...(extraQuery.data ?? [])].map(
				(ch) => [ch.slug, ch]
			)
		)
		return quarantined.flatMap((account) =>
			account.channel_slugs.map((s) => ({slug: s, account, channel: bySlug.get(s)}))
		)
	})

	/** Days since quarantine, and days left until the account is deleted. */
	function purgeProgress(account) {
		const from = Date.parse(account.quarantined_at)
		const to = Date.parse(account.purge_at)
		const total = Math.round((to - from) / 864e5)
		const left = Math.max(0, Math.ceil((to - Date.now()) / 864e5))
		return {total, left, done: total - left, purgeAt: account.purge_at}
	}

	// Channels you looked at and kept, in this browser only. Older versions also stored
	// `spam: true`, before quarantine: those channels come back to the review.
	// The collection reads localStorage once something syncs it, so wait for it: reading `state`
	// right away found nothing, and inserting an id it held already threw.
	const kept = new SvelteSet()
	spamDecisionsCollection.preload().then(() => {
		for (const d of spamDecisionsCollection.state.values()) {
			if (d.spam === false) kept.add(d.channelId)
		}
	})

	/** Slugs being quarantined or released right now. */
	const busy = new SvelteSet()
	let actionError = $state(/** @type {string | null} */ (null))
	/** The last action, for `u`: {quarantined: slug} or {kept: channel id, slug}. */
	let lastAction = $state(
		/** @type {{quarantined?: string, kept?: string, slug?: string} | null} */ (null)
	)

	// One list at a time: the review, or (?view=) the quarantined accounts or the kept channels.
	const view = $derived.by(() => {
		const v = page.url.searchParams.get('view')
		if (v === 'kept') return 'kept'
		if (v === 'quarantined' && isAdmin) return 'quarantined'
		return 'review'
	})
	function setView(next) {
		const url = new URL(page.url.href)
		if (next === 'review') url.searchParams.delete('view')
		else url.searchParams.set('view', next)
		goto(url, {replace: true, reset: false})
	}

	const undecided = $derived(
		analyzedCandidates.filter((ch) => !kept.has(ch.id ?? '') && !busy.has(ch.slug))
	)
	const keptChannels = $derived(analyzedCandidates.filter((ch) => kept.has(ch.id ?? '')))

	const expanded = new SvelteSet()
	let requestedFocusedIndex = $state(0)
	const focusedIndex = $derived(Math.min(requestedFocusedIndex, Math.max(undecided.length - 1, 0)))

	function persistKept(channelId, keep) {
		if (spamDecisionsCollection.state.has(channelId)) spamDecisionsCollection.delete(channelId)
		if (keep) spamDecisionsCollection.insert({channelId, spam: false})
	}

	function keep(channel) {
		kept.add(channel.id)
		persistKept(channel.id, true)
		lastAction = {kept: channel.id, slug: channel.slug}
	}

	function unkeep(channelId) {
		kept.delete(channelId)
		persistKept(channelId, false)
	}

	let codeDialog = $state(/** @type {AdminCodeDialog | undefined} */ (undefined))

	/** Call a moderation function of the database for SLUG, then reload the quarantined accounts. */
	async function moderate(name, slug) {
		busy.add(slug)
		actionError = null
		const error = await moderateSlug(name, slug, () => codeDialog?.ask())
		if (error) actionError = `@${slug}: ${error}`
		await quarantinedQuery.refetch()
		busy.delete(slug)
		return !error
	}

	async function quarantine(channel) {
		if (await moderate('quarantine_user_by_channel_slug', channel.slug)) {
			lastAction = {quarantined: channel.slug}
		}
	}

	function release(slug) {
		return moderate('release_user_by_channel_slug', slug)
	}

	function undoLast() {
		if (lastAction?.quarantined) release(lastAction.quarantined)
		else if (lastAction?.kept) unkeep(lastAction.kept)
		lastAction = null
	}

	function isTypingTarget(target) {
		if (!target) return false
		return target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable
	}

	function handleKeydown(event) {
		if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return
		const handlesKey = ['j', 'k', 'ArrowDown', 'ArrowUp', 's', 'e', 'u'].includes(event.key)
		if (!handlesKey) return

		// Moving and deciding act on the review; undo works from every view.
		if (view !== 'review' && event.key !== 'u') return

		event.preventDefault()
		event.stopImmediatePropagation()

		const channel = undecided[focusedIndex]
		if (event.key === 'j' || event.key === 'ArrowDown') {
			requestedFocusedIndex = Math.min(focusedIndex + 1, Math.max(undecided.length - 1, 0))
		} else if (event.key === 'k' || event.key === 'ArrowUp') {
			requestedFocusedIndex = Math.max(focusedIndex - 1, 0)
		} else if (event.key === 's') {
			if (channel && isAdmin) quarantine(channel)
		} else if (event.key === 'e') {
			if (channel) keep(channel)
		} else if (event.key === 'u') {
			undoLast()
		}
	}

	onMount(() => {
		window.addEventListener('keydown', handleKeydown, {capture: true})
		return () => window.removeEventListener('keydown', handleKeydown, {capture: true})
	})

	function clearKept() {
		if (!confirm(`Bring ${kept.size} kept channels back to the review?`)) return
		for (const channelId of [...kept]) unkeep(channelId)
		requestedFocusedIndex = 0
		lastAction = null
	}

	function toggleExpand(id) {
		if (expanded.has(id)) expanded.delete(id)
		else expanded.add(id)
	}

	// Keep the focused row in view instead of letting the selection drift off-screen.
	let reviewList = $state(/** @type {HTMLUListElement | null} */ (null))
	$effect(() => {
		if (view === 'review' && undecided.length) {
			reviewList?.children[focusedIndex]?.scrollIntoView({block: 'nearest'})
		}
	})

	function formatDate(dateStr) {
		if (!dateStr) return '?'
		const d = new Date(dateStr)
		const now = new Date()
		const diffDays = Math.floor((now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24))
		if (diffDays < 7) return `${diffDays}d ago`
		if (diffDays < 30) return `${Math.floor(diffDays / 7)}w ago`
		if (diffDays < 365) return `${Math.floor(diffDays / 30)}mo ago`
		return d.getFullYear().toString()
	}

	function confidenceLevel(confidence) {
		if (confidence >= 0.7) return 'high'
		if (confidence >= 0.6) return 'medium'
		return 'low'
	}
</script>

<Seo title="Spam angel" />

<article class="focused spam-head">
	<header>
		<BackLink href={resolve('/admin')} />
		<h1>Spam angel</h1>
	</header>

	<p class="note">
		Channels with fewer than {MAX_TRACK_COUNT} tracks, or created in the last two years, that look like
		spam.
		{#if isAdmin}
			Quarantine hides the account and deletes it after 30 days, unless released.
		{:else}
			Only admins quarantine; you can review and keep.
		{/if}
		<a href={resolve('/docs/[...slug]', {slug: 'spam-angel'})}>How it works</a>
	</p>

	<div class="toolbar">
		<menu class="views">
			<button
				type="button"
				class="chip"
				class:active={view === 'review'}
				aria-pressed={view === 'review'}
				onclick={() => setView('review')}
			>
				<span class="chip-label">Review <span class="chip-count">{undecided.length}</span></span>
			</button>
			{#if isAdmin}
				<button
					type="button"
					class="chip"
					class:active={view === 'quarantined'}
					aria-pressed={view === 'quarantined'}
					onclick={() => setView('quarantined')}
				>
					<span class="chip-label"
						>Quarantined <span class="chip-count">{quarantined.length}</span></span
					>
				</button>
			{/if}
			<button
				type="button"
				class="chip"
				class:active={view === 'kept'}
				aria-pressed={view === 'kept'}
				onclick={() => setView('kept')}
			>
				<span class="chip-label">Kept <span class="chip-count">{keptChannels.length}</span></span>
			</button>
		</menu>
		{#if lastAction}
			<p class="last-action" role="status">
				{lastAction.quarantined ? 'Quarantined' : 'Kept'} @{lastAction.quarantined ??
					lastAction.slug}
				<button type="button" onclick={undoLast}>Undo</button>
			</p>
		{/if}
		{#if view === 'review'}
			<p class="keys">
				<kbd>j</kbd><kbd>k</kbd> move
				{#if isAdmin}<kbd>s</kbd> quarantine{/if}
				<kbd>e</kbd> keep <kbd>u</kbd> undo
			</p>
		{:else if view === 'kept'}
			<button type="button" class="push" onclick={clearKept} disabled={kept.size === 0}
				>Clear kept</button
			>
		{/if}
	</div>

	{#if quarantinedQuery.error}
		<p class="error" role="alert">
			Could not load the quarantined accounts: {quarantinedQuery.error.message}
		</p>
	{/if}
	{#if actionError}
		<p class="error" role="alert">{actionError}</p>
	{/if}
</article>

{#if isAdmin}
	<AdminCodeDialog bind:this={codeDialog} />
{/if}

{#if error}
	<p class="status error" role="alert">Could not load channels: {error}</p>
{:else if loading}
	<p class="status">Loading channels…</p>
{:else if view === 'review'}
	{#if tracksError}
		<p class="status error" role="alert">Could not load tracks: {tracksError}</p>
	{:else if tracksLoading}
		<p class="status">Loading tracks…</p>
	{/if}
	{#if undecided.length === 0 && !tracksLoading}
		<p class="status">Nothing to review. All clean!</p>
	{:else}
		<ul class="list rows review" bind:this={reviewList}>
			{#each undecided as channel, i (channel.id)}
				<li
					class="row"
					data-focused={i === focusedIndex}
					data-confidence={confidenceLevel(channel.analysis.confidence)}
					onclick={() => (requestedFocusedIndex = i)}
				>
					{@render card(channel, null)}
					<menu class="actions">
						{#if isAdmin}
							<button
								type="button"
								class="danger"
								title="Quarantine the account behind @{channel.slug} (s)"
								onclick={() => quarantine(channel)}>Quarantine</button
							>
						{/if}
						<button
							type="button"
							title="Not spam, hide it from the review (e)"
							onclick={() => keep(channel)}>Keep</button
						>
					</menu>
				</li>
			{/each}
		</ul>
	{/if}
{:else if view === 'quarantined'}
	{#if quarantinedQuery.error}
		<!-- Said in the header -->
	{:else if quarantined.length === 0}
		<p class="status">No quarantined accounts.</p>
	{:else}
		<ul class="list rows">
			{#each quarantinedChannels as { slug, account, channel } (slug)}
				{@const purge = purgeProgress(account)}
				<li class="row" data-confidence={channel && confidenceLevel(channel.analysis.confidence)}>
					{#if channel}
						{@render card(channel, purge)}
					{:else}
						<span></span>
						<div class="body">
							<p class="title"><a href="/{slug}">@{slug}</a></p>
							{@render purgeBar(purge)}
						</div>
						<span></span>
					{/if}
					<menu class="actions">
						<button
							type="button"
							title="Restore the account and its channels"
							onclick={() => release(slug)}
							disabled={busy.has(slug)}>Release</button
						>
					</menu>
				</li>
			{/each}
		</ul>
	{/if}
{:else if keptChannels.length === 0}
	<p class="status">No kept channels. Channels you keep are remembered in this browser.</p>
{:else}
	<ul class="list rows">
		{#each keptChannels as channel (channel.id)}
			<li class="row">
				<a class="avatar" href="/{channel.slug}" tabindex="-1">
					<ChannelAvatar id={channel.image} alt={channel.name} size={40} />
				</a>
				<div class="body">
					<p class="title">
						<a href="/{channel.slug}">{channel.name}</a>
						<small>@{channel.slug}</small>
					</p>
				</div>
				<menu class="actions">
					<button type="button" title="Back to the review" onclick={() => unkeep(channel.id)}
						>Undo</button
					>
				</menu>
			</li>
		{/each}
	</ul>
{/if}

{#snippet purgeBar(purge)}
	<p class="purge">
		<progress value={purge.done} max={purge.total}></progress>
		<small>{purge.left} days left · deleted on {purge.purgeAt.slice(0, 10)}</small>
	</p>
{/snippet}

<!-- A channel's review card, without its actions: the review and the quarantined share it -->
{#snippet card(channel, purge)}
	{@const ev = channel.analysis.evidence}
	{@const isExpanded = expanded.has(channel.id)}
	{@const description = channel.description ?? ''}
	{@const hasMore = description.length > 150 || channel.tracks.length > 0}
	<a class="avatar" href="/{channel.slug}" tabindex="-1">
		<ChannelAvatar id={channel.image} alt={channel.name} size={40} />
	</a>
	<div class="body">
		<p class="title">
			<a href="/{channel.slug}">{channel.name}</a>
			<small>@{channel.slug} · {formatDate(channel.created_at)}</small>
		</p>
		<p class="signals" aria-label="Spam signals">
			{#if ev.trackSignals.length > 0}
				<span><b>tracks</b> {ev.trackSignals.slice(0, 3).join(', ')}</span>
			{/if}
			{#if ev.keywords.length > 0}
				<span
					><b>words</b>
					{ev.keywords.slice(0, 4).join(', ')}{ev.keywords.length > 4 ? '…' : ''}</span
				>
			{/if}
			{#if ev.phrases.length > 0}
				<span><b>phrase</b> “{ev.phrases[0]}”</span>
			{/if}
			{#if ev.locations.length > 0}
				<span><b>place</b> {ev.locations.join(', ')}</span>
			{/if}
			{#if ev.musicTerms.length > 0}
				<span class="music"><b>music</b> {ev.musicTerms.join(', ')}</span>
			{/if}
		</p>
		{#if description}
			<p class="description" class:clamped={!isExpanded}>{description}</p>
		{/if}
		{#if isExpanded && channel.tracks.length > 0}
			<ol class="tracks">
				{#each channel.tracks as track (track.id)}
					<li>
						<a href={track.url} rel="nofollow ugc noopener" target="_blank">
							{track.title || track.url}
						</a>
					</li>
				{/each}
			</ol>
		{/if}
		{#if hasMore}
			<button type="button" class="more" onclick={() => toggleExpand(channel.id)}>
				{isExpanded
					? 'Less'
					: channel.tracks.length === 1
						? 'Show 1 track'
						: channel.tracks.length
							? `Show ${channel.tracks.length} tracks`
							: 'More'}
			</button>
			{#if purge}{@render purgeBar(purge)}{/if}
		{/if}
	</div>
	<span class="score" title="Spam confidence">{Math.round(channel.analysis.confidence * 100)}%</span
	>
{/snippet}

<style>
	/* Full width, like History: the controls line up with the rows below */
	.spam-head {
		width: 100%;
		gap: var(--space-2);
		margin-block: 0.5rem;
		padding-inline: 0.5rem;
	}

	.note {
		max-width: 44rem;
		margin: 0;
		padding-inline: 0.5rem;
		color: var(--gray-11);
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-2);
		padding-inline: 0.5rem;
	}

	.views {
		display: flex;
		gap: var(--space-1);
		padding: 0;
		margin: 0;
	}

	.keys,
	.last-action {
		display: flex;
		align-items: center;
		gap: 0.5ch;
		margin: 0;
		font-size: var(--font-3);
		color: var(--gray-10);
	}

	.keys {
		margin-inline-start: auto;
	}

	.push {
		margin-inline-start: auto;
	}

	.last-action {
		color: var(--gray-12);
	}

	/* Loading, empty and error lines, aligned with the rows */
	.status {
		margin: var(--space-2) 0;
		padding-inline: 1rem;
		color: var(--gray-11);
	}

	.error {
		margin: 0;
		padding-inline: 0.5rem;
		color: var(--color-red);
	}

	/* One row per channel or account, separated by lines, like the History plays */
	.rows {
		margin: 0;
		padding-inline: 0.5rem;
	}

	.row {
		display: grid;
		grid-template-columns: auto 1fr auto auto;
		align-items: start;
		gap: 0 var(--space-2);
		padding: var(--space-2) 0.5rem;
		border-bottom: 1px solid var(--gray-4);
		/* The focused row gets a bar on the left; reserve it on every row */
		border-left: 3px solid transparent;

		/* Rows without an avatar */
		&:not(:has(> .avatar)) {
			grid-template-columns: 1fr auto;
		}
	}

	.row[data-focused='true'] {
		background: var(--gray-2);
		border-left-color: var(--accent-9);
	}

	.avatar {
		display: block;
		inline-size: 40px;
		block-size: 40px;

		:global(img),
		:global(.fallback) {
			inline-size: 100%;
			block-size: 100%;
			object-fit: cover;
		}
	}

	.body {
		min-width: 0;
		display: grid;
		gap: 0.15rem;

		p {
			margin: 0;
		}
	}

	.title {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 1ch;

		a {
			font-weight: 600;
			text-decoration: none;
		}

		small {
			color: var(--gray-10);
		}
	}

	@media (hover: hover) and (pointer: fine) {
		.title a:hover {
			text-decoration: underline;
		}
	}

	/* Why it scored: label and values, one muted line that wraps */
	.purge {
		display: flex;
		align-items: center;
		gap: 1ch;
		margin: 0;
		color: var(--gray-11);

		progress {
			flex: 0 1 8rem;
			min-width: 4rem;
		}
	}

	.signals {
		display: flex;
		flex-wrap: wrap;
		gap: 0 2ch;
		font-size: var(--font-3);
		color: var(--gray-11);

		b {
			font-weight: 500;
			color: var(--gray-9);
		}

		.music {
			color: var(--color-green, var(--gray-11));
		}
	}

	.description {
		font-size: var(--font-3);
		color: var(--gray-10);
		overflow-wrap: anywhere;

		&.clamped {
			display: -webkit-box;
			-webkit-box-orient: vertical;
			-webkit-line-clamp: 2;
			line-clamp: 2;
			overflow: hidden;
		}
	}

	.tracks {
		margin: var(--space-1) 0 0;
		padding-inline-start: 2.5ch;
		font-size: var(--font-3);
		overflow-wrap: anywhere;
	}

	.more {
		justify-self: start;
		min-height: unset;
		padding: 0;
		border: 0;
		background: none;
		font-size: var(--font-3);
		color: var(--gray-10);
		text-decoration: underline;
	}

	/* The confidence, coloured only when it's high */
	.score {
		font-variant-numeric: tabular-nums;
		font-weight: 600;
		line-height: var(--button-height, 2rem);
		color: var(--gray-10);
	}
	[data-confidence='medium'] .score {
		color: var(--gray-12);
	}
	[data-confidence='high'] .score {
		color: var(--color-red);
	}

	.actions {
		display: flex;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
	}

	/* A column of red buttons shouts; only the focused row's Quarantine is filled */
	.row:not([data-focused='true']) .danger:not(:hover, :focus-visible) {
		background: var(--button-bg);
		border-color: var(--color-control-border);
		color: var(--color-red);
	}

	/* Phones: actions move under the text, next to the score */
	@media (max-width: 640px) {
		.keys {
			display: none;
		}

		.row {
			grid-template-columns: auto 1fr auto;
		}

		.row .actions {
			grid-column: 2 / -1;
			margin-top: var(--space-1);
		}

		.row:not(:has(> .avatar)) .actions {
			grid-column: auto;
			margin-top: 0;
		}
	}
</style>
