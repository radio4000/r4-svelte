import {describe, expect, test} from 'vitest'
import {crossfadeGains, deckHistoryChannels, historySearch} from './deck'
import type {Deck} from '#lib/types.js'
describe('deckHistoryChannels', () => {
	const deck = (extra: Partial<Deck>) => ({playlist_tracks: [], ...extra}) as unknown as Deck

	test('no deck, no channels', () => {
		expect(deckHistoryChannels(undefined)).toEqual([])
		expect(deckHistoryChannels(deck({}))).toEqual([])
	})

	test("the current track's channel", () => {
		expect(deckHistoryChannels(deck({playlist_slug: 'oskar'}))).toEqual(['oskar'])
	})

	test("a view's channels win, once each", () => {
		const view = {sources: [{channels: ['a', 'b']}, {channels: ['b']}, {tags: ['jazz']}]}
		expect(deckHistoryChannels(deck({playlist_slug: 'a', view} as Partial<Deck>))).toEqual([
			'a',
			'b'
		])
	})

	test('a view without channels falls back to the current channel', () => {
		const view = {sources: [{tags: ['jazz']}]}
		expect(deckHistoryChannels(deck({playlist_slug: 'c', view} as Partial<Deck>))).toEqual(['c'])
	})
})

describe('historySearch', () => {
	test('one channel param per slug', () => {
		expect(historySearch([])).toBe('')
		expect(historySearch(['a', 'b c'])).toBe('?channel=a&channel=b+c')
	})
})

describe('crossfadeGains', () => {
	test('two decks: A at 0, B at 1, equal power in the middle', () => {
		expect(crossfadeGains(2, 0)).toEqual([1, 0])
		expect(crossfadeGains(2, 1)).toEqual([0, 1])
		expect(crossfadeGains(2, 0.5)).toEqual([0.71, 0.71])
	})
	test('three decks: only neighbours overlap', () => {
		expect(crossfadeGains(3, 1)).toEqual([0, 1, 0])
		expect(crossfadeGains(3, 1.5)).toEqual([0, 0.71, 0.71])
	})
})
