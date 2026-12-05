<script>
	import {resolve} from '$app/paths'
	import {relativeDate, formatDuration} from '#lib/dates.js'
	import LinkEntities from '#lib/components/link-entities.svelte'
	import Tag from '#lib/components/tag.svelte'
	import Icon from '#lib/components/icon.svelte'
	import TrackMetaShell from '#lib/components/track-meta-shell.svelte'
	import {playTrack, togglePlayPause} from '#lib/api.js'
	import {parseUrl} from 'media-now/parse-url'
	import {parseTitle} from 'media-now/parse-title'
	import {appState} from '#lib/app-state.svelte.js'
	import * as m from '#lib/paraglide/messages.js'

	let {data, channel = undefined} = $props()
	const sourceProvider = $derived(
		data?.provider || (data?.url ? parseUrl(data.url)?.provider : null) || null
	)
	const parsedTitle = $derived(data?.title ? parseTitle(data.title) : null)
	const parsedArtist = $derived(parsedTitle?.artist || null)
	const parsedRecording = $derived(parsedTitle?.title || null)
	const hasMetadata = $derived(
		Boolean(
			data?.has_youtube_meta ||
			data?.has_musicbrainz_meta ||
			data?.has_discogs_meta ||
			data?.youtube_data ||
			data?.musicbrainz_data ||
			data?.discogs_data
		)
	)

	// Same derivation as track-card: a deck playing this track wins, then any deck with it loaded.
	const loadedDecks = $derived(
		Object.entries(appState.decks).filter(([, d]) => d.playlist_track === data?.id)
	)
	const playingDeck = $derived(loadedDecks.find(([, d]) => d.is_playing))
	const loadedDeckId = $derived((playingDeck ?? loadedDecks[0])?.[0])
	const isTrackPlaying = $derived(Boolean(playingDeck))
	const playLabel = $derived(isTrackPlaying ? m.common_pause() : m.common_play())
	function onPlayClick() {
		if (loadedDeckId != null) togglePlayPause(Number(loadedDeckId))
		else playTrack(appState.active_deck_id, data.id, null, 'user_click_track')
	}
</script>

<TrackMetaShell {data} emptyMessage={m.track_meta_no_data()}>
	{#snippet toolbarExtra()}
		<button type="button" onclick={onPlayClick} title={playLabel} aria-label={playLabel}>
			<Icon icon={isTrackPlaying ? 'pause' : 'play-fill'} />
			{playLabel}
		</button>
		<button
			type="button"
			onclick={() => {
				appState.modal_track_add = {track: data}
			}}
			title={m.track_add_to_radio()}
			aria-label={m.track_add_to_radio()}
			disabled={!appState.user}
		>
			<Icon icon="add" />
		</button>
		{#if channel && data}
			<button
				type="button"
				onclick={() => (appState.modal_share = {track: data, channel})}
				title={m.share_native()}
				aria-label={m.share_native()}
			>
				<Icon icon="share" />
			</button>
		{/if}
	{/snippet}

	{#if data.title}
		<dt><Icon icon="html" size={14} /> {m.track_meta_title()}</dt>
		<dd>{data.title}</dd>
	{/if}

	{#if parsedArtist}
		<dt><Icon icon="users" size={14} /> {m.track_meta_artist()}</dt>
		<dd>{parsedArtist}</dd>
	{/if}

	{#if parsedRecording && parsedRecording !== data.title}
		<dt><Icon icon="circle-info" size={14} /> {m.track_meta_recording()}</dt>
		<dd>{parsedRecording}</dd>
	{/if}

	{#if data.description}
		<dt><Icon icon="message-circle" size={14} /> {m.track_meta_description()}</dt>
		<dd class="description">
			<LinkEntities slug={data.slug ?? undefined} filterMentions text={data.description} />
		</dd>
	{/if}

	{#if data.duration}
		<dt><Icon icon="history" size={14} /> {m.track_meta_duration()}</dt>
		<dd>{formatDuration(data.duration)}</dd>
	{/if}

	{#if data.tags && data.tags.length > 0}
		<dt><Icon icon="tag" size={14} /> {m.track_meta_tags()}</dt>
		<dd class="tags">
			{#each data.tags as tag (tag)}
				<Tag
					href={resolve('/search') +
						'?q=' +
						encodeURIComponent(data.slug ? `@${data.slug} #${tag}` : `#${tag}`)}>#{tag}</Tag
				>
			{/each}
		</dd>
	{/if}

	{#if data.mentions && data.mentions.length > 0}
		<dt><Icon icon="users" size={14} /> {m.track_meta_mentions()}</dt>
		<dd class="mentions">
			{#each data.mentions as mention (mention)}
				<Tag href={resolve('/[slug]', {slug: mention})}>@{mention}</Tag>
			{/each}
		</dd>
	{/if}

	{#if data.created_at}
		<dt><Icon icon="history" size={14} /> {m.track_meta_added()}</dt>
		<dd>{relativeDate(data.created_at)}</dd>
	{/if}

	{#if data.updated_at && data.updated_at !== data.created_at}
		<dt><Icon icon="history" size={14} /> {m.track_meta_updated()}</dt>
		<dd>{relativeDate(data.updated_at)}</dd>
	{/if}

	{#if data.url}
		<dt><Icon icon="document-download" size={14} /> {m.track_meta_source()}</dt>
		<dd>
			<a {...{href: data.url, target: '_blank', rel: 'noopener noreferrer nofollow ugc'}}>
				{sourceProvider || 'unknown'}
			</a>
		</dd>
	{/if}

	{#if hasMetadata}
		<dt><Icon icon="sparkles" size={14} /> {m.track_meta_metadata()}</dt>
		<dd>
			{#if data.has_youtube_meta || data.youtube_data}{m.track_meta_flag_youtube()}{/if}
			{#if data.has_musicbrainz_meta || data.musicbrainz_data}{m.track_meta_flag_musicbrainz()}{/if}
			{#if data.has_discogs_meta || data.discogs_data}{m.track_meta_flag_discogs()}{/if}
		</dd>
	{/if}
</TrackMetaShell>

<style>
	.description {
		white-space: pre-wrap;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}

	.mentions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1);
	}
</style>
