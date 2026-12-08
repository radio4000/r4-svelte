<script>
	/**
	 * Plays as one-line rows: when (a time today, else the day), the track, its length. The title
	 * opens the track; nothing here plays, so a click on air never changes what everyone hears.
	 * Used by the homepage's Recently played and the on-air This session.
	 */
	import {resolve} from '$app/paths'
	import {dayLabel, formatDuration} from '#lib/dates.js'
	import {getLocale} from '#lib/paraglide/runtime.js'
	import {isDbId} from '#lib/utils.js'

	/** @typedef {{id: string, created_at: string, track: import('#lib/types.js').Track}} Play */
	/** @type {{
	 *  plays: Play[],
	 *  ownSlug?: string,
	 *  status?: (play: Play) => string | undefined,
	 *  tag?: (play: Play) => string | undefined
	 * }} */
	let {plays, ownSlug, status, tag} = $props()

	const clock = $derived(new Intl.DateTimeFormat(getLocale(), {hour: '2-digit', minute: '2-digit'}))
	const today = new Date().toDateString()
	/** @param {string} iso */
	function when(iso) {
		const date = new Date(iso)
		return date.toDateString() === today ? clock.format(date) : dayLabel(date, getLocale())
	}
</script>

<ol data-plays>
	{#each plays as play (play.id)}
		{@const now = status?.(play)}
		{@const label = tag?.(play)}
		<li>
			{#if now}
				<span data-now>{now}</span>
			{:else}
				<time datetime={play.created_at}>{when(play.created_at)}</time>
			{/if}
			{#if isDbId(play.track.id) && play.track.slug}
				<a
					href={resolve('/[slug]/tracks/[tid]/(tabs)', {slug: play.track.slug, tid: play.track.id})}
					>{play.track.title}{#if play.track.slug !== ownSlug}<small>@{play.track.slug}</small
						>{/if}</a
				>
			{:else}
				<span data-title>{play.track.title}</span>
			{/if}
			<span
				>{#if label}<small data-deck>{label}</small>{/if}
				{play.track.duration ? formatDuration(play.track.duration) : ''}</span
			>
		</li>
	{/each}
</ol>

<style>
	ol {
		display: grid;
		gap: 2px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-variant-numeric: tabular-nums;
	}

	li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 0 var(--space-2);
		padding: var(--space-1) var(--space-2);
		border-radius: var(--border-radius);
		background: var(--color-card);
	}

	time,
	span:not([data-title]) {
		font-size: var(--font-3);
		color: var(--gray-10);
		white-space: nowrap;
	}

	[data-now] {
		color: var(--accent-9);
	}

	[data-deck] {
		margin-inline-end: var(--space-1);
		font-size: var(--font-2);
	}

	a,
	[data-title] {
		min-width: 0;
		overflow: hidden;
		color: inherit;
		text-decoration: none;
		text-overflow: ellipsis;
		white-space: nowrap;

		small {
			margin-inline-start: 0.4em;
			color: var(--gray-10);
		}

		@media (hover: hover) and (pointer: fine) {
			&:hover {
				text-decoration: underline;
			}
		}
	}
</style>
