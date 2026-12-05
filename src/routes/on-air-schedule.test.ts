import {describe, expect, test} from 'vitest'
import {upcomingSchedule} from './on-air-schedule'
import type {Track} from '#lib/types.js'

const track = (id: string, duration: number | null, playback_error: string | null = null) =>
	({id, title: id, duration, playback_error}) as unknown as Track

function schedule(tracks: Track[], currentId: string, opts = {}) {
	const byId = new Map(tracks.map((t) => [t.id, t]))
	return upcomingSchedule(
		tracks.map((t) => t.id),
		currentId,
		(id) => byId.get(id),
		1000,
		opts
	)
}

describe('upcomingSchedule', () => {
	test('adds durations from the end of the current track, looping the queue', () => {
		const slots = schedule([track('a', 60), track('b', 120), track('c', 30)], 'b')
		expect(slots.slice(0, 3).map((s) => [s.track.id, s.start, s.earliest])).toEqual([
			['c', 1000, false],
			['a', 31000, false],
			['b', 91000, false]
		])
	})

	test('after an unknown duration, starts are the earliest', () => {
		const tracks = [track('a', 60), track('b', null), track('c', 30), track('d', 10)]
		const slots = schedule(tracks, 'a', {horizonMs: 0})
		expect(slots.map((s) => [s.track.id, s.start, s.duration, s.earliest])).toEqual([
			['b', 1000, null, false],
			['c', 1000, 30, true],
			['d', 31000, 10, true]
		])
	})

	test('unplayable tracks take no time and keep the times exact', () => {
		const tracks = [track('a', 60), track('b', 200, 'youtube:150'), track('c', 0), track('d', 10)]
		const slots = schedule(tracks, 'a', {horizonMs: 0})
		expect(slots.map((s) => [s.track.id, s.start, s.skip, s.earliest])).toEqual([
			['b', 1000, true, false],
			['c', 1000, true, false],
			['d', 1000, false, false]
		])
	})

	test('an unplayable last track ends it: the deck stops there', () => {
		const slots = schedule([track('a', 60), track('b', 10), track('c', null, 'youtube:150')], 'a')
		expect(slots.map((s) => [s.track.id, s.last])).toEqual([
			['b', false],
			['c', true]
		])
	})

	test('stops past the horizon once it has the minimum, and at the cap', () => {
		const long = Array.from({length: 10}, (_, i) => track(`t${i}`, 3600))
		expect(schedule(long, 't0')).toHaveLength(3)
		const short = Array.from({length: 40}, (_, i) => track(`t${i}`, 60))
		expect(schedule(short, 't0')).toHaveLength(20)
	})

	test('an unknown time left makes every start the earliest', () => {
		const slots = schedule([track('a', 60), track('b', 60)], 'a', {startKnown: false})
		expect(slots[0].earliest).toBe(true)
	})
})
