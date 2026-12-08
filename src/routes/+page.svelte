<script>
	/**
	 * Homepage in sections: your channel, who is live, the latest tracks, who you follow, featured channels.
	 * Each section loads on its own and holds still while it does: a section that is always there
	 * reserves its size with a skeleton. Live shows only when someone is live, and following sits
	 * below the latest tracks, so turning up never pushes what is on screen but someone going live.
	 */
	import {goto} from '$app/navigation'
	import {resolve} from '$app/paths'
	import {eq, inArray} from '@tanstack/db'
	import {appState, authStatus} from '#lib/app-state.svelte.js'
	import {appName} from '#lib/config.js'
	import {broadcastsCollection} from '#lib/collections/broadcasts.js'
	import {fetchAppStats} from '#lib/collections/channels.js'
	import {tracksCollection} from '#lib/collections/tracks.js'
	import {getFeaturedPool, pickFeatured, dailySeed} from '#lib/collections/featured.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {getFollowedChannels, getChannelConnections} from '#lib/followed-channels.svelte.js'
	import {getFeaturedSuggestions} from '#lib/featured-suggestions.svelte.js'
	import {loadChannelTracks} from '#lib/player/channel-tracks.js'
	import {
		getChannelTags,
		extractHashtags,
		seededRandom,
		shuffleArray,
		shuffleSeed
	} from '#lib/utils.js'
	import {
		ensureActiveDeck,
		joinAutoRadio,
		loadDeckView,
		newestFirst,
		playTrack,
		setPlaylist,
		toggleChannelPlay,
		togglePlayPause
	} from '#lib/api.js'
	import {findChannelDeck, isBroadcasting} from '#lib/deck.js'
	import {appPresence, channelPresence} from '#lib/presence.svelte.js'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import ChannelCard from '#lib/components/channel-card.svelte'
	import ChannelMicroCard from '#lib/components/channel-micro-card.svelte'
	import BroadcastCard from '#lib/components/broadcast-card.svelte'
	import AddTrackDialog from '#lib/components/track-add-dialog.svelte'
	import AutoRadioButton from '#lib/components/auto-radio-button.svelte'
	import {getAutoDecksForView} from '#lib/views.svelte.js'
	import {toAutoTracks} from '#lib/player/auto-radio.js'
	import BroadcastToggle from '#lib/components/broadcast-toggle.svelte'
	import Tracklist from '#lib/components/tracklist.svelte'
	import Dialog from '#lib/components/dialog.svelte'
	import Icon from '#lib/components/icon.svelte'
	import PresenceCount from '#lib/components/presence-count.svelte'
	import PageHeader from '#lib/components/page-header.svelte'
	import SearchInput from '#lib/components/search-input.svelte'
	import Seo from '#lib/components/seo.svelte'
	import * as m from '#lib/paraglide/messages.js'
	import OnAir from './on-air.svelte'
	import PlayRows from './play-rows.svelte'
	import {toHistoryPlays} from './history/history-plays.js'
	import {captureEventsCollection} from '#lib/collections/capture-events.js'

	const FEATURED_COUNT = 12
	const FEATURED_COUNT_LOGGEDOUT = 20
	const FEATURED_DAYS = 30
	const LATEST_COUNT = 7
	// Play in the header plays this many of the latest; the rows show the first LATEST_COUNT
	const LATEST_PLAY_COUNT = 50
	const RECENT_COUNT = 20
	const TAG_COUNT = 13

	const isSignedIn = $derived(!!appState.user)
	const userChannel = $derived(appState.channel)

	let homeSearch = $state('')
	$effect(() => {
		const q = homeSearch.trim()
		if (!q) return
		goto(`${resolve('search')}?q=${encodeURIComponent(q)}`, {state: {focus: true}})
	})

	// Your channel: its tracks give the top tags, the description's #tags first
	const follows = getFollowedChannels()
	const followerConn = getChannelConnections('followers', () => userChannel?.id, {hydrate: false})
	const ownDeck = $derived(
		userChannel
			? findChannelDeck(appState.decks, appState.active_deck_id, userChannel.slug)
			: undefined
	)
	// Same whole-channel Auto the channel's tracks page starts
	const ownAutoView = $derived({sources: [{channels: [userChannel?.slug ?? '']}]})
	const ownAutoDecks = $derived(getAutoDecksForView(Object.values(appState.decks), ownAutoView))
	async function startOwnAuto() {
		if (!userChannel) return
		const tracks = await loadChannelTracks(userChannel.slug)
		await joinAutoRadio(appState.active_deck_id, toAutoTracks(tracks), ownAutoView)
	}
	const ownTracksQuery = useLiveQuery((q) =>
		userChannel?.slug
			? q.from({t: tracksCollection}).where(({t}) => eq(t.slug, userChannel.slug))
			: null
	)
	const ownTags = $derived.by(() => {
		if (!userChannel) return []
		const byCount = getChannelTags(
			/** @type {import('#lib/types.js').Track[]} */ (ownTracksQuery.data ?? [])
		)
		// The tags the channel chose in its description, else its most-used ones
		const chosen = extractHashtags(userChannel.description ?? '').map((t) => t.slice(1))
		if (!chosen.length) return byCount.slice(0, TAG_COUNT)
		return chosen.map((tag) => byCount.find((t) => t.value === tag) ?? {value: tag, count: 0})
	})

	async function playChannelTag(tag) {
		if (!userChannel) return
		const slug = userChannel.slug
		const tracks = newestFirst(
			(await loadChannelTracks(slug)).filter((t) => (t.tags ?? []).includes(tag))
		)
		if (!tracks.length) return
		loadDeckView(
			appState.active_deck_id,
			{sources: [{channels: [slug], tags: [tag]}]},
			tracks.map((t) => t.id),
			{slug}
		)
		await playTrack(appState.active_deck_id, tracks[0].id, null, 'play_channel')
	}

	// The follows are in: the user's own follows have loaded and their channels with them
	const followsLoaded = $derived(
		authStatus.followsChecked && (follows.isReady || follows.isLoadingError)
	)

	// The checklist shows at the top when the channel lacks tracks or an image, known at once.
	// Missing only a follow is known later, so then it shows in the feed's place, as the feed lands.
	const onboardingOpen = $derived(!!userChannel && appState.show_onboarding_hint)
	const onboardingTop = $derived(
		onboardingOpen && (!userChannel?.track_count || !userChannel?.image)
	)
	const onboardingInFeed = $derived(
		onboardingOpen && !onboardingTop && followsLoaded && !follows.followedIds.length
	)

	// Who is live, the channels you follow first; then the rest of who you follow
	const broadcastsQuery = useLiveQuery(broadcastsCollection)
	const followedIds = $derived(new Set(follows.followedIds))
	const liveBroadcasts = $derived(
		(broadcastsQuery.data ?? [])
			.filter((b) => b.channels && b.channel_id !== userChannel?.id)
			.toSorted(
				(a, b) =>
					Number(followedIds.has(b.channel_id)) - Number(followedIds.has(a.channel_id)) ||
					// When it started, not its last heartbeat: that changes every 15s and would reshuffle the row
					(b.created_at ?? '').localeCompare(a.created_at ?? '')
			)
	)
	const liveIds = $derived(new Set(liveBroadcasts.map((b) => b.channel_id)))
	// Your channel's status on its card: live from this tab, or from another tab or device
	const ownLiveHere = $derived(isBroadcasting(appState.decks, userChannel?.id))
	// Live from this tab, the on-air parts (OnAir) join the homepage under your card
	const onAirDeckId = $derived(
		userChannel && ownLiveHere
			? Object.values(appState.decks).find((d) => d.broadcasting_channel_id === userChannel.id)?.id
			: undefined
	)
	// On air, the card's Play/Pause is the broadcast's: Pause while any deck on air plays (and
	// pauses them all), Play resumes the active deck. Off air it plays your channel, which on
	// air would swap the active deck's track for everyone.
	const onAirDecks = $derived(
		onAirDeckId == null
			? []
			: Object.values(appState.decks).filter((d) => !d.listening_to_channel_id)
	)
	const cardPlaying = $derived(
		onAirDeckId == null ? Boolean(ownDeck?.is_playing) : onAirDecks.some((d) => d.is_playing)
	)
	function cardPlay() {
		if (!userChannel) return
		if (onAirDeckId == null) return toggleChannelPlay(userChannel)
		const playing = onAirDecks.filter((d) => d.is_playing)
		if (playing.length) for (const d of playing) togglePlayPause(d.id)
		else togglePlayPause(appState.active_deck_id)
	}
	const ownLiveElsewhere = $derived(
		!ownLiveHere && (broadcastsQuery.data ?? []).some((b) => b.channel_id === userChannel?.id)
	)
	const ownListeners = $derived(
		userChannel ? (channelPresence[userChannel.slug]?.broadcast ?? 0) : 0
	)
	// Recently played: your last plays here, any channel, from local play history (as /history)
	const recentQuery = useLiveQuery((q) =>
		isSignedIn
			? q
					.from({ev: captureEventsCollection})
					.where(({ev}) => eq(ev.event, 'player:track_play'))
					.orderBy(({ev}) => ev.created_at, {direction: 'desc', stringSort: 'lexical'})
					.limit(RECENT_COUNT)
			: null
	)
	const recentPlays = $derived(
		toHistoryPlays(recentQuery.data ?? [], (id) => tracksCollection.get(id))
	)
	const followedChannels = $derived(follows.followedChannels.filter((c) => !liveIds.has(c.id)))

	// Latest tracks: from the channels you follow, else from everyone
	const followedSlugs = $derived(
		follows.followedChannels
			.map((c) => c.slug)
			.toSorted()
			.join(',')
	)
	// Signed in, the feed waits for your follows: otherwise everyone's tracks show, then swap out
	const latestWaiting = $derived(isSignedIn && !followsLoaded)
	const latestQuery = useLiveQuery((q) => {
		if (latestWaiting) return null
		const tracks = q.from({t: tracksCollection})
		const scoped = followedSlugs
			? tracks.where(({t}) => inArray(t.slug, followedSlugs.split(',')))
			: tracks
		return scoped
			.orderBy(({t}) => t.created_at, {direction: 'desc', stringSort: 'lexical'})
			.limit(LATEST_PLAY_COUNT)
	})
	const latestPlayTracks = $derived(
		/** @type {import('#lib/types.js').Track[]} */ (latestQuery.data ?? [])
	)
	const latestTracks = $derived(latestPlayTracks.slice(0, LATEST_COUNT))
	const latestTitle = $derived(followedSlugs ? m.home_latest_following() : m.home_latest())
	async function playLatest() {
		const ids = latestPlayTracks.map((t) => t.id)
		if (!ids.length) return
		const deckId = ensureActiveDeck().id
		setPlaylist(deckId, ids, {title: latestTitle})
		await playTrack(deckId, ids[0], null, 'play_search')
	}

	// Featured: a daily pick from the quality pool
	let featuredPool = $state(/** @type {import('#lib/types.js').Channel[]} */ ([]))
	let featuredLoaded = $state(false)
	$effect(() => {
		getFeaturedPool(FEATURED_DAYS)
			.then((pool) => (featuredPool = pool))
			.catch((e) => console.warn('[homepage] failed to load featured channels', e))
			.finally(() => (featuredLoaded = true))
	})
	const featuredCount = $derived(isSignedIn ? FEATURED_COUNT : FEATURED_COUNT_LOGGEDOUT)
	// For visitors; signed in only when you follow no one, as a way to find channels.
	// It is the last section, so turning up once the follows are in moves nothing.
	const showFeatured = $derived(!isSignedIn || (followsLoaded && !follows.followedIds.length))
	const featuredChannels = $derived(
		pickFeatured(featuredPool, {count: featuredCount, seed: dailySeed()})
	)

	// Signed in without a cached channel, a skeleton holds its place until we know
	const channelKnown = $derived(!isSignedIn || !!userChannel || authStatus.channelChecked)

	// Visitors: popular tags to start listening from, and the network's size.
	// tagsCollection is pre-aggregated and sorted by count; shuffle the top window for rotation.
	const tagSuggestions = getFeaturedSuggestions()
	const tagSeed = shuffleSeed()
	const discoveryTags = $derived(
		shuffleArray(tagSuggestions.tags.slice(0, 24), seededRandom(tagSeed)).slice(0, 20)
	)
	let stats = $state({channels: 0, tracks: 0})
	$effect(() => {
		if (isSignedIn) return
		fetchAppStats().then((s) => (stats = s))
	})
</script>

{#snippet chip(/** @type {number} */ width)}
	<span class="btn chip skeleton" style:width="{width}rem" aria-hidden="true"></span>
{/snippet}
{#snippet chipsSkeleton(listItems = false)}
	{#each [8, 7, 9, 7, 8] as width, i (i)}
		{#if listItems}<li>{@render chip(width)}</li>{:else}{@render chip(width)}{/if}
	{/each}
{/snippet}

<!-- Same height as the track rows they stand in for -->
{#snippet rowsSkeleton(/** @type {number} */ count)}
	<ul class="list skeleton" aria-hidden="true">
		{#each Array(count) as _, i (i)}
			<li></li>
		{/each}
	</ul>
{/snippet}

{#snippet onboarding()}
	<aside>
		<button
			class="btn ghost"
			onclick={() => (appState.show_onboarding_hint = false)}
			aria-label={m.home_onboarding_close()}
		>
			<Icon icon="close" />
		</button>
		<ol>
			<li>
				<input type="checkbox" disabled checked={!!userChannel?.track_count} />
				<a href={resolve('/[slug]/tracks', {slug: userChannel?.slug ?? ''})}
					>{m.home_onboarding_add_track()}</a
				>
			</li>
			<li>
				<input type="checkbox" disabled checked={follows.followedIds.length > 0} />
				<a href={resolve('channels/featured')}>{m.home_onboarding_follow_radio()}</a>
			</li>
			<li>
				<input type="checkbox" disabled checked={!!userChannel?.image} />
				<a href={resolve('/[slug]/edit', {slug: userChannel?.slug ?? ''})}
					>{m.home_onboarding_add_image()}</a
				>
			</li>
		</ol>
	</aside>
{/snippet}

<Seo title={m.home_title({appName})} plain />

<r4-home>
	<PageHeader>
		<nav>
			<SearchInput
				bind:value={homeSearch}
				debounce={300}
				placeholder={m.header_search_placeholder()}
			/>
			{#if isSignedIn && authStatus.channelChecked && !userChannel}
				<a href={resolve('/create-channel')} class="btn primary">
					<Icon icon="add" />{m.home_create_channel()}
				</a>
			{:else if !isSignedIn}
				<button
					class="btn"
					onclick={() => (appState.show_welcome_hint = true)}
					title={m.welcome_title({appName})}
				>
					<Icon icon="circle-info" />
				</button>
			{/if}
		</nav>
	</PageHeader>

	{#if !isSignedIn}
		<nav aria-label={m.home_tag_suggestions_label()} data-tags>
			{#each discoveryTags as tag (tag)}
				<a class="btn chip" href={resolve('/search') + `?q=${encodeURIComponent('#' + tag)}`}
					>#{tag}</a
				>
			{:else}
				{#if !tagSuggestions.tagsLoaded}{@render chipsSkeleton()}{/if}
			{/each}
		</nav>
	{/if}

	{#if !channelKnown}
		<section data-own class="skeleton" aria-hidden="true">
			<span></span>
			<div class="skeleton-text"></div>
		</section>
	{:else if userChannel}
		<section aria-label={m.home_your_channel()} data-own>
			<a href={resolve('/[slug]', {slug: userChannel.slug})}>
				<ChannelAvatar id={userChannel.image} alt={userChannel.name} />
			</a>
			<hgroup>
				<h2><a href={resolve('/[slug]', {slug: userChannel.slug})}>{userChannel.name}</a></h2>
				<!-- Each stat holds together; a narrow card wraps between them, never inside one -->
				<p>
					{#if ownLiveHere || ownLiveElsewhere}
						<span class="live">
							<Icon icon="signal" size={14} />
							{ownLiveHere ? m.status_broadcasting() : m.broadcast_live_elsewhere()}
							<PresenceCount count={ownListeners} />
						</span>
					{/if}
					<a href={resolve('/[slug]/tracks', {slug: userChannel.slug})}
						>{m.home_dashboard_tracks()} {(userChannel.track_count ?? 0).toLocaleString()}</a
					>
					{#if followerConn.ids.length}
						<a href={resolve('/[slug]/followers', {slug: userChannel.slug})}
							>{m.nav_followers()} {followerConn.ids.length.toLocaleString()}</a
						>
					{/if}
				</p>
			</hgroup>
			<menu>
				{#if userChannel.track_count}
					<li>
						<button type="button" class="btn" aria-pressed={cardPlaying} onclick={cardPlay}>
							<Icon icon={cardPlaying ? 'pause' : 'play-fill'} />
							{cardPlaying ? m.common_pause() : m.common_play()}
						</button>
					</li>
				{/if}
				{#if userChannel.track_count}
					<li>
						<AutoRadioButton
							class="btn"
							showLabel
							live={ownAutoDecks.some((d) => d.is_playing)}
							drifted={ownAutoDecks.some((d) => d.auto_radio_drifted)}
							onclick={startOwnAuto}
						/>
					</li>
				{/if}
				<li>
					<AddTrackDialog
						class={userChannel.track_count ? '' : 'primary'}
						label={m.track_add_title()}
					/>
				</li>
				<li><BroadcastToggle channel={userChannel} card /></li>
			</menu>
			{#if !ownTags.length && userChannel.track_count && !ownTracksQuery.isReady && !ownTracksQuery.isLoadingError}
				<ul aria-hidden="true">{@render chipsSkeleton(true)}</ul>
			{:else if ownTags.length}
				<ul>
					{#each ownTags as { value, count } (value)}
						<li class="btn chip tag-chip">
							<button
								type="button"
								onclick={() => playChannelTag(value)}
								title={m.home_tag_play_title({value})}
								aria-label={m.home_tag_play_title({value})}
							>
								<Icon icon="play-fill" size={14} />
							</button>
							<a
								class="chip-label"
								href={resolve('/[slug]/tracks', {slug: userChannel.slug}) +
									`?tags=${encodeURIComponent(value)}`}
								>#{value}{#if count}<span class="chip-count">{count}</span>{/if}</a
							>
							<a
								href={resolve('/search/tracks') + `?q=${encodeURIComponent('#' + value)}`}
								title={m.home_tag_search_title({value})}
								aria-label={m.home_tag_search_title({value})}
							>
								<Icon icon="search" size={14} />
							</a>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}

	<!-- On air from this tab: what you play, who listens and what's next, under your card -->
	{#if userChannel && onAirDeckId != null}
		<OnAir channel={userChannel} />
	{/if}

	<!-- On air the feed is hidden, so its checklist shows here -->
	{#if onboardingTop || (onAirDeckId != null && onboardingInFeed)}{@render onboarding()}{/if}

	<!-- Live is what is most special here, so it comes first, and only when someone is live.
	     Not while you broadcast: Listen replaces your decks, which ends your broadcast. -->
	{#if channelKnown && liveBroadcasts.length && onAirDeckId == null}
		<section data-live>
			<header>
				<h2>{m.home_broadcasting()}</h2>
				<a href={resolve('channels/broadcasting')}>{m.home_see_all()}</a>
			</header>
			<ul>
				{#each liveBroadcasts as broadcast (broadcast.channel_id)}
					<li><BroadcastCard {broadcast} /></li>
				{/each}
			</ul>
		</section>
	{/if}

	<!-- Signed in without a cached channel, only its skeleton shows: the checklist may land above the rest.
	     On air, the feed, follows and featured give way: you're playing, not browsing. -->
	{#if channelKnown && onAirDeckId == null}
		<section>
			<header>
				<h2>{latestTitle}</h2>
				<!-- Always there, so the header keeps its height while the feed loads -->
				<button type="button" class="btn" disabled={!latestTracks.length} onclick={playLatest}>
					<Icon icon="play-fill" />{m.common_play()}
				</button>
				<a
					href={followedSlugs
						? resolve('/explore/tracks/network')
						: resolve('explore/tracks/recent')}>{m.home_see_all()}</a
				>
			</header>
			{#if onboardingInFeed}{@render onboarding()}{/if}
			<!-- Holds the height of a full preview, so a short or empty feed moves nothing below -->
			<div class="feed">
				{#if latestTracks.length}
					<Tracklist tracks={latestTracks} showSlug playContext playlistTitle={latestTitle} />
				{:else if latestWaiting || !(latestQuery.isReady || latestQuery.isLoadingError)}
					{@render rowsSkeleton(LATEST_COUNT)}
					<p role="status" class="visually-hidden">{m.common_loading()}</p>
				{:else}
					<p class="empty">{m.home_latest_empty()}</p>
				{/if}
			</div>
			<a
				class="more"
				href={followedSlugs && latestTracks.length
					? resolve('/explore/tracks/network')
					: resolve('explore/tracks/recent')}>{m.home_latest_more()}</a
			>
		</section>

		{#if recentPlays.length}
			<section>
				<header>
					<h2>{m.home_recently_played()}</h2>
					<a href={resolve('/history')}>{m.home_show_all()}</a>
				</header>
				<PlayRows plays={recentPlays} ownSlug={userChannel?.slug} />
			</section>
		{/if}

		{#if userChannel && followedChannels.length}
			<section>
				<header>
					<h2>{m.home_following()}</h2>
					<a href={resolve('/[slug]/following', {slug: userChannel.slug})}>{m.home_see_all()}</a>
				</header>
				<ul>
					{#each followedChannels as channel (channel.id)}
						<li><ChannelMicroCard {channel} /></li>
					{/each}
				</ul>
			</section>
		{/if}

		{#if showFeatured}
			<section>
				<header>
					<h2>{m.home_featured()}</h2>
					<a href={resolve('channels/featured')}>{m.home_explore_all()}</a>
				</header>
				{#if featuredChannels.length}
					<ul class="grid">
						{#each featuredChannels as channel (channel.id)}
							<li><ChannelCard {channel} /></li>
						{/each}
					</ul>
				{:else if !featuredLoaded}
					<ul class="grid skeleton" aria-hidden="true">
						{#each Array(featuredCount) as _, i (i)}
							<li><span></span><span></span></li>
						{/each}
					</ul>
					<p role="status" class="visually-hidden">{m.common_loading()}</p>
				{/if}
			</section>
		{/if}
	{/if}

	{#if !isSignedIn}
		{#if stats.channels || stats.tracks || appPresence.count}
			<footer>
				{#if stats.channels}<a href={resolve('channels/all')}
						>{m.home_stats_channels({count: stats.channels.toLocaleString()})}</a
					>{/if}
				{#if stats.tracks}<a href={resolve('tracks/recent')}
						>{m.home_stats_tracks({count: stats.tracks.toLocaleString()})}</a
					>{/if}
				{#if appPresence.count}<span>{m.home_stats_listeners({count: appPresence.count})}</span
					>{/if}
			</footer>
		{/if}

		<Dialog bind:showModal={appState.show_welcome_hint}>
			{#snippet header()}
				<h2>{m.welcome_title({appName})}</h2>
			{/snippet}
			<p>{m.welcome_tagline_channel()}</p>
			<p>{m.welcome_tagline_metadata()}</p>
			<ul>
				<li>{m.welcome_feature_archive()}</li>
				<li>{m.welcome_feature_decks()}</li>
				<li>{m.welcome_feature_follow()}</li>
				<li>{m.welcome_feature_open()}</li>
			</ul>
			<menu>
				<a
					href={resolve('/auth/create-account') + '?redirect=' + resolve('/create-channel')}
					class="btn primary">{m.header_start_your_radio()}</a
				>
				<a href={resolve('/auth/login')} class="btn">{m.nav_sign_in()}</a>
				<a href={resolve('/about')} class="btn ghost">{m.nav_about()}</a>
			</menu>
		</Dialog>
	{/if}
</r4-home>

<style>
	r4-home {
		/* The card at the top asks this, not the window: an open deck narrows the column */
		container: home / inline-size;
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-bottom: var(--space-3);

		/* One row for everyone: the search, then anything else, which scrolls sideways */
		:global(.page-header > nav) {
			display: flex;
			align-items: center;
			gap: var(--space-1);
			flex: 1 1 auto;
			min-width: 0;
		}
	}

	section,
	aside,
	footer {
		margin-inline: var(--space-2);
		min-width: 0;
	}

	section > header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-1);

		h2 {
			margin: 0 auto 0 0;
			font-size: var(--font-5);
		}

		a {
			font-size: var(--font-3);
			color: var(--gray-10);
		}
	}

	/* Channel rows scroll sideways on narrow screens instead of growing tall */
	section > ul:not(.grid, .list),
	[data-own] > ul,
	nav[data-tags] {
		display: flex;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;

		> * {
			flex-shrink: 0;
		}
	}

	section > .grid {
		margin: 0;
	}

	/* Visitors' tags: one row under the header that scrolls sideways */
	nav[data-tags] {
		flex-wrap: nowrap;
		margin-inline: var(--space-2);
		min-height: 2.25rem;
	}

	/* Play, the tag (its tracks in your channel) and search everywhere, in one chip */
	.tag-chip {
		gap: 0;
		padding-inline: var(--space-1);

		> button,
		> a:not(.chip-label) {
			display: inline-grid;
			place-items: center;
			min-width: 1.75rem;
			min-height: 1.75rem;
			padding: 0;
			border: 0;
			border-radius: 50%;
			background: none;
			color: var(--gray-10);
		}

		> .chip-label {
			padding-inline: var(--space-1);
			color: inherit;
			text-decoration: none;
		}

		@media (hover: hover) and (pointer: fine) {
			> button:hover,
			> a:not(.chip-label):hover {
				background: var(--color-control-hover);
				color: inherit;
			}

			> .chip-label:hover {
				text-decoration: underline;
			}
		}
	}

	/* Skeletons: the shape of what's coming, at its size */
	.skeleton,
	.skeleton-text {
		--skeleton: light-dark(var(--gray-3), var(--gray-4));
		@media (prefers-reduced-motion: no-preference) {
			animation: breathe 1.6s ease-in-out infinite alternate;
		}
	}

	@keyframes breathe {
		from {
			opacity: 1;
		}
		to {
			opacity: 0.55;
		}
	}

	[data-own].skeleton > span {
		width: 3.5rem;
		aspect-ratio: 1;
		border-radius: var(--border-radius);
		background: var(--skeleton);
	}

	span.chip.skeleton {
		flex-shrink: 0;
		background: var(--skeleton);
		border-color: transparent;
	}

	.skeleton-text {
		font-size: var(--font-5);
	}

	.skeleton-text::before {
		content: '';
		display: inline-block;
		width: 12rem;
		height: 0.8em;
		border-radius: var(--border-radius);
		background: var(--skeleton);
	}

	/* A track row: 3.5rem inside a 1px border, then the list's 2px gap */
	.list.skeleton {
		margin: 0;
		padding: 0;
		list-style: none;

		> li {
			display: flex;
			align-items: center;
			gap: var(--space-2);
			box-sizing: border-box;
			height: calc(3.5rem + 2px);
			margin-bottom: 2px;
			padding-inline: 0 0.5rem;
			overflow: hidden;
			border: 1px solid var(--color-interface-border);
			border-radius: var(--border-radius);

			&::before,
			&::after {
				content: '';
				border-radius: var(--media-radius);
				background: var(--skeleton);
			}

			/* artwork, then the title */
			&::before {
				width: var(--track-row-artwork-size);
				height: 100%;
				border-radius: 0;
			}

			&::after {
				width: clamp(8rem, 40%, 22rem);
				height: 0.8em;
			}
		}
	}

	/* A channel card: square artwork over name, slug and a line or two of description */
	.grid.skeleton > li {
		display: flex;
		flex-direction: column;
		border: 1px solid var(--color-interface-border);
		border-radius: var(--border-radius);

		> span:first-child {
			aspect-ratio: 1;
			border-radius: var(--border-radius) var(--border-radius) 0 0;
			background: var(--skeleton);
		}

		/* name, slug, description and footer: the average real card */
		> span:last-child {
			height: 12.5rem;
		}
	}

	/* Rows line up with the section headings */
	section :global(.track-with-channel) {
		padding-inline: 0;
	}

	/* Your channel follows the home column, not the window: beside an open deck the column
	   is narrow on a wide screen. Wide, it is one row: avatar, name and stats, actions.
	   Narrower, the actions get their own row of even buttons that wrap. */
	[data-own] {
		display: grid;
		grid-template-columns: 3.5rem minmax(0, 1fr);
		grid-template-areas:
			'avatar title'
			'actions actions'
			'tags tags';
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-3);
		border-radius: var(--border-radius);
		background: var(--color-card);

		> a {
			grid-area: avatar;
		}

		hgroup {
			grid-area: title;
			min-width: 0;
			margin: 0;

			h2 {
				margin: 0;
				overflow-wrap: anywhere;
				a {
					text-decoration: none;
				}
			}

			p {
				display: flex;
				flex-wrap: wrap;
				align-items: center;
				gap: 0 var(--space-2);
				margin: 0;
				font-size: var(--font-3);
				color: var(--gray-10);

				> * {
					white-space: nowrap;
				}

				a {
					color: inherit;
				}
			}

			.live {
				display: inline-flex;
				align-items: center;
				gap: 0.25em;
				color: var(--accent-9);
			}
		}

		> menu {
			grid-area: actions;
			display: flex;
			flex-wrap: wrap;
			gap: var(--space-1);
			margin: 0;
			padding: 0;

			/* Each grows to fill its row, so a wrapped row ends flush too */
			> li {
				display: flex;
				flex: 1 1 auto;
			}

			/* One size for every action: Add track brings the nav's small label */
			:global(.btn) {
				flex: 1;
				justify-content: center;
			}
			:global(.btn-label) {
				font-size: inherit;
			}
		}

		/* The tags scroll sideways to the card's edges, and fade there so the cut reads as more */
		> ul {
			grid-area: tags;
			margin-inline: calc(-1 * var(--space-3));
			padding-inline: var(--space-3);
			scroll-padding-inline: var(--space-3);
			mask-image: linear-gradient(
				to right,
				transparent,
				#000 var(--space-3),
				#000 calc(100% - 2 * var(--space-3)),
				transparent
			);
		}

		/* A long name wraps less, and reads as one block with its stats */
		@container home (width < 26rem) {
			hgroup h2 {
				font-size: var(--font-6);
				line-height: 1.25;
			}
		}

		@container home (width >= 50rem) {
			grid-template-columns: 3.5rem minmax(0, 1fr) auto;
			grid-template-areas:
				'avatar title actions'
				'tags tags tags';
		}
	}

	/* Room for LATEST_COUNT track rows: 3.5rem, a 1px border each side and the 2px gap */
	.feed {
		min-height: calc(7 * (3.5rem + 4px));
	}

	.feed > .empty {
		padding-block: var(--space-3);
		color: var(--gray-10);
	}

	section > a.more {
		display: inline-block;
		margin-top: var(--space-1);
		font-size: var(--font-3);
		color: var(--gray-10);
	}

	/* The checklist in the feed's place */
	section > aside {
		margin: 0 0 var(--space-2);
	}

	aside {
		position: relative;
		padding: var(--space-3);
		border-radius: var(--border-radius);
		background: var(--color-card);

		> button {
			position: absolute;
			top: var(--space-1);
			right: var(--space-1);
		}

		ol {
			display: flex;
			flex-direction: column;
			gap: var(--space-1);
			margin: 0;
			padding: 0;
			list-style: none;
		}

		li:has(input:checked) {
			color: var(--gray-8);
			text-decoration: line-through;
			a {
				color: inherit;
			}
		}
	}

	footer {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-3);
		font-size: var(--font-3);
		color: var(--gray-10);

		a {
			color: inherit;
		}
	}
</style>
