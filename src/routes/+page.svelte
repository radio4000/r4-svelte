<script>
	/** Homepage in sections: your channel, who is live, who you follow, the latest tracks, featured channels. */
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
	import {loadDeckView, newestFirst, playTrack, toggleChannelPlay} from '#lib/api.js'
	import {findChannelDeck} from '#lib/deck.js'
	import {appPresence} from '#lib/presence.svelte.js'
	import ChannelAvatar from '#lib/components/channel-avatar.svelte'
	import ChannelCard from '#lib/components/channel-card.svelte'
	import ChannelMicroCard from '#lib/components/channel-micro-card.svelte'
	import BroadcastCard from '#lib/components/broadcast-card.svelte'
	import AddTrackDialog from '#lib/components/track-add-dialog.svelte'
	import BroadcastToggle from '#lib/components/broadcast-toggle.svelte'
	import Tracklist from '#lib/components/tracklist.svelte'
	import Dialog from '#lib/components/dialog.svelte'
	import Icon from '#lib/components/icon.svelte'
	import PageHeader from '#lib/components/page-header.svelte'
	import SearchInput from '#lib/components/search-input.svelte'
	import Seo from '#lib/components/seo.svelte'
	import * as m from '#lib/paraglide/messages.js'

	const FEATURED_COUNT = 12
	const FEATURED_COUNT_LOGGEDOUT = 20
	const FEATURED_DAYS = 30
	const LATEST_COUNT = 20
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
		const featured = extractHashtags(userChannel.description ?? '').map((t) => t.slice(1))
		const first = featured.map(
			(tag) => byCount.find((t) => t.value === tag) ?? {value: tag, count: 0}
		)
		const rest = byCount.filter((t) => !featured.includes(t.value))
		return [...first, ...rest].slice(0, TAG_COUNT)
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

	const showOnboarding = $derived(
		!follows.isLoading &&
			!!userChannel &&
			(!userChannel.track_count || !follows.followedIds.length || !userChannel.image)
	)

	// Who is live, the channels you follow first; then the rest of who you follow
	const broadcastsQuery = useLiveQuery(broadcastsCollection)
	const followedIds = $derived(new Set(follows.followedIds))
	const liveBroadcasts = $derived(
		(broadcastsQuery.data ?? [])
			.filter((b) => b.channels)
			.toSorted(
				(a, b) =>
					Number(followedIds.has(b.channel_id)) - Number(followedIds.has(a.channel_id)) ||
					(b.track_played_at ?? '').localeCompare(a.track_played_at ?? '')
			)
	)
	const liveIds = $derived(new Set(liveBroadcasts.map((b) => b.channel_id)))
	const followedChannels = $derived(follows.followedChannels.filter((c) => !liveIds.has(c.id)))

	// Latest tracks: from the channels you follow, else from everyone
	const followedSlugs = $derived(
		follows.followedChannels
			.map((c) => c.slug)
			.toSorted()
			.join(',')
	)
	const latestQuery = useLiveQuery((q) => {
		const tracks = q.from({t: tracksCollection})
		const scoped = followedSlugs
			? tracks.where(({t}) => inArray(t.slug, followedSlugs.split(',')))
			: tracks
		return scoped
			.orderBy(({t}) => t.created_at, {direction: 'desc', stringSort: 'lexical'})
			.limit(LATEST_COUNT)
	})
	const latestTracks = $derived(
		/** @type {import('#lib/types.js').Track[]} */ (latestQuery.data ?? [])
	)

	// Featured: a daily pick from the quality pool
	let featuredPool = $state(/** @type {import('#lib/types.js').Channel[]} */ ([]))
	let featuredLoaded = $state(false)
	$effect(() => {
		getFeaturedPool(FEATURED_DAYS)
			.then((pool) => (featuredPool = pool))
			.catch((e) => console.warn('[homepage] failed to load featured channels', e))
			.finally(() => (featuredLoaded = true))
	})
	const featuredChannels = $derived(
		pickFeatured(featuredPool, {
			count: isSignedIn ? FEATURED_COUNT : FEATURED_COUNT_LOGGEDOUT,
			seed: dailySeed()
		})
	)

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

<Seo title={m.home_title({appName})} plain />

<r4-home>
	<PageHeader wrap>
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
		{#if !isSignedIn && discoveryTags.length}
			<nav aria-label={m.home_tag_suggestions_label()}>
				{#each discoveryTags as tag (tag)}
					<a class="btn chip" href={resolve('/search') + `?q=${encodeURIComponent('#' + tag)}`}
						>#{tag}</a
					>
				{/each}
			</nav>
		{/if}
	</PageHeader>

	{#if userChannel}
		<section aria-label={m.home_your_channel()} data-own>
			<a href={resolve('/[slug]', {slug: userChannel.slug})}>
				<ChannelAvatar id={userChannel.image} alt={userChannel.name} />
			</a>
			<hgroup>
				<h2><a href={resolve('/[slug]', {slug: userChannel.slug})}>{userChannel.name}</a></h2>
				<p>
					<a href={resolve('/[slug]/tracks', {slug: userChannel.slug})}
						>{m.home_dashboard_tracks()} {(userChannel.track_count ?? 0).toLocaleString()}</a
					>
					{#if followerConn.ids.length}
						· <a href={resolve('/[slug]/followers', {slug: userChannel.slug})}
							>{m.nav_followers()} {followerConn.ids.length.toLocaleString()}</a
						>
					{/if}
				</p>
			</hgroup>
			<menu>
				{#if userChannel.track_count}
					<li>
						<button
							type="button"
							class="btn"
							aria-pressed={Boolean(ownDeck?.is_playing)}
							onclick={() => toggleChannelPlay(userChannel)}
						>
							<Icon icon={ownDeck?.is_playing ? 'pause' : 'play-fill'} />
							{ownDeck?.is_playing ? m.common_pause() : m.common_play()}
						</button>
					</li>
				{/if}
				<li><AddTrackDialog label={m.track_add_title()} /></li>
				<li><BroadcastToggle channel={userChannel} /></li>
			</menu>
			{#if ownTags.length}
				<ul>
					{#each ownTags as { value, count } (value)}
						<li>
							<button
								type="button"
								class="btn chip"
								onclick={() => playChannelTag(value)}
								title={m.home_tag_play_title({value})}
							>
								#{value} <small>{count}</small>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if showOnboarding && appState.show_onboarding_hint}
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
						<input type="checkbox" disabled checked={!!userChannel.track_count} />
						<a href={resolve('/[slug]/tracks', {slug: userChannel.slug})}
							>{m.home_onboarding_add_track()}</a
						>
					</li>
					<li>
						<input type="checkbox" disabled checked={follows.followedIds.length > 0} />
						<a href={resolve('channels/featured')}>{m.home_onboarding_follow_radio()}</a>
					</li>
					<li>
						<input type="checkbox" disabled checked={!!userChannel.image} />
						<a href={resolve('/[slug]/edit', {slug: userChannel.slug})}
							>{m.home_onboarding_add_image()}</a
						>
					</li>
				</ol>
			</aside>
		{/if}
	{/if}

	{#if liveBroadcasts.length}
		<section>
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

	<section>
		<header>
			<h2>{followedSlugs ? m.home_latest_following() : m.home_latest()}</h2>
			<a
				href={followedSlugs ? resolve('/explore/tracks/network') : resolve('explore/tracks/recent')}
				>{m.home_see_all()}</a
			>
		</header>
		{#if latestTracks.length}
			<Tracklist
				tracks={latestTracks}
				showSlug
				playContext
				playlistTitle={followedSlugs ? m.home_latest_following() : m.home_latest()}
			/>
		{:else if !latestQuery.isReady}
			<p role="status">{m.common_loading()}</p>
		{/if}
	</section>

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
			<p role="status">{m.common_loading()}</p>
		{/if}
	</section>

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
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		padding-bottom: var(--space-3);

		:global(.page-header > nav) {
			display: flex;
			flex-wrap: wrap;
			align-items: center;
			gap: var(--space-1);
			width: 100%;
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
			margin: 0;
			font-size: var(--font-5);
		}

		a {
			font-size: var(--font-3);
			color: var(--gray-10);
		}
	}

	/* Channel rows scroll sideways on narrow screens instead of growing tall */
	section > ul:not(.grid),
	[data-own] > ul {
		display: flex;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scrollbar-width: none;

		> li {
			flex-shrink: 0;
		}
	}

	section > .grid {
		margin: 0;
	}

	/* Rows line up with the section headings */
	section :global(.track-with-channel) {
		padding-inline: 0;
	}

	[data-own] {
		display: grid;
		grid-template-columns: 3.5rem 1fr auto;
		grid-template-areas:
			'avatar title actions'
			'tags tags tags';
		align-items: center;
		gap: var(--space-2) var(--space-3);
		padding: var(--space-3);
		border-radius: var(--border-radius);
		background: light-dark(var(--gray-1), var(--gray-2));

		> a {
			grid-area: avatar;
		}

		hgroup {
			grid-area: title;
			min-width: 0;
			margin: 0;

			h2 {
				margin: 0;
				a {
					text-decoration: none;
				}
			}

			p {
				margin: 0;
				font-size: var(--font-3);
				color: var(--gray-10);
				a {
					color: inherit;
				}
			}
		}

		> menu {
			grid-area: actions;
			display: flex;
			gap: var(--space-1);
			margin: 0;
			padding: 0;
		}

		> ul {
			grid-area: tags;
		}

		@media (max-width: 640px) {
			grid-template-columns: 3.5rem 1fr;
			grid-template-areas:
				'avatar title'
				'actions actions'
				'tags tags';
		}
	}

	aside {
		position: relative;
		padding: var(--space-3);
		border-radius: var(--border-radius);
		background: var(--gray-2);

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
