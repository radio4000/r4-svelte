import {describe, expect, test} from 'vitest'
import {sessionPlays} from './on-air-session'
import type {CaptureEvent} from '#lib/types.js'

const at = (minute: number) => `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`
const play = (id: string, minute: number, extra = {}): CaptureEvent => ({
	id,
	event: 'player:track_play',
	created_at: at(minute),
	properties: {play_id: id, track_id: `t-${id}`, ...extra}
})
const end = (id: string, minute: number, end_reason = 'track_completed'): CaptureEvent => ({
	id: `end-${id}`,
	event: 'player:track_end',
	created_at: at(minute),
	properties: {play_id: id, end_reason}
})

const ids = (events: CaptureEvent[]) => events.map((e) => e.id)

describe('sessionPlays', () => {
	const session = at(10)

	test('every play since going live, newest first, repeats included', () => {
		const events = [play('a', 11), end('a', 14), play('b', 14), end('b', 18), play('a2', 18)]
		expect(ids(sessionPlays(events, session))).toEqual(['a2', 'b', 'a'])
	})

	test('the track you went live on counts while it was still playing', () => {
		const events = [play('x', 2), end('x', 8), play('y', 9), end('y', 12), play('z', 12)]
		expect(ids(sessionPlays(events, session))).toEqual(['z', 'y'])
	})

	test('a track that ended before going live does not', () => {
		const events = [play('y', 9), end('y', 9), play('z', 11)]
		expect(ids(sessionPlays(events, session))).toEqual(['z'])
	})

	test('failed plays and plays while listening to others are left out', () => {
		const events = [
			play('a', 11),
			end('a', 11, 'youtube_error'),
			play('b', 11),
			play('c', 12, {broadcast: true})
		]
		expect(ids(sessionPlays(events, session))).toEqual(['b'])
	})
})
