/** When a deck plays on its own and when it waits: "New deck" cues, the person's acts play. */
import type {Deck, PlayEndReason, PlayStartReason} from '#lib/types.js'

/** Starts the person asked for. They always play, and clear the deck's cue. */
const EXPLICIT_STARTS: ReadonlySet<PlayStartReason> = new Set([
	'user_click_track',
	'user_next',
	'user_prev',
	'play_channel',
	'play_search'
])

export function isExplicitStart(reason: PlayStartReason): boolean {
	return EXPLICIT_STARTS.has(reason)
}

/** "New deck" comes cued unless no deck has anything loaded yet. */
export function newDeckCues(decks: Iterable<Pick<Deck, 'playlist_track'>>) {
	for (const d of decks) if (d.playlist_track) return true
	return false
}

/** Apply a start to the deck's cue; returns whether to start playback. `cue` loads
 *  silently. An explicit start clears the cue and plays. An automatic one (next after
 *  an end, error skip, broadcast sync) plays only on an uncued deck. */
export function applyStart(deck: Pick<Deck, 'cued'>, reason: PlayStartReason, cue = false) {
	if (cue) deck.cued = true
	else if (isExplicitStart(reason)) deck.cued = false
	return !deck.cued
}

/** Why the next track starts, given why this one ended. Pressing Next stays explicit,
 *  also when it wraps to the start of the queue. */
export function nextStartReason(endReason: PlayEndReason): PlayStartReason {
	if (endReason === 'youtube_error') return 'track_error'
	if (endReason === 'user_next') return 'user_next'
	return 'auto_next'
}
