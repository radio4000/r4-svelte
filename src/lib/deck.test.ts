import {describe, expect, test} from 'vitest'
import {deckHistoryChannels, historySearch} from './deck'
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
