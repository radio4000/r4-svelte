/**
 * Who owns a channel's broadcast row. Each broadcast is a session, named by the row's
 * `created_at`: set once when the row is inserted, never on update. A window only
 * updates, resumes or deletes the row while its session matches, so a window that
 * missed a Stop can't bring back or clobber a broadcast started after it.
 *
 * Staleness here is judged on server time only: `updated_at`, which the database stamps
 * on every write, against the server's clock. Browsers' clocks can be off by minutes.
 *
 * `db` is a Supabase client.
 */

/** `track_played_at` of a broadcast whose tab closed: free to take over at once. */
export const CLOSED_AT = '1970-01-01T00:00:00Z'

/**
 * Start a broadcast. The row's primary key is the channel, so of two windows starting at
 * once only one insert lands. A row left by a closed tab, or not written to for
 * `staleMs` by the server's clock, is deleted first, in the same statement that checks it.
 * @param {any} db
 * @param {{channel_id: string} & Record<string, unknown>} row
 * @param {() => Promise<number>} serverNow The server's clock, in ms
 * @param {number} staleMs
 * @returns {Promise<string | null>} The new session, or null when someone else is live.
 */
export async function claimBroadcast(db, row, serverNow, staleMs) {
	for (let attempt = 0; attempt < 2; attempt++) {
		try {
			const {data} = await db
				.from('broadcast')
				.insert(row)
				.select('created_at')
				.single()
				.throwOnError()
			return data.created_at
		} catch (error) {
			// 23505: the channel already has a row.
			if (/** @type {{code?: string}} */ (error).code !== '23505') throw error
		}
		if (attempt) break
		const staleBefore = new Date((await serverNow()) - staleMs).toISOString()
		await db
			.from('broadcast')
			.delete()
			.eq('channel_id', row.channel_id)
			.or(`updated_at.lt."${staleBefore}",track_played_at.eq."${CLOSED_AT}"`)
			.throwOnError()
	}
	return null
}

/**
 * Rewrite this session's row. False when the session is over: stopped, or replaced.
 * @param {any} db
 * @param {{channel_id: string} & Record<string, unknown>} row
 * @param {string} session
 */
export async function refreshBroadcast(db, row, session) {
	const {data} = await db
		.from('broadcast')
		.update(row)
		.eq('channel_id', row.channel_id)
		.eq('created_at', session)
		.select('channel_id')
		.throwOnError()
	return Boolean(data?.length)
}

/**
 * End a session. A newer broadcast on the same channel is left alone.
 * @param {any} db
 * @param {string} channelId
 * @param {string} session
 */
export async function endBroadcast(db, channelId, session) {
	await db
		.from('broadcast')
		.delete()
		.eq('channel_id', channelId)
		.eq('created_at', session)
		.throwOnError()
}
