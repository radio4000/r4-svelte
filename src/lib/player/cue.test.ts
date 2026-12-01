import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
	applyStart,
	clearIfStaysSilent,
	newDeckCues,
	nextStartReason,
	SILENT_PLAYING_MS
} from './cue'
import type {PlayStartReason} from '#lib/types.js'

const deck = (is_playing = false, cued?: boolean) => ({is_playing, cued})

describe('new deck', () => {
	it('starts when nothing plays', () => {
		expect(newDeckCues([deck(), deck()], false)).toBe(false)
		expect(newDeckCues([], false)).toBe(false)
	})

	it('cues while another deck plays', () => {
		expect(newDeckCues([deck(), deck(true)], false)).toBe(true)
	})

	it('starts when the only playing deck was paused', () => {
		const d = deck()
		applyStart(d, 'play_channel')
		d.is_playing = false // paused
		expect(newDeckCues([d], false)).toBe(false)
	})

	it('cues the second of two opened at once: the first counts as playing from the ask', () => {
		const first = deck()
		applyStart(first, 'play_channel', newDeckCues([], false))
		expect(newDeckCues([first], false)).toBe(true)
	})

	it('cues a new deck while Play on another is still loading', () => {
		const other = deck()
		applyStart(other, 'user_click_track')
		expect(newDeckCues([other], false)).toBe(true)
	})

	it('starts alongside when the setting is on', () => {
		expect(newDeckCues([deck(true)], true)).toBe(false)
	})
})

describe('cued deck', () => {
	const cuedDeck = () => {
		const d = deck()
		applyStart(d, 'play_channel', true)
		return d
	}

	it('loads without starting', () => {
		const d = cuedDeck()
		expect(d).toEqual({is_playing: false, cued: true})
	})

	it.each(['auto_next', 'track_error', 'broadcast_sync'] as PlayStartReason[])(
		'stays silent on %s',
		(reason) => {
			const d = cuedDeck()
			expect(applyStart(d, reason)).toBe(false)
			expect(d).toEqual({is_playing: false, cued: true})
		}
	)

	it.each([
		'user_click_track',
		'user_next',
		'user_prev',
		'play_channel',
		'play_search'
	] as PlayStartReason[])('plays and clears the cue on %s', (reason) => {
		const d = cuedDeck()
		expect(applyStart(d, reason)).toBe(true)
		expect(d).toEqual({is_playing: true, cued: false})
	})
})

describe('uncued deck', () => {
	it('plays automatic starts as before', () => {
		expect(applyStart(deck(true), 'auto_next')).toBe(true)
	})

	it('plays an explicit start even while another deck plays', () => {
		const emptied = deck()
		expect(applyStart(emptied, 'user_click_track')).toBe(true)
	})
})

describe('next', () => {
	it('stays explicit when pressed, including the wrap to the queue start', () => {
		expect(nextStartReason('user_next')).toBe('user_next')
	})

	it('is automatic after a track ends, and an error skip after an error', () => {
		expect(nextStartReason('track_completed')).toBe('auto_next')
		expect(nextStartReason('youtube_error')).toBe('track_error')
	})
})

describe('a start that makes no sound', () => {
	beforeEach(() => vi.useFakeTimers())
	afterEach(() => vi.useRealTimers())

	it('clears the mark, so the next New deck starts', () => {
		const d = deck()
		applyStart(d, 'play_channel')
		clearIfStaysSilent(d, () => false)
		expect(newDeckCues([d], false)).toBe(true)
		vi.advanceTimersByTime(SILENT_PLAYING_MS)
		expect(d.is_playing).toBe(false)
		expect(newDeckCues([d], false)).toBe(false)
	})

	it('keeps the mark when sound arrives in time', () => {
		const d = deck()
		applyStart(d, 'user_click_track')
		const disarm = clearIfStaysSilent(d, () => false)
		vi.advanceTimersByTime(SILENT_PLAYING_MS / 2)
		disarm()
		vi.advanceTimersByTime(SILENT_PLAYING_MS)
		expect(d.is_playing).toBe(true)
	})

	it('keeps the mark when the media plays though no event said so', () => {
		const d = deck()
		applyStart(d, 'user_click_track')
		clearIfStaysSilent(d, () => true)
		vi.advanceTimersByTime(SILENT_PLAYING_MS)
		expect(d.is_playing).toBe(true)
	})
})
