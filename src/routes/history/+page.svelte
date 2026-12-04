<script lang="ts">
	import {resolve} from '$app/paths'
	import {page} from '$app/state'
	import {goto} from '$app/navigation'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {
		captureEventsCollection,
		clearCaptureEvents,
		buildEndDataMap,
		type CaptureEvent,
		type EndData
	} from '#lib/collections/capture-events.js'
	import {
		addToPlaylist,
		ensureActiveDeck,
		playTrack,
		playTracksInNewDeck,
		setPlaylist
	} from '#lib/api.js'
	import {loadChannelTracks, loadTrack} from '#lib/player/channel-tracks.js'
	import {appState} from '#lib/app-state.svelte.js'
	import * as m from '#lib/paraglide/messages.js'
	import {getLocale} from '#lib/paraglide/runtime.js'
	import {dayLabel, formatDurationCompact} from '#lib/dates.js'
	import {getPlayCountThreshold} from '#lib/utils.js'
	import {tracksCollection, watchTracks} from '#lib/collections/tracks.js'
	import TrackCard from '#lib/components/track-card.svelte'
	import ChannelMicroCard from '#lib/components/channel-micro-card.svelte'
	import SearchInput from '#lib/components/search-input.svelte'
	import FilterChips from '#lib/components/filter-chips.svelte'
	import {listboxNav} from '#lib/components/listbox-nav.svelte.js'
	import DateTime from '#lib/components/date-time.svelte'
	import BackLink from '#lib/components/back-link.svelte'
	import Icon from '#lib/components/icon.svelte'
	import Seo from '#lib/components/seo.svelte'
	import type {PlayStartReason} from '#lib/types.js'
	import {
		groupByDay,
		matchesSearch,
		playlistIds,
		toHistoryPlays,
		type HistoryPlay
	} from './history-plays.js'

	const eventsQuery = useLiveQuery((q) =>
		q.from({ev: captureEventsCollection}).orderBy(({ev}) => ev.created_at, 'desc')
	)

	let allEvents = $derived(eventsQuery.data || [])

	// Plays are the page; every raw event stays one tab away (?view=events).
	let showEvents = $derived(page.url.searchParams.get('view') === 'events')
	function setView(view: 'plays' | 'events') {
		const url = new URL(page.url.href)
		if (view === 'events') url.searchParams.set('view', 'events')
		else url.searchParams.delete('view')
		goto(url, {replace: true, reset: false})
	}

	// --- Plays ---

	let playEvents = $derived(allEvents.filter((e) => e.event === 'player:track_play'))
	let endDataByPlayId = $derived(buildEndDataMap(allEvents, playEvents))

	// Same lookup as the queue: O(1) per id, re-run when tracks load or change.
	let plays = $derived.by(() => {
		watchTracks()
		return toHistoryPlays(playEvents, (id) => tracksCollection.get(id))
	})

	// ?channel=a&channel=b narrows to those channels; a deck menu's History link sets it.
	let channels = $derived(page.url.searchParams.getAll('channel'))
	function removeChannel(slug: string) {
		const url = new URL(page.url.href)
		url.searchParams.delete('channel')
		for (const s of channels) if (s !== slug) url.searchParams.append('channel', s)
		goto(url, {replace: true, reset: false})
	}

	let search = $state('')
	let selectedTags = $state<string[]>([])
	let hideSkipped = $state(false)

	function toggleTag(tag: string) {
		selectedTags = selectedTags.includes(tag)
			? selectedTags.filter((t) => t !== tag)
			: [...selectedTags, tag]
	}

	function isSkipped(play: HistoryPlay, endData?: EndData): boolean {
		if (!endData) return false
		const duration = play.track.duration
		const thresholdMs =
			getPlayCountThreshold(duration && duration > 0 ? duration : undefined) * 1000
		return (endData.ms_played ?? 0) < thresholdMs
	}

	let skippedIds = $derived(
		new Set(plays.filter((p) => isSkipped(p, endDataByPlayId.get(p.id))).map((p) => p.id))
	)

	let isFiltering = $derived(
		Boolean(search.trim()) || selectedTags.length > 0 || hideSkipped || channels.length > 0
	)
	let visiblePlays = $derived(
		isFiltering
			? plays.filter(
					(p) =>
						(!channels.length || channels.includes(p.track.slug ?? '')) &&
						(!hideSkipped || !skippedIds.has(p.id)) &&
						matchesSearch(p.track, search) &&
						selectedTags.every((tag) => p.track.tags?.includes(tag))
				)
			: plays
	)
	let playDays = $derived(groupByDay(visiblePlays))
	let visibleIds = $derived(playlistIds(visiblePlays))
	let playlistTitle = $derived(
		[
			m.nav_history(),
			...channels.map((s) => `@${s}`),
			search.trim(),
			...selectedTags.map((t) => `#${t}`)
		]
			.filter(Boolean)
			.join(' ')
	)

	// Highlight rows whose track sits on a deck, like Tracklist does
	let deckLookup = $derived.by(() => {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- rebuilt whole, not mutated
		const map = new Map<string, {deckId: number; isPlaying: boolean}>()
		for (const [id, deck] of Object.entries(appState.decks)) {
			const pt = deck?.playlist_track
			if (pt && !map.has(pt)) map.set(pt, {deckId: Number(id), isPlaying: Boolean(deck.is_playing)})
		}
		return map
	})

	let selectedPlayId = $state<string | null>(null)

	/** Play one row on the active deck. The deck's queue stays as it was. */
	async function playHistoryTrack(play: HistoryPlay) {
		const {id, slug} = play.track
		if (!tracksCollection.get(id) && slug) await loadChannelTracks(slug)
		await playTrack(appState.active_deck_id, id, null, 'user_click_track')
	}

	/** The rest of the queue loads by id once it's on a deck; the first track must be here now. */
	async function ensureLoaded(id: string) {
		if (!tracksCollection.get(id)) await loadTrack(id)
	}

	async function playAll() {
		const ids = visibleIds
		if (!ids.length) return
		const deckId = ensureActiveDeck().id
		await ensureLoaded(ids[0])
		setPlaylist(deckId, ids, {title: playlistTitle})
		await playTrack(deckId, ids[0], null, 'play_search')
	}

	function queueAll() {
		if (!visibleIds.length) return
		if (!appState.decks[appState.active_deck_id]) return playAll()
		addToPlaylist(appState.active_deck_id, visibleIds)
	}

	async function newDeckAll() {
		const ids = visibleIds
		if (!ids.length) return
		await ensureLoaded(ids[0])
		await playTracksInNewDeck(ids, {title: playlistTitle})
	}

	type StartReasonMeta = {icon: string; label: () => string}

	const startReasons = {
		play_channel: {icon: 'radio', label: m.history_reason_play_channel},
		play_search: {icon: 'search', label: m.history_reason_play_search},
		user_click_track: {icon: 'hand-pointer', label: m.history_reason_user_click_track},
		user_next: {icon: 'next-fill', label: m.history_reason_user_next},
		user_prev: {icon: 'previous-fill', label: m.history_reason_user_prev},
		auto_next: {icon: 'next-fill', label: m.history_reason_auto_next},
		broadcast_sync: {icon: 'signal', label: m.history_reason_broadcast_sync},
		track_error: {icon: 'warning', label: m.history_reason_track_error}
	} satisfies Partial<Record<PlayStartReason, StartReasonMeta>>

	function getStartReason(reasonStart?: string): StartReasonMeta | null {
		if (!reasonStart || !Object.hasOwn(startReasons, reasonStart)) return null
		return startReasons[reasonStart as keyof typeof startReasons] ?? null
	}

	// --- Events (raw log) ---

	let eventTypes = $derived([...new Set(allEvents.map((e) => e.event))].toSorted())
	let activeFilter = $state<string | null>(null)
	let filteredEvents = $derived(
		activeFilter ? allEvents.filter((e) => e.event === activeFilter) : allEvents
	)
	let eventDays = $derived(groupByDay<CaptureEvent>(filteredEvents))

	// Format event name for display: "player:track_play" → "track play"
	const shortEventRe = /^[^:]+:/
	function shortEventName(event: string) {
		return event.replace(shortEventRe, '').replaceAll('_', ' ')
	}

	// Property keys worth hiding from the table (already visible elsewhere)
	const hiddenProps = new Set(['play_id'])

	let confirmClear = $state(false)

	const locale = $derived(appState.language || getLocale())
</script>

<Seo title={m.page_title_history()} plain />

<article class="focused history-head">
	<header>
		<BackLink href={resolve('/menu')} />
		<h1>{m.history_title()}</h1>
	</header>

	<p class="note">
		{m.history_local_note()}
		- <a href="/settings/analytics">{m.history_analytics_link()}</a>
	</p>

	{#if allEvents.length > 0}
		<menu class="header-actions">
			<menu class="row views">
				<button
					type="button"
					class="chip"
					class:active={!showEvents}
					aria-pressed={!showEvents}
					onclick={() => setView('plays')}
				>
					{m.history_view_plays({count: playEvents.length})}
				</button>
				<button
					type="button"
					class="chip"
					class:active={showEvents}
					aria-pressed={showEvents}
					onclick={() => setView('events')}
				>
					{m.history_view_events({count: allEvents.length})}
				</button>
			</menu>
			<menu class="clear-actions">
				{#if confirmClear}
					<button
						class="danger"
						onclick={() => {
							clearCaptureEvents()
							confirmClear = false
						}}
					>
						{m.common_confirm()}
					</button>
					<button onclick={() => (confirmClear = false)}>{m.common_cancel()}</button>
				{:else}
					<button onclick={() => (confirmClear = true)}>{m.queue_clear_history_button()}</button>
				{/if}
			</menu>
		</menu>

		{#if !showEvents && plays.length > 0}
			<div class="toolbar">
				<SearchInput
					bind:value={search}
					placeholder={`${visiblePlays.length}/${plays.length}`}
					debounce={150}
				/>
				<button
					type="button"
					class="chip"
					class:active={hideSkipped}
					aria-pressed={hideSkipped}
					onclick={() => (hideSkipped = !hideSkipped)}
				>
					{m.history_hide_skipped()}
				</button>
				{#if selectedTags.length || channels.length}
					<FilterChips
						{channels}
						tags={selectedTags}
						onRemoveChannel={removeChannel}
						onRemoveTag={toggleTag}
					/>
				{/if}
				{#if visibleIds.length}
					<menu class="results-actions">
						<button
							type="button"
							title={m.tracks_play_filtered({count: visibleIds.length})}
							onclick={playAll}><Icon icon="play-fill" /><span>{m.common_play()}</span></button
						>
						<button type="button" title={m.track_add_to_queue()} onclick={queueAll}
							><Icon icon="unordered-list" /><span>{m.common_queue()}</span></button
						>
						<button type="button" title={m.common_new_deck_title()} onclick={newDeckAll}
							><Icon icon="sidebar-fill-right" /><span>{m.common_new_deck()}</span></button
						>
					</menu>
				{/if}
			</div>
		{/if}

		{#if showEvents}
			<menu class="filters">
				<button class:active={!activeFilter} onclick={() => (activeFilter = null)}>
					{m.history_filter_all({count: allEvents.length})}
				</button>
				{#each eventTypes as type (type)}
					<button
						class:active={activeFilter === type}
						onclick={() => (activeFilter = activeFilter === type ? null : type)}
					>
						{shortEventName(type)} ({allEvents.filter((e) => e.event === type).length})
					</button>
				{/each}
			</menu>
		{/if}
	{/if}
</article>

{#if eventsQuery.isLoading}
	<p class="focused constrained">{m.common_loading()}</p>
{:else if allEvents.length === 0}
	<p class="focused constrained">{m.history_empty()}</p>
{:else if showEvents}
	{#if filteredEvents.length === 0}
		<p class="focused constrained">{m.history_no_events_filtered({filter: activeFilter ?? ''})}</p>
	{:else}
		<article class="events">
			{#each eventDays as day (day.key)}
				<h2>{dayLabel(day.items[0].created_at, locale)}</h2>
				<table>
					<thead>
						<tr>
							<th>{m.history_col_time()}</th>
							<th>{m.history_col_event()}</th>
							<th>{m.history_col_properties()}</th>
						</tr>
					</thead>
					<tbody>
						{#each day.items as ev (ev.id)}
							{@const props = ev.properties ?? {}}
							{@const entries = Object.entries(props).filter(([k]) => !hiddenProps.has(k))}
							<tr>
								<td class="cell-time">
									<DateTime date={ev.created_at} {locale} />
								</td>
								<td class="cell-event">
									<code>{shortEventName(ev.event)}</code>
								</td>
								<td class="cell-props">
									{#each entries as [key, val] (key)}
										<span class="prop"
											><span class="prop-key">{key}</span>
											<span class="prop-val">{val}</span></span
										>
									{/each}
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			{/each}
		</article>
	{/if}
{:else if plays.length === 0}
	<p class="focused constrained">{m.history_no_plays()}</p>
{:else if visiblePlays.length === 0}
	<p class="focused constrained">{m.tracks_empty_filter()}</p>
{:else}
	<div
		class={{plays: true, 'hide-artwork': !appState.show_track_artwork}}
		role="listbox"
		tabindex="0"
		aria-label={m.history_title()}
		{@attach listboxNav({
			onSelect: (_, el) => {
				const play = visiblePlays.find((p) => p.id === el.dataset.playId)
				if (play) playHistoryTrack(play)
			},
			onChange: (_, el) => (selectedPlayId = el.dataset.playId ?? null),
			wrap: true,
			selectOnClick: false
		})}
	>
		{#each playDays as day (day.key)}
			<section class="day" style:contain-intrinsic-size="auto {day.items.length * 66 + 60}px">
				<h2>{dayLabel(day.items[0].created_at, locale)}</h2>
				<ul class="list tracks">
					{#each day.items as play (play.id)}
						{@const endData = endDataByPlayId.get(play.id)}
						{@const skipped = skippedIds.has(play.id)}
						{@const reason = getStartReason(play.start_reason)}
						<li
							class={{'cv-row': true, 'track-with-channel': true, skipped}}
							role="option"
							aria-selected="false"
							id="play-{play.id}"
							data-play-id={play.id}
						>
							<small class="play-time">
								<DateTime date={play.created_at} {locale} />
							</small>
							<span class="reason-icon" title={reason?.label?.()}>
								{#if reason}<Icon icon={reason.icon} size={13} />{/if}
							</span>
							<TrackCard
								track={play.track}
								{deckLookup}
								selected={selectedPlayId === play.id}
								onPlay={() => playHistoryTrack(play)}
								onTagClick={toggleTag}
								{selectedTags}
							>
								{#snippet description()}
									{#if endData?.ms_played || play.shuffle || skipped}
										<small class="play-metas">
											{#if endData?.ms_played}<span class="play-meta"
													>{formatDurationCompact(endData.ms_played)}</span
												>{/if}
											{#if skipped}<span class="play-meta">{m.history_flag_skipped()}</span>{/if}
											{#if play.shuffle}<span class="play-meta">{m.history_flag_shuffled()}</span
												>{/if}
										</small>
									{/if}
								{/snippet}
							</TrackCard>
							<ChannelMicroCard slug={play.track.slug} />
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</div>
{/if}

<style>
	.header-actions {
		padding-inline: 0.5rem;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.views {
		gap: var(--space-1);
		padding: 0;
	}

	/* Full width, so the controls line up with the plays list below */
	.history-head {
		width: 100%;
		gap: var(--space-2);
		margin-block: 0.5rem;
		padding-inline: 0.5rem;
	}

	/* Keep the prose at a readable line length */
	.note {
		max-width: 44rem;
		margin: 0;
		padding-inline: 0.5rem;
	}

	/* Search, filters and bulk actions share one row on wide screens and wrap on narrow ones */
	.toolbar {
		display: flex;
		flex-wrap: wrap;
		min-width: 0;
		align-items: center;
		gap: var(--space-1);
		padding-inline: 0.5rem;

		:global(.search-input) {
			flex: 1 1 16rem;
			max-width: 32rem;
		}
	}

	.results-actions {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		margin-inline-start: auto;
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
		padding: 0 0.5rem;
		margin-top: var(--space-2);

		button {
			font-size: var(--font-2);
			min-height: unset;
			padding: var(--space-1) 0.5rem;
		}
	}

	h2 {
		text-transform: capitalize;
		margin: var(--space-3);
	}

	/* Plays list: Tracklist's rows, plus a time and start-reason column */
	.plays {
		padding-inline: 0.5rem;
	}

	.plays:focus-visible {
		outline-offset: -2px;
	}

	.day {
		content-visibility: auto;
	}

	.cv-row {
		content-visibility: auto;
		contain-intrinsic-size: auto 58px;
	}

	.cv-row.skipped {
		opacity: 0.55;
	}

	.play-time {
		flex: none;
		min-width: 3.5rem;
		font-variant-numeric: tabular-nums;
		text-align: right;
		color: var(--gray-10);
	}

	.play-metas {
		display: inline-flex;
		gap: var(--space-1);
	}

	.reason-icon {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.25rem;
		color: var(--gray-10);

		:global(svg) {
			width: 1rem;
			height: 1rem;
		}
	}

	/* Events view (raw log) */
	.events {
		padding-inline: 0.5rem;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: var(--font-3);
	}

	thead {
		text-align: left;
	}

	th {
		border-bottom: 1px solid var(--color-interface-border);
		padding: var(--space-1) 0.5rem;
		font-weight: 500;
		color: var(--gray-10);
		text-transform: uppercase;
		font-size: var(--font-1);
		letter-spacing: 0.04em;
	}

	td {
		padding: var(--space-1) 0.5rem;
		vertical-align: top;
		border-bottom: 1px solid var(--gray-3);
	}

	@media (hover: hover) and (pointer: fine) {
		tr:hover td {
			background: var(--gray-2);
		}
	}

	.cell-time {
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
		color: var(--gray-10);
	}

	.cell-event code {
		font-size: var(--font-2);
	}

	.cell-props {
		word-break: break-all;
	}

	.prop {
		display: inline;
	}

	.prop + .prop {
		margin-inline-start: 1ch;
	}

	.prop-key {
		color: var(--gray-9);
	}

	.prop-key::after {
		content: '=';
	}

	.prop-val {
		color: var(--gray-12);
	}
</style>
