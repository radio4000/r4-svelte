<script>
	/** One slider across the open local decks, left to right. Sets each deck's volume (no Web Audio: the iframes can't be processed). */
	import {appState, deckAccent} from '#lib/app-state.svelte.js'
	import {crossfadeGains, sortedDeckIds} from '#lib/deck.js'
	import {setDeckVolume} from '#lib/api.js'

	let allDeckIds = $derived(sortedDeckIds(appState.decks))
	let deckIds = $derived(allDeckIds.filter((id) => !appState.decks[id]?.listening_to_channel_id))
	let position = $state(0.5)
	let max = $derived(deckIds.length - 1)

	function fade(value) {
		position = value
		const gains = crossfadeGains(deckIds.length, value)
		deckIds.forEach((id, i) => setDeckVolume(id, gains[i]))
	}
</script>

{#if deckIds.length >= 2}
	<div class="crossfader">
		<div class="labels" aria-hidden="true">
			{#each deckIds as id (id)}
				<span style:color={deckAccent(allDeckIds, id)}
					>{appState.decks[id]?.playlist_slug ? `@${appState.decks[id].playlist_slug}` : id}</span
				>
			{/each}
		</div>
		<input
			type="range"
			min="0"
			{max}
			step="0.01"
			value={Math.min(position, max)}
			aria-label="Cross-fader"
			oninput={(e) => fade(Number(e.currentTarget.value))}
		/>
	</div>
{/if}

<style>
	.crossfader {
		padding: var(--space-1) var(--space-2);
		border-radius: var(--border-radius);
		background: var(--floating-bg);
		border: var(--floating-border);
	}

	.labels {
		display: flex;
		justify-content: space-between;
		font-size: var(--font-2);
		font-weight: bold;
	}

	input {
		width: 100%;
	}
</style>
