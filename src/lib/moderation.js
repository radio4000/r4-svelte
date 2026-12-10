import {sdk} from '@radio4000/sdk'
import {appState} from '#lib/app-state.svelte.js'

// Admins have "admin": true in app_metadata, set by the database owners, and the
// database checks it again (radio4000/supabase docs/moderation.md).
export function isAdmin() {
	return appState.user?.app_metadata?.admin === true
}

/**
 * Call a moderation function of the database for a channel slug. The database needs a recent
 * code from the admin's authenticator app: ask with `askCode`, then retry.
 * @param {'quarantine_user_by_channel_slug' | 'release_user_by_channel_slug'} name
 * @param {string} slug
 * @param {() => Promise<boolean> | undefined} askCode
 * @returns {Promise<string | null>} the error message, if any
 */
export async function moderate(name, slug, askCode) {
	// Not in the sdk's types until it ships with supabase#60.
	const rpc = /** @type {any} */ (sdk.supabase.rpc.bind(sdk.supabase))
	let {error} = await rpc(name, {channel_slug: slug})
	if (error?.message === 'admin code needed' && (await askCode())) {
		;({error} = await rpc(name, {channel_slug: slug}))
	}
	return error?.message ?? null
}

/** The quarantined accounts, from the database, whoever quarantined them. Admins only. */
export const quarantinedQueryKey = ['spam-angel', 'quarantined']

export async function fetchQuarantined() {
	// Not in the sdk's types until it ships with supabase#60.
	const {data, error} = await sdk.supabase.rpc(/** @type {any} */ ('quarantined_accounts'))
	if (error) throw error
	return /** @type {Array<{user_id: string, channel_slugs: string[], quarantined_at: string, purge_at: string}>} */ (
		data ?? []
	)
}
