import {describe, expect, test, vi} from 'vitest'

vi.hoisted(() => {
	Object.defineProperty(globalThis, 'localStorage', {
		value: {getItem: () => null, setItem: () => undefined, removeItem: () => undefined},
		configurable: true
	})
})

import {normalizeLoadedDeck} from './app-state.svelte'
import {playingLocalDeckId} from './deck'

describe('resuming a broadcast after a reload', () => {
	// Reloaded decks come back from storage with their session-only fields cleared.
	function reload(...decks: Parameters<typeof normalizeLoadedDeck>[1][]) {
		return Object.fromEntries(
			decks.map((d, i) => [i + 1, normalizeLoadedDeck(i + 1, {...d, playlist_track: `t${i + 1}`})])
		)
	}

	test('waits until a local deck plays', () => {
		const decks = reload({broadcasting_channel_id: 'c'}, {}, {})
		expect(playingLocalDeckId(decks)).toBeUndefined()
	})

	test('any local deck that plays resumes it, not only the one that went live', () => {
		const decks = reload({broadcasting_channel_id: 'c'}, {}, {})
		decks[3].is_playing = true
		expect(playingLocalDeckId(decks)).toBe(3)
		decks[2].is_playing = true
		expect(playingLocalDeckId(decks)).toBe(2)
	})

	test('a deck listening to another broadcast does not', () => {
		const decks = reload({}, {})
		decks[1].is_playing = true
		decks[1].listening_to_channel_id = 'other'
		expect(playingLocalDeckId(decks)).toBeUndefined()
		decks[2].is_playing = true
		expect(playingLocalDeckId(decks)).toBe(2)
	})
})
