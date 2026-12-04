<script>
	import {goto} from '$app/navigation'
	import {resolve} from '$app/paths'
	import {appState, removeDeck} from '#lib/app-state.svelte.js'
	import {toggleVideo, toggleQueuePanel, clearUserInitiatedPlay, rejoinAutoRadio} from '#lib/api.js'
	import {leaveAutoRadio} from '#lib/player/auto-radio-actions.js'
	import {leaveBroadcast} from '#lib/broadcast-teardown.js'
	import {followsClock} from '#lib/player/deck-mode.js'
	import {
		deckHistoryChannels,
		historySearch,
		isGroupControlDeck,
		sortedListeningDeckIds
	} from '#lib/deck.js'
	import {trackAddSearchParams} from '#lib/track-add.js'
	import Icon from '#lib/components/icon.svelte'
	import * as m from '#lib/paraglide/messages.js'

	/** @type {{deckId: number, compact?: boolean, closeMenu?: () => void, deckEl?: HTMLElement | undefined, track?: import('#lib/types.js').Track, channel?: import('#lib/types.js').Channel, trackHref?: string, canEditTrack?: boolean, autoRadioAvailable?: boolean}} */
	let {
		deckId,
		compact = false,
		closeMenu,
		deckEl,
		track,
		channel,
		trackHref,
		canEditTrack = false,
		autoRadioAvailable = false
	} = $props()

	let deck = $derived(appState.decks[deckId])
	// Plays don't record their deck, so a deck's history is its channels' plays
	let historyHref = $derived(resolve('/history') + historySearch(deckHistoryChannels(deck)))
	let isListeningToBroadcast = $derived(Boolean(deck?.listening_to_channel_id))
	let listeningDeckIds = $derived(sortedListeningDeckIds(appState.decks))
	let isListeningGroupControlDeck = $derived(isGroupControlDeck(deck, deckId, listeningDeckIds))
	let hasListeningMultiDeck = $derived(listeningDeckIds.length > 1)
	let listeningVideoMixActive = $derived.by(() => {
		if (!hasListeningMultiDeck) return false
		return listeningDeckIds.some((id) => Boolean(appState.decks[id]?.video_mix))
	})

	// Groups show in this order at every deck size, each only when it has
	// items, with a rule between them.
	let showTrackGroup = $derived(
		Boolean(compact && track && (trackHref || !appState.embed_mode || canEditTrack))
	)
	let showAutoRadio = $derived(
		Boolean(deck?.auto_radio || (autoRadioAvailable && !isListeningToBroadcast))
	)
	let showVideoMix = $derived(isListeningToBroadcast && hasListeningMultiDeck)
	let showModeGroup = $derived(showAutoRadio || showVideoMix)
	let showViewGroup = $derived(!compact)
	let showLinksGroup = $derived(!appState.embed_mode)
	let showEndGroup = $derived(!isListeningToBroadcast || isListeningGroupControlDeck)

	let isFullscreen = $state(false)
	$effect(() => {
		const handler = () => (isFullscreen = !!document.fullscreenElement)
		document.addEventListener('fullscreenchange', handler)
		return () => document.removeEventListener('fullscreenchange', handler)
	})

	function getDeckElement() {
		return deckEl ?? document.querySelector(`[data-deck="${deckId}"]`)
	}

	function toggleFullscreen() {
		if (document.fullscreenElement) {
			document.exitFullscreen()
		} else {
			const el = getDeckElement()
			el?.requestFullscreen?.()
		}
	}

	function toggleListeningVideoMix() {
		const next = !listeningVideoMixActive
		for (const id of listeningDeckIds) {
			const listeningDeck = appState.decks[id]
			if (!listeningDeck?.listening_to_channel_id) continue
			listeningDeck.video_mix = next
			if (next) listeningDeck.hide_video_player = false
		}
	}

	function closeDeck() {
		clearUserInitiatedPlay(deckId)
		removeDeck(deckId)
	}

	function shareTrack() {
		if (!track || !channel) return
		appState.modal_share = {track, channel}
		closeMenu?.()
	}

	function addToRadio() {
		if (!track) return
		if (!appState.user) {
			const query = trackAddSearchParams(track).toString()
			const addPath = resolve('/add') + (query ? `?${query}` : '')
			const authPath = resolve('/auth') + `?redirect=${encodeURIComponent(addPath)}`
			goto(authPath)
			closeMenu?.()
			return
		}
		appState.modal_track_add = {track}
		closeMenu?.()
	}

	function editTrack() {
		if (!track) return
		appState.modal_track_edit = {track}
		closeMenu?.()
	}
</script>

<menu class="nav-vertical">
	<!-- 1. The playing track (compact decks; full decks have the track card's menu) -->
	{#if showTrackGroup}
		{#if !appState.embed_mode}
			<button type="button" title={m.track_add_to_radio()} onclick={addToRadio}>
				<Icon icon="add" />
				{m.common_add()}
			</button>
		{/if}
		{#if trackHref}
			<button type="button" onclick={shareTrack}>
				<Icon icon="share" />
				{m.share_native()}
			</button>
			<a href={trackHref} title={m.track_go_to()} onclick={() => closeMenu?.()}>
				<Icon icon="circle-info" />
				{m.common_open()}
			</a>
		{/if}
		{#if canEditTrack}
			<button type="button" onclick={editTrack}>
				<Icon icon="edit" />
				{m.common_edit()}
			</button>
		{/if}
	{/if}

	<!-- 2. How the deck plays -->
	{#if showModeGroup}
		{#if showTrackGroup}<hr />{/if}
		{#if deck?.auto_radio}
			<button
				class="active"
				title={m.auto_radio_leave()}
				onclick={() => {
					leaveAutoRadio(deckId)
					closeMenu?.()
				}}
			>
				<Icon icon="infinite" />
				{m.common_auto()}
			</button>
		{:else if showAutoRadio}
			<button
				title={m.auto_radio_join()}
				onclick={() => {
					rejoinAutoRadio(deckId)
					closeMenu?.()
				}}
			>
				<Icon icon="infinite" />
				{m.common_auto()}
			</button>
		{/if}
		{#if showVideoMix}
			<button
				onclick={toggleListeningVideoMix}
				class:active={listeningVideoMixActive}
				data-no-close
			>
				<Icon icon="gradient" />
				{m.deck_menu_video_mix()}
			</button>
		{/if}
	{/if}

	<!-- 3. What the deck shows (full decks only) -->
	{#if showViewGroup}
		{#if showTrackGroup || showModeGroup}<hr />{/if}
		<button
			onclick={() => toggleVideo(deckId)}
			class:active={!deck?.hide_video_player}
			data-no-close
		>
			<Icon icon="tv" />
			{deck?.hide_video_player ? m.player_hidden() : m.player_visible()}
		</button>
		{#if !followsClock(deck)}
			<button
				onclick={() => toggleQueuePanel(deckId)}
				class:active={!deck?.hide_queue_panel}
				data-no-close
			>
				<Icon icon="unordered-list" />
				{deck?.hide_queue_panel ? m.queue_hidden() : m.queue_visible()}
			</button>
		{/if}
		<button
			class:active={isFullscreen}
			title={isFullscreen ? m.player_exit_full_screen() : undefined}
			onclick={toggleFullscreen}
			data-no-close
		>
			<Icon icon="fullscreen-alt" />
			{m.common_full_screen()}
		</button>
	{/if}

	<!-- 4. Pages about this deck -->
	{#if showLinksGroup}
		{#if showTrackGroup || showModeGroup || showViewGroup}<hr />{/if}
		<a href={historyHref} onclick={() => closeMenu?.()}>
			<Icon icon="history" />
			{m.nav_history()}
		</a>
		<a href={resolve('/settings/player')} onclick={() => closeMenu?.()}>
			<Icon icon="settings" />
			{m.settings_player()}
		</a>
	{/if}

	<!-- 5. End the deck, always last -->
	{#if showEndGroup}
		{#if showTrackGroup || showModeGroup || showViewGroup || showLinksGroup}<hr />{/if}
		{#if !isListeningToBroadcast}
			<button class="close-deck" onclick={closeDeck}>
				<Icon icon="close" />
				{m.player_tooltip_close_deck()}
			</button>
		{:else}
			<!-- Leaving closes every deck tuned to the broadcast -->
			<button class="close-deck" onclick={() => leaveBroadcast(deckId)}>
				<Icon icon="close" />
				{m.broadcasts_leave()}
			</button>
		{/if}
	{/if}
</menu>
