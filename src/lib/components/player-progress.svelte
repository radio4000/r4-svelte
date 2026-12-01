<script>
	import {formatDuration} from '#lib/dates.js'

	/** @type {{currentTime: number, mediaDuration: number, trackDuration?: number | null, onseek?: (time: number) => void, disabled?: boolean, isPlaying?: boolean}} */
	let {
		currentTime,
		mediaDuration,
		trackDuration,
		onseek,
		disabled = false,
		isPlaying = false
	} = $props()

	let duration = $derived(Number.isFinite(mediaDuration) ? mediaDuration : (trackDuration ?? NaN))
	let hasDuration = $derived(Number.isFinite(duration) && duration > 0)
	let fill = $derived(hasDuration ? ((currentTime / duration) * 100).toFixed(1) : '0')
	let remainingTime = $derived(hasDuration ? Math.max(0, duration - currentTime) : NaN)
</script>

<menu class="progress">
	<time>{formatDuration(currentTime, '-:--')}</time>
	<!-- value waits for a duration: a range clamps it to the old max and won't move it back -->
	<input
		type="range"
		min="0"
		max={hasDuration ? duration : 0}
		step="any"
		value={hasDuration ? currentTime : 0}
		oninput={(e) => onseek?.(Number(e.currentTarget.value))}
		disabled={disabled || !hasDuration}
		class:inactive={!isPlaying && !disabled}
		style="--range-fill: {fill}%"
	/>
	<time class="remaining-time">-{formatDuration(remainingTime, '-:--')}</time>
	<time>{formatDuration(duration, '-:--')}</time>
</menu>

<style>
	.progress {
		align-items: center;
		padding: 0.5rem;
		line-height: 1;
	}

	.progress time {
		position: relative;
		top: 0.1em;
		font-size: var(--font-1);
		color: var(--gray-9);
		font-variant-numeric: tabular-nums;
		flex-shrink: 0;
	}

	.progress .remaining-time {
		color: var(--accent-9);
	}

	.progress input {
		flex: 1;
		z-index: 1;
		/* Taller hit area for seeking; the negative margin keeps the row height */
		min-height: 1.25rem;
		margin-block: -0.25rem;
	}

	.progress input.inactive {
		--range-color: var(--gray-6);
	}

	.progress input.inactive::-webkit-slider-thumb {
		background: var(--accent-9);
	}

	.progress input.inactive::-moz-range-thumb {
		background: var(--accent-9);
		border-color: var(--accent-9);
	}
</style>
