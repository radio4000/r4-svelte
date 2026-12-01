<script>
	import {eq} from '@tanstack/db'
	import {appState} from '#lib/app-state.svelte.js'
	import {
		startChannelBroadcast,
		stopBroadcast,
		joinBroadcast,
		leaveBroadcast
	} from '#lib/broadcast.js'
	import {broadcastsCollection} from '#lib/collections/broadcasts.js'
	import {
		findLoadedDeck,
		isBroadcasting as isBroadcastingDeck,
		isListeningToChannel
	} from '#lib/deck.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import Icon from '#lib/components/icon.svelte'
	import PresenceCount from '#lib/components/presence-count.svelte'
	import {tooltip} from '#lib/components/tooltip-attachment.svelte.js'
	import * as m from '#lib/paraglide/messages.js'

	/** @type {{channel: import('#lib/types.js').Channel, class?: string}} */
	let {channel, class: className = ''} = $props()

	const isBroadcasting = $derived(isBroadcastingDeck(appState.decks, channel.id))
	const liveQuery = useLiveQuery((q) =>
		q
			.from({b: broadcastsCollection})
			.where(({b}) => eq(b.channel_id, channel.id))
			.findOne()
	)
	// Live, but sent from another tab or device.
	const isLiveElsewhere = $derived(Boolean(liveQuery.data) && !isBroadcasting)
	const isListening = $derived(isListeningToChannel(appState.decks, channel.id))
	const loadedDeckId = $derived(
		findLoadedDeck(appState.decks, channel.slug)?.id ?? appState.active_deck_id
	)
	const livePresenceCount = $derived(channelPresence[channel.slug]?.broadcast ?? 0)

	$effect(() => {
		watchPresence(channel.slug)
		return () => unwatchPresence(channel.slug)
	})

	async function onBroadcastAction() {
		if (isBroadcasting) {
			await stopBroadcast(channel.id)
		} else {
			await startChannelBroadcast(channel, {deckId: loadedDeckId})
		}
	}

	function onListenAction() {
		if (isListening) leaveBroadcast(appState.active_deck_id)
		else joinBroadcast(appState.active_deck_id, channel.id)
	}
</script>

{#if isLiveElsewhere}
	<span class="live-elsewhere">
		<Icon icon="signal" />
		{m.broadcast_live_elsewhere()}
		{#if livePresenceCount > 0}<PresenceCount count={livePresenceCount} corner />{/if}
	</span>
	<button
		type="button"
		class={['btn', className]}
		aria-pressed={isListening}
		onclick={onListenAction}
		aria-label={isListening ? m.broadcasts_leave() : m.broadcasts_join()}
		{@attach tooltip({content: isListening ? m.broadcasts_leave() : m.broadcasts_join()})}
	>
		<Icon icon="speakers" />
		<span class="btn-label">{isListening ? m.broadcasts_leave() : m.broadcasts_join()}</span>
	</button>
	<button
		type="button"
		class={['btn', className]}
		onclick={() => stopBroadcast(channel.id)}
		aria-label={m.broadcast_stop_button()}
		{@attach tooltip({content: m.broadcast_stop_button()})}
	>
		<Icon icon="close" />
		<span class="btn-label">{m.broadcast_stop_button()}</span>
	</button>
{:else}
	<button
		type="button"
		class={['btn', 'broadcast-toggle', className, {broadcasting: isBroadcasting}]}
		onclick={onBroadcastAction}
		{@attach tooltip({
			content: isBroadcasting ? m.broadcast_stop_button() : m.broadcast_start_button()
		})}
	>
		<Icon icon="signal" />
		<span class="btn-label">{isBroadcasting ? m.status_live_short() : m.nav_broadcast()}</span>
		{#if livePresenceCount > 0}<PresenceCount count={livePresenceCount} corner />{/if}
	</button>
{/if}

<style>
	.broadcast-toggle,
	.live-elsewhere {
		position: relative;
	}

	.live-elsewhere {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		color: var(--accent-9);
		white-space: nowrap;
	}

	/* svg follows currentColor (see header's `nav .btn svg { color: currentColor }`) */
	.broadcast-toggle.broadcasting {
		color: var(--accent-9);
	}
</style>
