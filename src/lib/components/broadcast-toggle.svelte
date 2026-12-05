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
	import {canStartBroadcast} from '#lib/broadcast-utils.js'
	import {useLiveQuery} from '#lib/useLiveQuery.svelte.js'
	import {channelPresence, watchPresence, unwatchPresence} from '#lib/presence.svelte.js'
	import Icon from '#lib/components/icon.svelte'
	import PopoverMenu from '#lib/components/popover-menu.svelte'
	import PresenceCount from '#lib/components/presence-count.svelte'
	import {tooltip} from '#lib/components/tooltip-attachment.svelte.js'
	import * as m from '#lib/paraglide/messages.js'

	/**
	 * Your channel's broadcast button. In the nav it carries the status too: Broadcast,
	 * LIVE (stops it), or Live elsewhere, a menu with Listen and Stop.
	 * `card` is for a host that shows the status itself (the homepage card): one button
	 * that says what it does, Broadcast or Stop (in full in its label and tooltip). Listening to your own
	 * broadcast stays on its Live now card and in the nav's menu.
	 * @type {{channel: import('#lib/types.js').Channel, class?: string, card?: boolean}}
	 */
	let {channel, class: className = '', card = false} = $props()

	const isBroadcasting = $derived(isBroadcastingDeck(appState.decks, channel.id))
	const liveQuery = useLiveQuery((q) =>
		q
			.from({b: broadcastsCollection})
			.where(({b}) => eq(b.channel_id, channel.id))
			.findOne()
	)
	// Live, but sent from another tab or device.
	const isLiveElsewhere = $derived(Boolean(liveQuery.data) && !isBroadcasting)
	// Nothing to broadcast with 0 tracks; stopping a live one stays available
	const canStart = $derived(canStartBroadcast(channel))
	const isListening = $derived(isListeningToChannel(appState.decks, channel.id))
	const listenLabel = $derived(isListening ? m.broadcasts_leave() : m.broadcasts_join())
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

{#if !canStart && !isBroadcasting && !isLiveElsewhere}
	<!-- no tracks, nothing to broadcast -->
{:else if card}
	<button
		type="button"
		class={['btn', className, {broadcasting: isBroadcasting || isLiveElsewhere}]}
		aria-label={isBroadcasting || isLiveElsewhere
			? m.broadcast_stop_button()
			: m.broadcast_start_button()}
		onclick={() => (isLiveElsewhere ? stopBroadcast(channel.id) : onBroadcastAction())}
		{@attach tooltip({
			content:
				isBroadcasting || isLiveElsewhere ? m.broadcast_stop_button() : m.broadcast_start_button()
		})}
	>
		<Icon icon={isBroadcasting || isLiveElsewhere ? 'close' : 'signal'} />
		{isBroadcasting || isLiveElsewhere ? m.broadcast_stop_short() : m.nav_broadcast()}
	</button>
{:else if isLiveElsewhere}
	<PopoverMenu
		btnClass={['btn', 'live-elsewhere', className].join(' ')}
		label={m.broadcast_live_elsewhere()}
		triggerAttachment={tooltip({content: m.broadcast_live_elsewhere()})}
		align="end"
	>
		{#snippet trigger()}
			<Icon icon="signal" />
			<span class="btn-label"
				><span class="label-long">{m.broadcast_live_elsewhere()}</span><span class="label-short"
					>{m.broadcast_live_elsewhere_short()}</span
				></span
			>
			{#if livePresenceCount > 0}<PresenceCount count={livePresenceCount} corner />{/if}
		{/snippet}
		<menu class="nav-vertical">
			<button type="button" role="menuitem" onclick={onListenAction}>
				<Icon icon="speakers" />
				{listenLabel}
			</button>
			<button type="button" role="menuitem" onclick={() => stopBroadcast(channel.id)}>
				<Icon icon="close" />
				{m.broadcast_stop_button()}
			</button>
		</menu>
	</PopoverMenu>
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
	:global(.btn.live-elsewhere) {
		position: relative;
	}

	/* The short label is for the bottom bar (see layout-header) */
	.label-short {
		display: none;
	}

	/* svg follows currentColor (see header's `nav .btn svg { color: currentColor }`) */
	.broadcasting,
	:global(.btn.live-elsewhere) {
		color: var(--accent-9);
	}
</style>
