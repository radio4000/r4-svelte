<script>
	/**
	 * The decks on air as lanes in time: this session's plays left of "now", the possible
	 * schedule right of it, each track a block as long as it lasts (see on-air-timeline.ts).
	 * The same on every screen: lanes run left to right and scroll sideways, opening with "now"
	 * a third of the way in. A block's title links to the track; nothing here plays.
	 */
	import {resolve} from '$app/paths'
	import {untrack} from 'svelte'
	import {formatDuration} from '#lib/dates.js'
	import {isDbId} from '#lib/utils.js'
	import {tooltip} from '#lib/components/tooltip-attachment.svelte.js'
	import * as m from '#lib/paraglide/messages.js'

	/** Pixels per minute: a 4-minute track is about a title wide */
	const SCALE = 14
	const MINUTE = 60_000
	const PAST = 60 * MINUTE
	const AHEAD = 75 * MINUTE

	/** @type {{
	 *  lanes: {deckId: number, label: string, blocks: import('./on-air-timeline.js').Block[]}[],
	 *  now: number,
	 *  since: number,
	 *  clock: Intl.DateTimeFormat
	 * }} */
	let {lanes, now, since, clock} = $props()

	const from = $derived(Math.min(now - 5 * MINUTE, Math.max(since, now - PAST)))
	const to = $derived(
		Math.max(
			now + 15 * MINUTE,
			Math.min(now + AHEAD, Math.max(...lanes.flatMap((l) => l.blocks.map((b) => b.end))))
		)
	)
	/** @param {number} t */
	const x = (t) => ((Math.min(Math.max(t, from), to) - from) / MINUTE) * SCALE
	const width = $derived(x(to))
	// Every quarter hour on the clock
	const ticks = $derived.by(() => {
		const q = 15 * MINUTE
		const out = []
		for (let t = Math.ceil(from / q) * q; t <= to; t += q) out.push(t)
		return out
	})

	/** @param {import('./on-air-timeline.js').Block} block @param {string} label */
	function detail(block, label) {
		const length = block.skip
			? m.home_onair_schedule_skip()
			: block.unknown
				? '?'
				: formatDuration((block.end - block.start) / 1000)
		return [
			`${block.earliest ? '≥ ' : ''}${clock.format(block.at)}`,
			block.track.title,
			length,
			label
		]
			.filter(Boolean)
			.join(' · ')
	}

	/** @type {HTMLElement | undefined} */
	let scroller = $state()
	// Open with "now" a third of the way in, once
	$effect(() => {
		if (!scroller) return
		untrack(() => {
			if (scroller) scroller.scrollLeft = x(now) - scroller.clientWidth / 3
		})
	})
</script>

<div data-timeline style:--lanes={lanes.length}>
	{#if lanes.length > 1}
		<ol data-labels aria-hidden="true">
			{#each lanes as lane (lane.deckId)}<li>{lane.label}</li>{/each}
		</ol>
	{/if}
	<div data-scroller bind:this={scroller}>
		<div data-canvas style:width="{width}px">
			<div data-axis aria-hidden="true">
				{#each ticks as t (t)}
					<time style:left="{x(t)}px">{clock.format(t)}</time>
				{/each}
			</div>
			{#each lanes as lane (lane.deckId)}
				<ol data-lane aria-label={lane.label || undefined}>
					{#each lane.blocks.filter((b) => b.end >= from && b.start <= to) as block (block.key)}
						{@const content = detail(block, lane.label)}
						<li
							data-kind={block.kind}
							class:unknown={block.unknown}
							class:earliest={block.earliest}
							class:skip={block.skip}
							style:left="{x(block.start)}px"
							style:width="{block.skip ? 3 : Math.max(3, x(block.end) - x(block.start))}px"
						>
							{#if isDbId(block.track.id) && block.track.slug}
								<a
									href={resolve('/[slug]/tracks/[tid]/(tabs)', {
										slug: block.track.slug,
										tid: block.track.id
									})}
									aria-label={content}
									{@attach tooltip({content})}
									>{#if !block.skip}<time>{block.earliest ? '≥' : ''}{clock.format(block.at)}</time
										>{block.track.title}{/if}</a
								>
							{:else}
								<span aria-label={content} {@attach tooltip({content})}
									>{#if !block.skip}<time>{clock.format(block.at)}</time>{block.track
											.title}{/if}</span
								>
							{/if}
						</li>
					{/each}
				</ol>
			{/each}
			<div data-now style:left="{x(now)}px" aria-hidden="true">
				<span>{clock.format(now)}</span>
			</div>
		</div>
	</div>
</div>

<style>
	[data-timeline] {
		--lane: 3rem;
		--axis: 1.5rem;
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		gap: var(--space-2);
		font-variant-numeric: tabular-nums;
	}

	/* One lane: no label column */
	[data-scroller]:only-child {
		grid-column: 1 / -1;
	}

	[data-labels] {
		display: grid;
		grid-auto-rows: var(--lane);
		gap: 2px;
		align-items: center;
		margin: 0;
		padding: var(--axis) 0 0;
		list-style: none;
		font-size: var(--font-2);
		color: var(--gray-10);
		white-space: nowrap;
	}

	[data-scroller] {
		overflow-x: auto;
		overscroll-behavior-x: contain;
		padding-bottom: var(--space-1);
	}

	[data-canvas] {
		position: relative;
		display: grid;
		grid-auto-rows: var(--lane);
		gap: 2px;
		padding-top: var(--axis);
	}

	[data-axis] {
		position: absolute;
		inset: 0 0 auto;
		height: var(--axis);

		time {
			position: absolute;
			translate: -50% 0;
			font-size: var(--font-1);
			white-space: nowrap;
			color: var(--gray-9);
		}
	}

	[data-lane] {
		position: relative;
		margin: 0;
		padding: 0;
		list-style: none;
		border-radius: var(--border-radius);
		background: light-dark(var(--gray-2), var(--gray-2));

		> li {
			position: absolute;
			inset-block: 0;
			display: flex;
			box-sizing: border-box;
			overflow: hidden;
			border: 1px solid var(--color-interface-border);
			border-radius: var(--border-radius);
			background: var(--color-card);

			> a,
			> span {
				display: block;
				flex: 1;
				min-width: 0;
				padding: 0.2rem 0.4rem;
				overflow: hidden;
				color: inherit;
				font-size: var(--font-3);
				line-height: 1.2;
				text-decoration: none;
				text-overflow: ellipsis;
				white-space: nowrap;
			}

			time {
				display: block;
				font-size: var(--font-1);
				color: var(--gray-10);
			}
		}

		> [data-kind='past'] {
			opacity: 0.6;
		}

		> [data-kind='now'] {
			border-color: var(--accent-9);
		}

		> .unknown,
		> .earliest {
			border-style: dashed;
		}

		> .skip {
			border: 0;
			background: var(--gray-8);
		}
	}

	/* "now" across every lane */
	[data-now] {
		position: absolute;
		inset-block: 0;
		width: 2px;
		translate: -1px 0;
		background: var(--accent-9);
		pointer-events: none;

		span {
			position: absolute;
			top: 0;
			left: 4px;
			font-size: var(--font-1);
			color: var(--accent-9);
			white-space: nowrap;
		}
	}
</style>
