import {describe, expect, it} from 'vitest'
import {applyStart, newDeckCues, nextStartReason} from './cue'
import type {PlayStartReason} from '#lib/types.js'

const loaded = {playlist_track: 'a'}
const empty = {playlist_track: undefined}

describe('new deck', () => {
	it('plays when no deck has anything loaded', () => {
		expect(newDeckCues([])).toBe(false)
		expect(newDeckCues([empty])).toBe(false)
	})

	it('is cued when another deck has a track, playing or not', () => {
		expect(newDeckCues([loaded])).toBe(true)
		expect(newDeckCues([empty, loaded])).toBe(true)
	})
})

describe('cued deck', () => {
	const cued = () => {
		const d: {cued?: boolean} = {}
		applyStart(d, 'play_channel', true)
		return d
	}

	it('loads without starting', () => {
		expect(applyStart({}, 'play_channel', true)).toBe(false)
	})

	it.each(['auto_next', 'track_error', 'broadcast_sync'] as PlayStartReason[])(
		'stays silent on %s',
		(reason) => {
			const d = cued()
			expect(applyStart(d, reason)).toBe(false)
			expect(d.cued).toBe(true)
		}
	)

	it.each([
		'user_click_track',
		'user_next',
		'user_prev',
		'play_channel',
		'play_search'
	] as PlayStartReason[])('plays and clears the cue on %s', (reason) => {
		const d = cued()
		expect(applyStart(d, reason)).toBe(true)
		expect(d.cued).toBe(false)
	})
})

describe('uncued deck', () => {
	it('plays automatic and explicit starts', () => {
		expect(applyStart({}, 'auto_next')).toBe(true)
		expect(applyStart({}, 'user_click_track')).toBe(true)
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
