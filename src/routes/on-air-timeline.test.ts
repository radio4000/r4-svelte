import {describe, expect, test} from 'vitest'
import {buildLane, UNKNOWN_MS} from './on-air-timeline'
import type {Slot} from './on-air-schedule'
import type {Track} from '#lib/types.js'

const track = (id: string, duration: number | null = 60) =>
	({id, title: id, duration}) as unknown as Track
const slot = (t: Track, start: number, extra: Partial<Slot> = {}): Slot => ({
	track: t,
	start,
	earliest: false,
	duration: t.duration,
	skip: false,
	last: false,
	...extra
})

const now = 1_000_000

describe('buildLane', () => {
	test('past plays last until the next one, the track on now runs to its end', () => {
		const a = track('a')
		const b = track('b')
		const lane = buildLane(
			{
				id: 1,
				track: b,
				position: 30,
				remaining: 30,
				slots: [slot(track('c'), now + 30_000)],
				plays: [
					{id: 'p1', start: now - 90_000, track: a},
					{id: 'p2', start: now - 30_000, track: b}
				]
			},
			now
		)
		expect(lane.blocks.map((b) => [b.kind, b.track.id, b.start - now, b.end - now])).toEqual([
			['past', 'a', -90_000, -30_000],
			['now', 'b', -30_000, 30_000],
			['next', 'c', 30_000, 90_000]
		])
	})

	test('without a play for it, the track on now starts from its position', () => {
		const lane = buildLane(
			{id: 1, track: track('a'), position: 10, remaining: 50, slots: [], plays: []},
			now
		)
		expect(lane.blocks[0]).toMatchObject({kind: 'now', start: now - 10_000, end: now + 50_000})
	})

	test('unknown lengths draw a fixed block and push what follows; skips take no time', () => {
		const lane = buildLane(
			{
				id: 1,
				position: 0,
				remaining: 0,
				slots: [
					slot(track('u', null), now, {duration: null}),
					slot(track('s'), now, {skip: true, duration: null, earliest: true}),
					slot(track('c'), now, {earliest: true})
				],
				plays: []
			},
			now
		)
		expect(
			lane.blocks.map((b) => [b.track.id, b.start - now, b.end - now, b.at - now, !!b.unknown])
		).toEqual([
			['u', 0, UNKNOWN_MS, 0, true],
			['s', UNKNOWN_MS, UNKNOWN_MS, 0, false],
			['c', UNKNOWN_MS, UNKNOWN_MS + 60_000, 0, false]
		])
	})
})
