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
const end = (
	id: string,
	minute: number,
	end_reason = 'track_completed',
	ms_played = 0
): CaptureEvent => ({
	id: `end-${id}`,
	event: 'player:track_end',
	created_at: at(minute),
	properties: {play_id: id, end_reason, ms_played}
})

const ids = (events: CaptureEvent[]) => events.map((e) => e.id)

describe('sessionPlays', () => {
	const session = at(10)

	test('every play since going live, newest first, repeats included', () => {
		const events = [play('a', 11), end('a', 14), play('b', 14), end('b', 18), play('a2', 18)]
		expect(ids(sessionPlays(events, session))).toEqual(['a2', 'b', 'a'])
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

	test('a track that played, then failed, still counts', () => {
		const events = [play('a', 11), end('a', 12, 'youtube_error', 25_000), play('b', 12)]
		expect(ids(sessionPlays(events, session))).toEqual(['b', 'a'])
	})

	test('a track that ended before going live does not count', () => {
		const events = [play('y', 9, {deck_id: 1}), end('y', 9), play('z', 11, {deck_id: 1})]
		const decks = [{id: 1, trackId: 't-z', played: true}]
		expect(ids(sessionPlays(events, session, decks))).toEqual(['z'])
	})

	test('going live with two decks: the playing one counts, the cued one waits', () => {
		// Deck 1 started Salirò long before; deck 2 was opened cued with Céline after it
		const events = [play('salirò', 1, {deck_id: 1}), play('céline', 8, {deck_id: 2})]
		const decks = [
			{id: 1, trackId: 't-salirò', played: true},
			{id: 2, trackId: 't-céline', played: false}
		]
		expect(ids(sessionPlays(events, session, decks))).toEqual(['salirò'])
	})

	test('the cued deck counts once it plays', () => {
		const events = [play('salirò', 1, {deck_id: 1}), play('céline', 8, {deck_id: 2})]
		const decks = [
			{id: 1, trackId: 't-salirò', played: true},
			{id: 2, trackId: 't-céline', played: true}
		]
		expect(ids(sessionPlays(events, session, decks))).toEqual(['céline', 'salirò'])
	})

	test('a deck cued during the session waits too; its earlier plays still count', () => {
		const events = [
			play('a', 11, {deck_id: 1}),
			play('b', 12, {deck_id: 2}),
			play('c', 13, {deck_id: 2})
		]
		const decks = [
			{id: 1, trackId: 't-a', played: true},
			{id: 2, trackId: 't-c', played: false}
		]
		expect(ids(sessionPlays(events, session, decks))).toEqual(['b', 'a'])
	})

	test('a deck playing a track with no recorded play counts from going live', () => {
		const decks = [{id: 3, trackId: 't-x', played: true}]
		const out = sessionPlays([], session, decks)
		expect(out).toHaveLength(1)
		expect(out[0]).toMatchObject({created_at: session, properties: {track_id: 't-x', deck_id: 3}})
	})

	test('plays recorded before decks were match the deck by track', () => {
		const events = [play('old', 2)]
		const decks = [{id: 1, trackId: 't-old', played: true}]
		expect(ids(sessionPlays(events, session, decks))).toEqual(['old'])
	})
})
