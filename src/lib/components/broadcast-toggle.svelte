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
	import PopoverMenu from '#lib/components/popover-menu.svelte'
	import PresenceCount from '#lib/components/presence-count.svelte'
	import {tooltip} from '#lib/components/tooltip-attachment.svelte.js'
	import * as m from '#lib/paraglide/messages.js'

	/**
	 * Live elsewhere is one status item with a menu for Listen along and Stop.
	 * `inline` also renders the two as buttons beside it, and shows those instead of
	 * the menu. The host hides `.live-elsewhere-inline` and shows
	 * `.live-elsewhere-compact` in a container query where the row doesn't fit.
	 * @type {{channel: import('#lib/types.js').Channel, class?: string, inline?: boolean}}
	 */
	let {channel, class: className = '', inline = false} = $props()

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

{#if isLiveElsewhere}
	{#if inline}
		<span class="live-elsewhere-inline">
			<span class={['btn', 'ghost', 'live-elsewhere', className]}>
				<Icon icon="signal" />
				<span class="btn-label">{m.broadcast_live_elsewhere()}</span>
				{#if livePresenceCount > 0}<PresenceCount count={livePresenceCount} corner />{/if}
			</span>
			<button
				type="button"
				class={['btn', className]}
				aria-pressed={isListening}
				onclick={onListenAction}
			>
				<Icon icon="speakers" />
				<span class="btn-label">{listenLabel}</span>
			</button>
			<button type="button" class={['btn', className]} onclick={() => stopBroadcast(channel.id)}>
				<Icon icon="close" />
				<span class="btn-label">{m.broadcast_stop_button()}</span>
			</button>
		</span>
	{/if}
	<span class={['live-elsewhere-menu', {'live-elsewhere-compact': inline}]}>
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
	</span>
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

	.live-elsewhere-inline,
	.live-elsewhere-menu {
		display: contents;
	}

	.live-elsewhere-menu.live-elsewhere-compact {
		display: none;
	}

	/* The short label is for the bottom bar (see layout-header) */
	.label-short {
		display: none;
	}

	/* A status, not an action: no fill, but a button's size so the row stays even */
	span.live-elsewhere {
		cursor: default;
	}

	/* svg follows currentColor (see header's `nav .btn svg { color: currentColor }`) */
	.broadcast-toggle.broadcasting,
	:global(.btn.live-elsewhere) {
		color: var(--accent-9);
	}
</style>
