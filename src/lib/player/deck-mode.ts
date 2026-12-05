import type {Deck} from '#lib/types.js'

export const followsClock = (deck: Deck | undefined) =>
	Boolean(deck?.listening_to_channel_id || deck?.auto_radio)

/** A listener played, paused, skipped or seeked: the deck stops following the broadcast
 *  until Sync (`resyncBroadcastDeck`). No-op for other decks. */
export function detachFromBroadcast(deck: Deck | undefined) {
	if (deck?.listening_to_channel_id) deck.listening_detached = true
}

/** Listening and out of step with the broadcast: drifted on its own or detached by the listener. */
export const listeningBehind = (deck: Deck | undefined) =>
	Boolean(deck?.listening_to_channel_id && (deck.listening_drifted || deck.listening_detached))
