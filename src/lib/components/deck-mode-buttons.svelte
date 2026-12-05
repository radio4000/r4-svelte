<script>
	/**
	 * The deck's mode, in the same spot and style at every deck size: Auto (∞) and Live (signal).
	 * Filled means in the mode and in sync: a click leaves auto or stops a broadcast. For a listener,
	 * filled reads Live (Leave is in the deck menu); it goes outlined when drifted or after the
	 * listener played, paused, skipped or seeked, and a click syncs. Outlined Auto joins.
	 * The listener count sits inside the button's corner, so the deck card's clipping can't cut it.
	 */
	import {appState} from '#lib/app-state.svelte.js'
	import {listeningBehind} from '#lib/player/deck-mode.js'
	import {rejoinAutoRadio} from '#lib/api.js'
	import {resyncAutoRadio, leaveAutoRadio} from '#lib/player/auto-radio-actions.js'
	import {resyncBroadcastDeck, stopBroadcast} from '#lib/broadcast.js'
	import * as m from '#lib/paraglide/messages.js'
	import Icon from '#lib/components/icon.svelte'
	import AutoRadioButton from '#lib/components/auto-radio-button.svelte'
	import PresenceCount from '#lib/components/presence-count.svelte'
	import {tooltip} from '#lib/components/tooltip-attachment.svelte.js'

	/** @type {{deckId: number, count?: number, autoRadioAvailable?: boolean, size?: number}} */
	let {deckId, count = 0, autoRadioAvailable = false, size = 14} = $props()

	let deck = $derived(appState.decks[deckId])
	let listeningTo = $derived(deck?.listening_to_channel_id)
	let broadcastingFrom = $derived(deck?.broadcasting_channel_id)
	let live = $derived(Boolean(listeningTo || broadcastingFrom))
	let liveDrifted = $derived(listeningBehind(deck))
	let liveTitle = $derived(
		broadcastingFrom
			? m.broadcast_stop_button()
			: liveDrifted
				? m.decks_compact_sync_action()
				: m.decks_compact_sync_live()
	)

	function onLive() {
		if (broadcastingFrom) stopBroadcast(broadcastingFrom)
		else resyncBroadcastDeck(deckId)
	}
</script>

{#if deck?.auto_radio}
	<AutoRadioButton
		class="mode-on"
		live
		drifted={!!deck.auto_radio_drifted}
		{size}
		count={live ? 0 : count}
		onclick={() => (deck?.auto_radio_drifted ? resyncAutoRadio(deckId) : leaveAutoRadio(deckId))}
	/>
{:else if autoRadioAvailable && !listeningTo}
	<AutoRadioButton {size} onclick={() => rejoinAutoRadio(deckId)} />
{/if}
{#if live}
	<button
		type="button"
		class={['live-mode-btn', 'mode-on', {active: !liveDrifted}]}
		aria-label={liveTitle}
		onclick={onLive}
		{@attach tooltip({content: liveTitle})}
	>
		<Icon icon="signal" {size} />
		<PresenceCount {count} corner />
	</button>
{/if}

<style>
	/* Badge inside the button's top-right corner: no overflow, no change to the row's size.
	   :global for Auto, whose button lives in AutoRadioButton. */
	:global(.mode-on) {
		position: relative;
	}

	:global(button.mode-on > .presence-count.corner) {
		top: 1px;
		right: 1px;
		height: 1.25em;
		min-width: 1.25em;
		padding: 0 0.2em;
		font-size: 0.6rem;
	}
</style>
