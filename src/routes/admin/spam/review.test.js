import {describe, expect, test} from 'vitest'
import {splitReview} from './review.js'

describe('splitReview', () => {
	const channels = [{slug: 'b'}, {slug: 'a'}, {slug: null}, {slug: 'c'}]

	test('reviews channels with a slug that are not quarantined', () => {
		const {channels: review} = splitReview(channels, new Set(['b']))
		expect(review.map((ch) => ch.slug)).toEqual(['a', 'c'])
	})

	test('quarantining or releasing keeps the track slugs, so the tracks are not fetched again', () => {
		const before = splitReview(channels, new Set()).trackSlugs
		expect(before).toEqual(['a', 'b', 'c'])
		expect(splitReview(channels, new Set(['b'])).trackSlugs).toEqual(before)
		expect(splitReview(channels, new Set(['a', 'b', 'c'])).trackSlugs).toEqual(before)
	})

	test('a refetch in another order keeps the track slugs', () => {
		const set = new Set(['a'])
		expect(splitReview(channels.toReversed(), set).trackSlugs).toEqual(
			splitReview(channels, set).trackSlugs
		)
	})
})
