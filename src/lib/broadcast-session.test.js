import {describe, expect, test} from 'vitest'
import {claimBroadcast, refreshBroadcast, endBroadcast} from './broadcast-session.js'

/**
 * The broadcast table as PostgREST serves it: channel_id is the primary key, created_at is
 * set on insert only. Every call yields first, so concurrent calls interleave like requests.
 */
function fakeDb() {
	/** @type {Map<string, Record<string, any>>} */
	const rows = new Map()
	let clock = 0
	const tick = () => new Promise((r) => setTimeout(r, 0))

	function from() {
		/** @type {{op?: string, row?: any, filters: ((r: any) => boolean)[]}} */
		const q = {filters: []}
		const run = async () => {
			await tick()
			const matching = () => [...rows.values()].filter((r) => q.filters.every((f) => f(r)))
			if (q.op === 'insert') {
				if (rows.has(q.row.channel_id)) return {data: null, error: {code: '23505'}}
				const row = {...q.row, created_at: `2026-12-01T00:00:${String(++clock).padStart(2, '0')}Z`}
				rows.set(row.channel_id, row)
				return {data: row, error: null}
			}
			if (q.op === 'update') {
				const hit = matching()
				for (const r of hit) Object.assign(r, q.row, {created_at: r.created_at})
				return {data: hit, error: null}
			}
			if (q.op === 'delete') {
				for (const r of matching()) rows.delete(r.channel_id)
				return {data: null, error: null}
			}
			return {data: null, error: null}
		}
		/** @param {Partial<typeof q>} change */
		const set = (change) => {
			Object.assign(q, change)
			return query
		}
		/** @param {(r: any) => boolean} filter */
		const where = (filter) => {
			q.filters.push(filter)
			return query
		}
		const query = {
			insert: (row) => set({op: 'insert', row}),
			update: (row) => set({op: 'update', row}),
			delete: () => set({op: 'delete'}),
			eq: (k, v) => where((r) => r[k] === v),
			lt: (k, v) => where((r) => r[k] < v),
			select: () => query,
			single: () => query,
			throwOnError: async () => {
				const res = await run()
				if (res.error) throw res.error
				return res
			}
		}
		return query
	}
	return {db: {from}, rows}
}

const CHANNEL = 'robot'
const now = '2026-12-01T12:00:00Z'
const staleBefore = '2026-12-01T11:59:00Z'
const row = (by) => ({channel_id: CHANNEL, track_played_at: now, decks: [{by}]})

describe('broadcast sessions', () => {
	test('two windows starting at once: only one goes live', async () => {
		const {db, rows} = fakeDb()
		const [a, b] = await Promise.all([
			claimBroadcast(db, row('A'), staleBefore),
			claimBroadcast(db, row('B'), staleBefore)
		])
		expect([a, b].filter(Boolean)).toHaveLength(1)
		const winner = a ? 'A' : 'B'
		expect(rows.get(CHANNEL)?.decks[0].by).toBe(winner)
	})

	test('a stale row from a closed tab does not block a new broadcast', async () => {
		const {db, rows} = fakeDb()
		rows.set(CHANNEL, {
			channel_id: CHANNEL,
			track_played_at: '2026-12-01T11:00:00Z',
			created_at: 'old'
		})
		const session = await claimBroadcast(db, row('A'), staleBefore)
		expect(session).toBeTruthy()
		expect(rows.get(CHANNEL)?.created_at).toBe(session)
	})

	test('a window that missed a Stop and a restart can not take the new broadcast over', async () => {
		const {db, rows} = fakeDb()
		const a = /** @type {string} */ (await claimBroadcast(db, row('A'), staleBefore))

		// A goes offline. Window B stops the broadcast, then someone starts a new one.
		await endBroadcast(db, CHANNEL, a)
		const c = /** @type {string} */ (await claimBroadcast(db, row('C'), staleBefore))
		expect(c).not.toBe(a)

		// A comes back: its heartbeat, resume and stop all miss, and the new broadcast stands.
		expect(await refreshBroadcast(db, row('A'), a)).toBe(false)
		await endBroadcast(db, CHANNEL, a)
		expect(rows.get(CHANNEL)).toMatchObject({created_at: c, decks: [{by: 'C'}]})
		expect(await refreshBroadcast(db, row('C'), c)).toBe(true)
	})
})
