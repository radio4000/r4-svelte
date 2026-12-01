/**
 * Resume position — saves each deck's playhead when the page hides, so a
 * reload shows the spot and picks the track up there on first play. Own
 * localStorage key, written synchronously: the appState effect flushes too
 * late on pagehide. Decks that follow a clock (auto-radio, broadcast) save
 * nothing; they rejoin live time instead.
 */
import {appState} from '#lib/app-state.svelte.js'
import {followsClock} from '#lib/player/deck-mode.js'
import {LOCAL_STORAGE_KEYS} from '#lib/storage-keys.js'
import type {Deck} from '#lib/types.js'

const RESUME_KEY = LOCAL_STORAGE_KEYS.resumePositions
const END_MARGIN_SECONDS = 10

type ResumePosition = {track_id: string; seconds: number}

function readStored(): Record<number, ResumePosition> {
	if (typeof localStorage === 'undefined') return {}
	try {
		return JSON.parse(localStorage.getItem(RESUME_KEY) ?? '{}') ?? {}
	} catch {
		return {}
	}
}

/** Spots saved last session that no deck has played from yet. */
const pending: Record<number, ResumePosition> = $state(readStored())

/** Seconds the deck will resume at on play, while it holds the saved track and hasn't played. */
export function pendingResumeSeconds(deck: Deck | undefined): number | undefined {
	if (!deck || followsClock(deck)) return
	const position = pending[deck.id]
	if (position?.track_id === deck.playlist_track) return position.seconds
}

/** The deck's saved spot, returned once; also forgets it (a play or a manual seek). */
export function takeResumePosition(deckId: number): ResumePosition | undefined {
	const position = pending[deckId]
	delete pending[deckId]
	return position
}

if (typeof window !== 'undefined') {
	const saveResumePositions = () => {
		const positions: Record<number, ResumePosition> = {}
		for (const deck of Object.values(appState.decks)) {
			if (followsClock(deck) || !deck.playlist_track) continue
			const seconds = Math.floor(deck.media_current_time ?? 0)
			// Paused in the outro: resuming there would play a moment and skip to the next track.
			if ((deck.media_duration ?? Infinity) - seconds < END_MARGIN_SECONDS) continue
			const unplayed = pendingResumeSeconds(deck)
			if (!seconds && unplayed)
				positions[deck.id] = {track_id: deck.playlist_track, seconds: unplayed}
			else if (seconds) positions[deck.id] = {track_id: deck.playlist_track, seconds}
		}
		localStorage.setItem(RESUME_KEY, JSON.stringify(positions))
	}
	window.addEventListener('pagehide', saveResumePositions)
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') saveResumePositions()
	})
}
