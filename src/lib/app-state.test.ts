import {describe, expect, test, vi} from 'vitest'
import type {AppState} from './types'

// app-state reads localStorage at import, so the stub must exist before the static import below.
vi.hoisted(() => {
	Object.defineProperty(globalThis, 'localStorage', {
		value: {getItem: () => null, setItem: () => undefined, removeItem: () => undefined},
		configurable: true
	})
})

import {
	appState,
	createDefaultDeck,
	defaultAppState,
	removeDeck,
	normalizeLoadedDeck,
	serializeAppStateForStorage,
	serializeQueuesForStorage
} from './app-state.svelte'

describe('app state persistence', () => {
	test('omits transient deck runtime fields from persisted state', () => {
		const deck = {
			...createDefaultDeck(1),
			playlist_slug: 'radio',
			playlist_track: 'track-1',
			playlist_tracks_filtered: ['track-1'],
			auto_radio: true,
			auto_radio_rotation_start: 123,
			view: {sources: [{channels: ['radio']}]},
			is_playing: true,
			broadcasting_channel_id: 'channel-1',
			auto_radio_drifted: true,
			listening_drifted: true,
			play_id: 'play-1',
			track_played_at: '2026-05-26T00:00:00.000Z',
			seeked_at: '2026-05-26T00:00:01.000Z',
			seek_position: 42,
			media_current_time: 55,
			media_duration: 120,
			ms_listened: 30_000
		}
		const state: AppState = {
			...defaultAppState,
			decks: {1: deck},
			next_deck_id: 3,
			active_deck_id: 1
		}

		const persisted = serializeAppStateForStorage(state)
		const persistedDeck = (persisted.decks as Record<number, Record<string, unknown>>)[1]

		expect(persistedDeck.playlist_slug).toBe('radio')
		expect(persistedDeck.playlist_track).toBe('track-1')
		expect(persistedDeck.auto_radio).toBe(true)
		expect(persistedDeck.auto_radio_rotation_start).toBe(123)
		expect(persistedDeck.view).toEqual({sources: [{channels: ['radio']}]})
		expect(persistedDeck).not.toHaveProperty('is_playing')
		expect(persistedDeck).not.toHaveProperty('playlist_tracks_filtered')
		expect(persistedDeck).not.toHaveProperty('broadcasting_channel_id')
		expect(persistedDeck).not.toHaveProperty('listening_to_channel_id')
		expect(persistedDeck).not.toHaveProperty('auto_radio_drifted')
		expect(persistedDeck).not.toHaveProperty('listening_drifted')
		expect(persistedDeck).not.toHaveProperty('play_id')
		expect(persistedDeck).not.toHaveProperty('track_played_at')
		expect(persistedDeck).not.toHaveProperty('seeked_at')
		expect(persistedDeck).not.toHaveProperty('seek_position')
		expect(persistedDeck).not.toHaveProperty('media_current_time')
		expect(persistedDeck).not.toHaveProperty('media_duration')
		expect(persistedDeck).not.toHaveProperty('ms_listened')
	})

	test('persists queue arrays separately', () => {
		expect(
			serializeQueuesForStorage({
				1: {
					...createDefaultDeck(1),
					playlist_tracks: ['a', 'b'],
					playlist_tracks_shuffled: ['b', 'a']
				}
			})
		).toEqual({
			1: {
				playlist_tracks: ['a', 'b'],
				playlist_tracks_shuffled: ['b', 'a']
			}
		})
	})

	test('normalizing a loaded deck clears transient playback and sync fields', () => {
		const deck = normalizeLoadedDeck(2, {
			playlist_tracks_filtered: ['track-1'],
			playlist_slug: 'radio',
			playlist_track: 'track-1',
			is_playing: true,
			broadcasting_channel_id: 'channel-1',
			listening_to_channel_id: 'channel-2',
			auto_radio_drifted: true,
			listening_drifted: true,
			play_id: 'play-1',
			track_played_at: '2026-05-26T00:00:00.000Z',
			seeked_at: '2026-05-26T00:00:01.000Z',
			seek_position: 42,
			media_current_time: 55,
			media_duration: 120,
			ms_listened: 30_000
		})

		expect(deck.id).toBe(2)
		expect(deck.playlist_slug).toBe('radio')
		expect(deck.playlist_track).toBe('track-1')
		expect(deck.is_playing).toBe(false)
		expect(deck.playlist_tracks_filtered).toBeUndefined()
		expect(deck.broadcasting_channel_id).toBeUndefined()
		expect(deck.listening_to_channel_id).toBeUndefined()
		expect(deck.auto_radio_drifted).toBeUndefined()
		expect(deck.listening_drifted).toBeUndefined()
		expect(deck.play_id).toBeUndefined()
		expect(deck.track_played_at).toBeUndefined()
		expect(deck.seeked_at).toBeUndefined()
		expect(deck.seek_position).toBeUndefined()
		expect(deck.media_current_time).toBeUndefined()
		expect(deck.media_duration).toBeUndefined()
		expect(deck.ms_listened).toBeUndefined()
	})
})

describe('removeDeck', () => {
	const onAir = 'channel-1'
	function setDecks(...decks: Partial<ReturnType<typeof createDefaultDeck>>[]) {
		appState.decks = Object.fromEntries(
			decks.map((d, i) => [i + 1, {...createDefaultDeck(i + 1), ...d}])
		)
		appState.active_deck_id = 1
	}

	test('closing the deck that went live keeps the broadcast on the next local deck', () => {
		setDecks({broadcasting_channel_id: onAir}, {listening_to_channel_id: 'other'}, {}, {})
		removeDeck(1)
		expect(appState.decks[2].broadcasting_channel_id).toBeUndefined()
		expect(appState.decks[3].broadcasting_channel_id).toBe(onAir)
		removeDeck(3)
		expect(appState.decks[4].broadcasting_channel_id).toBe(onAir)
	})

	test('closing the last local deck leaves nothing on air', () => {
		setDecks({broadcasting_channel_id: onAir}, {listening_to_channel_id: 'other'})
		removeDeck(1)
		expect(appState.decks[2].broadcasting_channel_id).toBeUndefined()
	})

	test('closing another deck leaves the broadcast where it is', () => {
		setDecks({}, {broadcasting_channel_id: onAir}, {})
		removeDeck(1)
		expect(appState.decks[2].broadcasting_channel_id).toBe(onAir)
		expect(appState.decks[3].broadcasting_channel_id).toBeUndefined()
	})
})
