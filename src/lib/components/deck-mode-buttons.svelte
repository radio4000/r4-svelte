<script>
	/**
	 * The deck's mode, in the same spot and style at every deck size: Auto (∞) and Live (signal).
	 * Filled means in the mode and in sync: a click leaves it (listening, auto) or stops it
	 * (broadcasting). Outlined while drifted: a click resyncs. Outlined Auto on a normal deck joins.
	 */
	import {appState} from '#lib/app-state.svelte.js'
	import {rejoinAutoRadio} from '#lib/api.js'
	import {resyncAutoRadio, leaveAutoRadio} from '#lib/player/auto-radio-actions.js'
	import {leaveBroadcast, resyncBroadcastDeck, stopBroadcast} from '#lib/broadcast.js'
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
	let liveDrifted = $derived(Boolean(listeningTo && deck?.listening_drifted))
	let liveTitle = $derived(
		broadcastingFrom
			? m.broadcast_stop_button()
			: liveDrifted
				? m.decks_compact_sync_action()
				: m.broadcasts_leave()
	)

	function onLive() {
		if (broadcastingFrom) stopBroadcast(broadcastingFrom)
		else if (liveDrifted) resyncBroadcastDeck(deckId)
		else leaveBroadcast(deckId)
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
	.live-mode-btn {
		position: relative;
	}
</style>
