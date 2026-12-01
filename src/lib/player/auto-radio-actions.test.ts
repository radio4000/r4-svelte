import {beforeEach, describe, expect, it, vi} from 'vitest'
import {playbackState, weeklyShuffle, type AutoTrack} from './auto-radio'
import type {Deck, Track} from '#lib/types.js'

const decks: Record<number, Partial<Deck>> = {}
const tracks = new Map<string, Track>()
const playTrack = vi.fn(async (deckId: number, id: string) => {
	decks[deckId].playlist_track = id
})

vi.mock('#lib/app-state.svelte.js', () => ({appState: {decks}}))
vi.mock('#lib/decks.js', () => ({getDeck: (id: number) => decks[id], clearAutoRadio: vi.fn()}))
vi.mock('#lib/collections/tracks.js', () => ({
	tracksCollection: {get: (id: string) => tracks.get(id)}
}))
vi.mock('#lib/player/playback.js', () => ({
	playTrack,
	getMediaPlayer: () => ({duration: 200, currentTime: 0}),
	loadDeckView: vi.fn(),
	playChannel: vi.fn(),
	seekTo: vi.fn(),
	setPlaylist: vi.fn(),
	togglePlayPause: vi.fn()
}))
vi.mock('#lib/broadcast.js', () => ({leaveBroadcast: vi.fn()}))
vi.mock('#lib/analytics.js', () => ({capture: vi.fn()}))
vi.mock('#lib/player/channel-tracks.js', () => ({loadChannelTracks: vi.fn()}))
vi.mock('#lib/player/open-deck.js', () => ({openDeck: vi.fn()}))
vi.mock('#lib/views.svelte.js', () => ({processViewTracks: vi.fn()}))
vi.mock('#lib/deck.js', () => ({
	findAutoDecksForChannel: vi.fn(),
	findChannelDeck: vi.fn(),
	pickAutoResyncDeck: vi.fn()
}))

const {advanceAutoRadio} = await import('./auto-radio-actions')

const ROTATION_START = 1_700_000_000
const NOW = new Date('2024-01-08T12:00:00Z').getTime()

function schedule(nowMs: number) {
	const list = [...tracks.values()] as AutoTrack[]
	const {tracks: shuffled, totalDuration} = weeklyShuffle(list, ROTATION_START, nowMs)
	const snap = playbackState(shuffled, totalDuration, ROTATION_START, nowMs)
	if (!snap) throw new Error('empty schedule')
	return {shuffled, snap}
}

describe('advanceAutoRadio', () => {
	beforeEach(() => {
		vi.useFakeTimers({now: NOW, toFake: ['Date']})
		playTrack.mockClear()
		tracks.clear()
		for (let i = 0; i < 6; i++) {
			tracks.set(`t${i}`, {
				id: `t${i}`,
				url: `https://example.com/${i}`,
				duration: 180 + i * 7,
				created_at: ''
			} as Track)
		}
		const {shuffled} = schedule(NOW)
		decks[1] = {
			id: 1,
			auto_radio: true,
			auto_radio_rotation_start: ROTATION_START,
			playlist_tracks: shuffled.map((t) => t.id)
		}
	})

	it('plays the scheduled track when the deck fell behind, not the next in the queue', async () => {
		// The deck lagged a whole track behind: its track just ended, the clock is a slot further.
		const {shuffled, snap} = schedule(NOW)
		const i = shuffled.findIndex((t) => t.id === snap.currentTrack.id)
		const lagging = shuffled[(i - 2 + shuffled.length) % shuffled.length]
		decks[1].playlist_track = lagging.id

		expect(await advanceAutoRadio(1)).toBe(true)
		expect(playTrack).toHaveBeenCalledWith(1, snap.currentTrack.id, 'track_completed', 'auto_next')
		expect(decks[1].playlist_track).toBe(snap.currentTrack.id)
	})

	it('leaves the queue to advance when the track ended before its slot did', async () => {
		const {snap} = schedule(NOW)
		decks[1].playlist_track = snap.currentTrack.id
		expect(await advanceAutoRadio(1)).toBe(false)
		expect(playTrack).not.toHaveBeenCalled()
	})

	it('leaves the queue alone when some tracks are not loaded', async () => {
		const {shuffled} = schedule(NOW)
		decks[1].playlist_track = shuffled[0].id
		tracks.delete(shuffled[3].id)
		expect(await advanceAutoRadio(1)).toBe(false)
	})

	it('does nothing for a deck that is not on auto-radio', async () => {
		decks[1].auto_radio = false
		expect(await advanceAutoRadio(1)).toBe(false)
	})
})
