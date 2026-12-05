import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {scheduleAt, weeklyShuffle, type AutoTrack} from './auto-radio'
import type {Deck, Track} from '#lib/types.js'

const decks: Record<number, Partial<Deck>> = {}
const tracks = new Map<string, Track>()
/** The deck's media element: src follows the selected track, ready once `duration` is set. */
const media = {
	src: '',
	duration: Number.NaN,
	currentTime: 0,
	getAttribute: () => media.src
}
const playTrack = vi.fn(async (deckId: number, id: string) => {
	decks[deckId].playlist_track = id
	media.src = tracks.get(id)?.url ?? ''
	media.duration = Number.NaN
	media.currentTime = 0
})
/** Each seek with the track the deck had selected when it landed. */
const seeks: {track?: string; seconds: number}[] = []
const seekTo = vi.fn((deckId: number, seconds: number) => {
	seeks.push({track: decks[deckId].playlist_track, seconds})
})

vi.mock('#lib/app-state.svelte.js', () => ({appState: {decks}}))
vi.mock('#lib/decks.js', () => ({
	getDeck: (id: number) => decks[id],
	clearAutoRadio: (deck: Partial<Deck>) => {
		deck.auto_radio = false
	}
}))
vi.mock('#lib/collections/tracks.js', () => ({
	tracksCollection: {get: (id: string) => tracks.get(id)}
}))
vi.mock('#lib/player/playback.js', () => ({
	playTrack,
	seekTo,
	getMediaPlayer: () => media,
	loadDeckView: vi.fn(),
	playChannel: vi.fn(),
	setPlaylist: vi.fn(),
	togglePlayPause: vi.fn()
}))
const resyncBroadcastDeck = vi.fn(async (_deckId: number) => true)
const releaseListeningDeck = vi.fn((deckId: number) => {
	decks[deckId].listening_to_channel_id = undefined
	decks[deckId].listening_detached = undefined
})
vi.mock('#lib/broadcast.js', () => ({leaveBroadcast: vi.fn(), resyncBroadcastDeck}))
vi.mock('#lib/broadcast-teardown.js', () => ({releaseListeningDeck}))
vi.mock('#lib/analytics.js', () => ({capture: vi.fn()}))
vi.mock('#lib/player/channel-tracks.js', () => ({loadChannelTracks: vi.fn()}))
vi.mock('#lib/player/open-deck.js', () => ({openDeck: vi.fn()}))
vi.mock('#lib/views.svelte.js', () => ({processViewTracks: vi.fn()}))
vi.mock('#lib/deck.js', () => ({
	findAutoDecksForChannel: vi.fn(),
	findChannelDeck: vi.fn(),
	pickAutoResyncDeck: vi.fn()
}))

const {advanceAutoRadio, leaveAutoRadio, trackEnded} = await import('./auto-radio-actions')

const ROTATION_START = 1_700_000_000
// A Saturday, 23:30 UTC: the weekly shuffle rotates in half an hour.
const NOW = new Date('2024-01-13T23:30:00Z').getTime()

const autoTracks = () => [...tracks.values()] as AutoTrack[]
const clock = (nowMs = Date.now()) => {
	const s = scheduleAt(autoTracks(), ROTATION_START, nowMs)
	if (!s) throw new Error('empty schedule')
	return s
}
const ready = () => {
	media.duration = 300
}

beforeEach(() => {
	vi.useFakeTimers({now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout', 'performance']})
	playTrack.mockClear()
	seekTo.mockClear()
	resyncBroadcastDeck.mockClear()
	releaseListeningDeck.mockClear()
	seeks.length = 0
	tracks.clear()
	for (let i = 0; i < 6; i++) {
		tracks.set(`t${i}`, {
			id: `t${i}`,
			url: `https://example.com/${i}`,
			duration: 180 + i * 7,
			created_at: ''
		} as Track)
	}
	decks[1] = {
		id: 1,
		auto_radio: true,
		auto_radio_rotation_start: ROTATION_START,
		playlist_tracks: clock().tracks.map((t) => t.id)
	}
})
afterEach(() => vi.useRealTimers())

/** A track two slots behind the clock. */
function laggingTrack() {
	const {tracks: order, snap} = clock()
	return order[(snap.trackIndex - 2 + order.length) % order.length].id
}

describe('advanceAutoRadio', () => {
	it('plays the scheduled track at the clock offset when the deck fell behind', async () => {
		decks[1].playlist_track = laggingTrack()
		const {snap} = clock()
		const done = advanceAutoRadio(1)
		await vi.advanceTimersByTimeAsync(1000)
		ready()
		await vi.advanceTimersByTimeAsync(1000)
		expect(await done).toBe(true)

		expect(playTrack).toHaveBeenCalledWith(1, snap.currentTrack.id, 'track_completed', 'auto_next')
		expect(seeks).toHaveLength(2)
		for (const s of seeks) {
			expect(s.track).toBe(snap.currentTrack.id)
			// Seeks land at the clock's offset when they happen (1-2s after the end).
			expect(s.seconds).toBeGreaterThan(snap.offsetSeconds + 0.9)
			expect(s.seconds).toBeLessThan(snap.offsetSeconds + 2.5)
		}
	})

	it('plays the next slot instead of seeking the old track when the clock moves on during the load', async () => {
		// The clock's track has 1s left when the deck catches up.
		const first = clock()
		vi.setSystemTime(NOW + (first.snap.secondsUntilNextTrack - 1) * 1000)
		const {snap} = clock()
		decks[1].playlist_track = laggingTrack()

		const done = advanceAutoRadio(1)
		await vi.advanceTimersByTimeAsync(3000) // still loading as the slot ends
		ready()
		await vi.advanceTimersByTimeAsync(2000)
		await done

		expect(playTrack).toHaveBeenCalledWith(1, snap.currentTrack.id, 'track_completed', 'auto_next')
		expect(playTrack).toHaveBeenLastCalledWith(1, snap.nextTrack.id, null, 'auto_next')
		expect(seeks.length).toBeGreaterThan(0)
		// No seek ever lands on the old track (that would replay its start).
		for (const s of seeks) {
			expect(s.track).toBe(snap.nextTrack.id)
			expect(s.seconds).toBeLessThan(5)
		}
	})

	it('stops seeking once the listener leaves auto-radio', async () => {
		decks[1].playlist_track = laggingTrack()
		const done = advanceAutoRadio(1)
		ready()
		await vi.advanceTimersByTimeAsync(200) // first seek lands
		expect(seeks).toHaveLength(1)
		leaveAutoRadio(1)
		await vi.advanceTimersByTimeAsync(1000)
		await done
		expect(seeks).toHaveLength(1)
	})

	it('stops seeking once the listener picks another track', async () => {
		decks[1].playlist_track = laggingTrack()
		const done = advanceAutoRadio(1)
		ready()
		await vi.advanceTimersByTimeAsync(200)
		decks[1].playlist_track = 'picked-by-hand'
		await vi.advanceTimersByTimeAsync(1000)
		await done
		expect(seeks).toHaveLength(1)
	})

	it('goes on to the schedule’s next track when a track ends before its slot does', async () => {
		const {snap} = clock()
		decks[1].playlist_track = snap.currentTrack.id
		expect(await advanceAutoRadio(1)).toBe(true)
		expect(playTrack).toHaveBeenCalledWith(1, snap.nextTrack.id, 'track_completed', 'auto_next')
		expect(seekTo).not.toHaveBeenCalled()
	})

	it('follows the new week’s order after the Sunday rollover, not the queue’s', async () => {
		// The queue holds Saturday's order; it's now Sunday.
		vi.setSystemTime(NOW + 60 * 60 * 1000)
		const sunday = clock()
		const saturday = weeklyShuffle(autoTracks(), ROTATION_START, NOW)
		expect(sunday.tracks.map((t) => t.id)).not.toEqual(saturday.tracks.map((t) => t.id))
		decks[1].playlist_track = sunday.snap.currentTrack.id
		await advanceAutoRadio(1)
		expect(playTrack).toHaveBeenCalledWith(
			1,
			sunday.snap.nextTrack.id,
			'track_completed',
			'auto_next'
		)
	})

	it('leaves the queue alone when some tracks are not loaded', async () => {
		decks[1].playlist_track = laggingTrack()
		tracks.delete(clock().tracks[3].id)
		expect(await advanceAutoRadio(1)).toBe(false)
	})

	it('does nothing for a deck that is not on auto-radio', async () => {
		decks[1].auto_radio = false
		expect(await advanceAutoRadio(1)).toBe(false)
	})
})

describe('trackEnded', () => {
	it('follows the clock on an auto-radio deck', async () => {
		decks[1].playlist_track = laggingTrack()
		const next = vi.fn()
		const done = trackEnded(1, next)
		ready()
		await vi.advanceTimersByTimeAsync(1000)
		await done
		expect(next).not.toHaveBeenCalled()
		expect(playTrack).toHaveBeenCalledWith(
			1,
			clock().snap.currentTrack.id,
			'track_completed',
			'auto_next'
		)
	})

	it('moves the queue on for a normal deck, or when auto-radio has no clock', async () => {
		const next = vi.fn()
		decks[1].auto_radio = false
		await trackEnded(1, next)
		decks[1].auto_radio = true
		decks[1].playlist_tracks = [...(decks[1].playlist_tracks ?? []), 'not-loaded']
		await trackEnded(1, next)
		expect(next).toHaveBeenCalledTimes(2)
	})

	it('does nothing for a broadcast listener', async () => {
		const next = vi.fn()
		decks[1].listening_to_channel_id = 'chan'
		await trackEnded(1, next)
		expect(next).not.toHaveBeenCalled()
		expect(playTrack).not.toHaveBeenCalled()
		expect(resyncBroadcastDeck).not.toHaveBeenCalled()
	})

	it('rejoins the broadcast when a detached listener track ends', async () => {
		const next = vi.fn()
		decks[1] = {id: 1, listening_to_channel_id: 'chan', listening_detached: true}
		await trackEnded(1, next)
		expect(resyncBroadcastDeck).toHaveBeenCalledWith(1)
		expect(releaseListeningDeck).not.toHaveBeenCalled()
		expect(next).not.toHaveBeenCalled()
	})

	it('moves on as a normal deck when the broadcast is over', async () => {
		const next = vi.fn()
		decks[1] = {id: 1, listening_to_channel_id: 'chan', listening_detached: true}
		resyncBroadcastDeck.mockResolvedValueOnce(false)
		await trackEnded(1, next)
		expect(releaseListeningDeck).toHaveBeenCalledWith(1)
		expect(decks[1].listening_to_channel_id).toBeUndefined()
		expect(next).toHaveBeenCalledWith(1)
	})
})
