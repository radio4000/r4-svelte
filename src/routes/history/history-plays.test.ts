import {describe, expect, test} from 'vitest'
import {groupByDay, matchesSearch, playlistIds, playToTrack, toHistoryPlays} from './history-plays'
import type {CaptureEvent} from '#lib/collections/capture-events.js'
import type {Track} from '#lib/types.js'

const ID_A = '11111111-1111-4111-8111-111111111111'
const ID_B = '22222222-2222-4222-8222-222222222222'

function play(
	id: string,
	trackId: string | undefined,
	created_at: string,
	extra = {}
): CaptureEvent {
	return {
		id,
		event: 'player:track_play',
		created_at,
		properties: {
			track_id: trackId,
			title: `title ${trackId}`,
			channel_slug: 'oskar',
			url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
			...extra
		}
	}
}

describe('toHistoryPlays', () => {
	test('uses the loaded track, else one made from the event', () => {
		const loaded = {id: ID_A, title: 'Loaded', slug: 'oskar', tags: ['jazz']} as unknown as Track
		const rows = toHistoryPlays(
			[
				play('e1', ID_A, '2026-12-03T10:00:00Z', {start_reason: 'auto_next', shuffle: true}),
				play('e2', ID_B, '2026-12-03T09:00:00Z'),
				play('e3', undefined, '2026-12-03T08:00:00Z')
			],
			(id) => (id === ID_A ? loaded : undefined)
		)
		expect(rows.map((r) => r.id)).toEqual(['e1', 'e2'])
		expect(rows[0].track).toBe(loaded)
		expect(rows[0]).toMatchObject({start_reason: 'auto_next', shuffle: true})
		expect(rows[1].track).toMatchObject({id: ID_B, slug: 'oskar', provider: 'youtube'})
	})
})

test('playToTrack parses the media url', () => {
	const track = playToTrack(play('e1', ID_A, '2026-12-03T10:00:00Z'))
	expect(track.media_id).toBe('dQw4w9WgXcQ')
	expect(track.title).toBe(`title ${ID_A}`)
})

describe('matchesSearch', () => {
	const track = {title: 'Blue in Green', slug: 'oskar', tags: ['jazz']} as unknown as Track
	test.each([
		['', true],
		['blue', true],
		['GREEN oskar', true],
		['#jazz', true],
		['@oskar', true],
		['rock', false],
		['blue rock', false]
	])('%s → %s', (q, expected) => expect(matchesSearch(track, q)).toBe(expected))
})

test('playlistIds keeps order, drops repeats and unsaved tracks', () => {
	const rows = toHistoryPlays(
		[
			play('e1', ID_B, '2026-12-03T10:00:00Z'),
			play('e2', 'discogs-123', '2026-12-03T09:00:00Z'),
			play('e3', ID_A, '2026-12-03T08:00:00Z'),
			play('e4', ID_B, '2026-12-03T07:00:00Z')
		],
		() => undefined
	)
	expect(playlistIds(rows)).toEqual([ID_B, ID_A])
})

test('groupByDay splits on local day, keeping order', () => {
	const a = new Date(2026, 11, 3, 22).toISOString()
	const b = new Date(2026, 11, 3, 8).toISOString()
	const c = new Date(2026, 11, 2, 23).toISOString()
	const days = groupByDay([{created_at: a}, {created_at: b}, {created_at: c}])
	expect(days.map((d) => d.items.length)).toEqual([2, 1])
})
