import {describe, expect, test} from 'vitest'
import {analyzeChannel} from './spam-detector.js'

describe('analyzeChannel structural track signals', () => {
	test('flags the weeklyreport.io fingerprint: url === discogs_url, non-music domain, long track description', () => {
		const channel = {name: 'Chill Vibes', description: '', created_at: '2024-01-01'}
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ ([
			{
				id: 't1',
				title: 'Track one',
				url: 'https://weeklyreport.io/',
				discogs_url: 'https://weeklyreport.io/',
				description: 'x'.repeat(500)
			},
			{
				id: 't2',
				title: 'Track two',
				url: 'https://weeklyreport.io/',
				discogs_url: 'https://weeklyreport.io/',
				description: 'y'.repeat(500)
			}
		])

		const result = analyzeChannel(channel, tracks)

		expect(result.isSpam).toBe(true)
		expect(result.evidence.trackSignals).toEqual(
			expect.arrayContaining(['2/2 non-music urls', 'url = discogs_url'])
		)
	})

	test('does not flag a channel whose tracks link to real music providers', () => {
		const channel = {name: 'Late Night Radio', description: '', created_at: '2024-01-01'}
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ ([
			{id: 't1', title: 'Song A', url: 'https://youtube.com/watch?v=abc', discogs_url: null},
			{id: 't2', title: 'Song B', url: 'https://soundcloud.com/artist/track', discogs_url: null}
		])

		const result = analyzeChannel(channel, tracks)

		expect(result.evidence.trackSignals).toEqual([])
		expect(result.isSpam).toBe(false)
	})

	test('flags a channel of 20 soundcloud tracks titled like ads', () => {
		const channel = {name: 'anthony', description: '', created_at: '2026-01-01'}
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ (
			Array.from({length: 20}, (_, i) => ({
				id: `t${i}`,
				title: i % 2 ? 'Online casino betting' : 'Cannabis and CBD delivery',
				url: `https://soundcloud.com/user-1/ad-${i % 4}`
			}))
		)

		const result = analyzeChannel(channel, tracks)

		expect(result.isSpam).toBe(true)
		expect(result.evidence.trackSignals).toEqual(expect.arrayContaining(['20/20 promo tracks']))
	})

	test('one spam word pasted under every track is not promo', () => {
		const channel = {name: 'Patrocinadores', description: '', created_at: '2019-01-01'}
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ (
			Array.from({length: 4}, (_, i) => ({
				id: `t${i}`,
				title: `Trance mix ${i}`,
				url: `https://youtube.com/watch?v=${i}`,
				description: 'Send us your track, business and partners welcome'
			}))
		)

		expect(analyzeChannel(channel, tracks).evidence.trackSignals).toEqual([])
	})

	test('radio streams, podcast feeds and media files are music urls', () => {
		const channel = {name: 'LBI Radio', description: '', created_at: '2024-01-01'}
		const urls = [
			'https://live.lbiradio.com/listen/station_1/1',
			'https://stream.zeno.fm/qthfmnbcdxquv',
			'https://feeds.buzzsprout.com/1770939.rss',
			'https://example.org/online/set.mp4'
		]
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ (
			urls.map((url, i) => ({id: `t${i}`, title: 'Live', url}))
		)

		expect(analyzeChannel(channel, tracks).evidence.trackSignals).toEqual([])
	})

	test('a youtube url pasted as discogs_url is not spam', () => {
		const channel = {name: 'Popi', description: '', created_at: '2024-01-01'}
		const url = 'https://youtu.be/abc'
		const tracks = /** @type {Array<import('#lib/types.js').Track>} */ ([
			{id: 't1', title: 'Song', url, discogs_url: url, description: 'liner notes '.repeat(40)}
		])

		expect(analyzeChannel(channel, tracks).isSpam).toBe(false)
	})

	test('a legit channel name/description does not get flooded by word lists alone', () => {
		// No tracks passed — word-list evidence should stay secondary, not force isSpam on its own
		const channel = {
			name: 'Local Plumbing Radio',
			description: 'we love music, we play tunes, we jam',
			created_at: '2024-01-01'
		}

		const result = analyzeChannel(channel, [])

		expect(result.isSpam).toBe(false)
	})
})
