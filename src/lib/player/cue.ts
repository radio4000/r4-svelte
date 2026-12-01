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

/** "New deck" comes cued while any deck plays or is about to. An ask to play sets
 *  `is_playing` at once (see applyStart), so a deck still loading counts. */
export function newDeckCues(decks: Iterable<Pick<Deck, 'is_playing'>>, alongside: boolean) {
	if (alongside) return false
	for (const d of decks) if (d.is_playing) return true
	return false
}

/** Apply a start to the deck's cue and playing state; returns whether to start playback.
 *  `cue` loads silently. An explicit start clears the cue and counts as playing from now,
 *  until the media says otherwise. An automatic one (next after an end, error skip,
 *  broadcast sync) plays only on an uncued deck. */
export function applyStart(
	deck: Pick<Deck, 'cued' | 'is_playing'>,
	reason: PlayStartReason,
	cue = false
): boolean {
	if (cue) {
		deck.cued = true
		return false
	}
	if (isExplicitStart(reason)) {
		deck.cued = false
		deck.is_playing = true
		return true
	}
	return !deck.cued
}

/** How long a deck may stay marked playing without sound. */
export const SILENT_PLAYING_MS = 8000

/** Marked playing but silent this long means not playing. One rule for every start that
 *  makes no sound, wherever it fails: player script blocked, channel load rejected, no
 *  media element, queue ran out. Arm while the deck is marked playing and silent; the
 *  returned function disarms it once sound arrives. Sound arriving later marks it again. */
export function clearIfStaysSilent(
	deck: Pick<Deck, 'is_playing'>,
	isSounding: () => boolean,
	ms = SILENT_PLAYING_MS
): () => void {
	const timer = setTimeout(() => {
		if (deck.is_playing && !isSounding()) deck.is_playing = false
	}, ms)
	return () => clearTimeout(timer)
}

/** Why the next track starts, given why this one ended. Pressing Next stays explicit,
 *  also when it wraps to the start of the queue. */
export function nextStartReason(endReason: PlayEndReason): PlayStartReason {
	if (endReason === 'youtube_error') return 'track_error'
	if (endReason === 'user_next') return 'user_next'
	return 'auto_next'
}
