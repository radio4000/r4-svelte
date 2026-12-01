import {createCollection} from '@tanstack/svelte-db'
import {queryCollectionOptions} from '@tanstack/query-db-collection'
import {sdk} from '@radio4000/sdk'
import {queryClient} from './query-client'
import {logger} from '#lib/logger.js'

const log = logger.ns('broadcasts').seal()
import {appState} from '#lib/app-state.svelte.js'
import type {BroadcastWithChannel} from '#lib/types.js'

const BROADCAST_SELECT = `
	channel_id,
	created_at,
	track_played_at,
	decks,
	channels:channels_with_tracks (*)
`

/** Fetch all active broadcasts with their channel and track data. */
export async function readBroadcasts(): Promise<BroadcastWithChannel[]> {
	const {data, error} = await sdk.supabase.from('broadcast').select(BROADCAST_SELECT)
	if (error) throw error
	return (data || []) as unknown as BroadcastWithChannel[]
}

/** Fetch a single broadcast by channel ID. */
export async function readBroadcast(channelId: string): Promise<BroadcastWithChannel | null> {
	const {data, error} = await sdk.supabase
		.from('broadcast')
		.select(BROADCAST_SELECT)
		.eq('channel_id', channelId)
		.single()
	if (error?.code === 'PGRST116') return null // not found
	if (error) throw error
	return data as unknown as BroadcastWithChannel
}

/** Active broadcasts keyed by channel id; always refetched (staleTime 0). */
export const broadcastsCollection = createCollection(
	queryCollectionOptions({
		queryKey: () => ['broadcasts'],
		queryClient,
		getKey: (item: BroadcastWithChannel) => item.channel_id,
		staleTime: 0,
		queryFn: async () => {
			const broadcasts = await readBroadcasts()
			syncBroadcastingState(broadcasts)
			return broadcasts
		}
	})
)

/** Reconcile broadcastsCollection state from a fresh snapshot. */
function reconcileBroadcastsSnapshot(broadcasts: BroadcastWithChannel[]): void {
	if (broadcastsCollection.status !== 'ready') return
	const nextIds = new Set(broadcasts.map((b) => b.channel_id))
	for (const b of broadcasts) broadcastsCollection.utils.writeUpsert(b)
	for (const existing of broadcastsCollection.state.values()) {
		if (!nextIds.has(existing.channel_id) && broadcastsCollection.state.has(existing.channel_id)) {
			broadcastsCollection.utils.writeDelete(existing.channel_id)
		}
	}
	syncBroadcastingState([...broadcastsCollection.state.values()])
}

/** Sync broadcasting_channel_id on all decks from the broadcasts list. */
function syncBroadcastingState(broadcasts: BroadcastWithChannel[]): void {
	const userChannelId = appState.channels?.[0]
	const isUserBroadcasting = userChannelId && broadcasts.some((b) => b.channel_id === userChannelId)
	for (const deck of Object.values(appState.decks)) {
		if (deck.broadcasting_channel_id === userChannelId) {
			deck.broadcasting_channel_id = isUserBroadcasting ? userChannelId : undefined
		}
	}
}

// Browser only: the SSR server has no use for a realtime socket. Remove the channel on
// hot reload, since supabase.channel() reuses a subscribed channel and .on() would throw.
if (typeof window !== 'undefined') {
	const channel = sdk.supabase
		.channel('broadcasts-realtime')
		.on('postgres_changes', {event: '*', schema: 'public', table: 'broadcast'}, async (payload) => {
			log.info('broadcasts realtime', {event: payload.eventType})

			if (broadcastsCollection.status !== 'ready') {
				log.debug('collection not ready, skipping realtime event')
				return
			}

			if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
				const newData = payload.new as {channel_id: string}
				const broadcast = await readBroadcast(newData.channel_id)
				if (broadcast) {
					broadcastsCollection.utils.writeUpsert(broadcast)
					syncBroadcastingState([...broadcastsCollection.state.values()])
				}
			}

			if (payload.eventType === 'DELETE') {
				const oldData = payload.old as {channel_id: string}
				if (broadcastsCollection.state.has(oldData.channel_id)) {
					broadcastsCollection.utils.writeDelete(oldData.channel_id)
				}
				if (oldData.channel_id === appState.channels?.[0]) {
					for (const deck of Object.values(appState.decks)) {
						if (deck.broadcasting_channel_id === oldData.channel_id) {
							deck.broadcasting_channel_id = undefined
						}
					}
				}
				syncBroadcastingState([...broadcastsCollection.state.values()])
			}
		})
		.subscribe((status) => {
			log.debug('broadcasts subscription status', {status})
		})
	import.meta.hot?.dispose(() => sdk.supabase.removeChannel(channel))
}

// Refresh broadcasts on tab focus (realtime handles the rest).
if (typeof window !== 'undefined') {
	const refreshBroadcasts = async () => {
		try {
			const broadcasts = await readBroadcasts()
			reconcileBroadcastsSnapshot(broadcasts)
		} catch (error) {
			log.warn('broadcasts poll failed', error)
		}
	}
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') void refreshBroadcasts()
	})
}
