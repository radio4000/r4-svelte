import {beforeEach, describe, expect, it, vi} from 'vitest'

type FakeChannel = {
	topic: string
	tracked: unknown[]
	untracks: number
	unsubscribed: boolean
	reconnect: () => void
}
const channels: FakeChannel[] = []

vi.mock('@radio4000/sdk', () => ({
	sdk: {
		supabase: {
			channel: (topic: string) => {
				let onStatus: (status: string) => void = () => {}
				const fake: FakeChannel = {
					topic,
					tracked: [],
					untracks: 0,
					unsubscribed: false,
					reconnect: () => onStatus('SUBSCRIBED')
				}
				channels.push(fake)
				const ch = {
					on: () => ch,
					subscribe: (cb: (status: string) => void) => {
						onStatus = cb
						return ch
					},
					track: async (payload: unknown) => {
						fake.tracked.push(payload)
					},
					untrack: async () => {
						fake.untracks++
					},
					unsubscribe: () => {
						fake.unsubscribed = true
					},
					presenceState: () => ({})
				}
				return ch
			}
		}
	}
}))
vi.mock('#lib/views.js', () => ({viewLabel: () => '@ko002'}))

const {parseChannelPresence, trackAutoRadioPresence, trackBroadcastPresence, trackHostPresence} =
	await import('./presence.svelte.js')

const roles = (payload: unknown) => (payload as {roles: {mode: string}[]}).roles.map((r) => r.mode)

beforeEach(() => {
	channels.length = 0
})

describe('roles on one channel', () => {
	it('keeps the listening role after the auto-radio deck closes, also across a reconnect', async () => {
		const stopListening = trackBroadcastPresence('ko002')
		const stopAuto = trackAutoRadioPresence('ko002')
		const [ch] = channels
		expect(roles(ch.tracked.at(-1))).toEqual(['broadcast', 'auto-radio'])

		await stopAuto()
		expect(roles(ch.tracked.at(-1))).toEqual(['broadcast'])
		expect(ch.untracks).toBe(0)

		ch.reconnect()
		expect(roles(ch.tracked.at(-1))).toEqual(['broadcast'])

		await stopListening()
		expect(ch.untracks).toBe(1)
		expect(ch.unsubscribed).toBe(true)
	})

	it('join, leave, rejoin: the second join is present and survives a reconnect', async () => {
		const leave = trackBroadcastPresence('ko002')
		await leave()
		expect(channels[0].unsubscribed).toBe(true)

		const leaveAgain = trackBroadcastPresence('ko002')
		const ch = channels[1]
		expect(roles(ch.tracked.at(-1))).toEqual(['broadcast'])
		ch.reconnect()
		expect(ch.tracked).toHaveLength(2)
		expect(roles(ch.tracked.at(-1))).toEqual(['broadcast'])

		await leaveAgain()
		await leaveAgain() // a second cleanup is a no-op
		expect(ch.untracks).toBe(1)
	})

	it('a reconnect with no roles left sends nothing', async () => {
		const stop = trackHostPresence('ko002')
		const [ch] = channels
		await stop()
		ch.reconnect()
		expect(ch.tracked).toHaveLength(1)
	})
})

describe('parseChannelPresence', () => {
	const tab = (...r: {mode: string; uri: string}[]) => [{roles: r}]
	const listen = {mode: 'broadcast', uri: '@ko002'}
	const auto = {mode: 'auto-radio', uri: '@ko002'}
	const host = {mode: 'host', uri: '@ko002'}

	it('counts each tab once per role, whatever its decks', () => {
		const p = parseChannelPresence({
			a: tab(listen, listen, auto),
			b: tab(listen),
			c: tab(auto, auto)
		})
		expect(p.broadcast).toBe(2)
		expect(p.autoRadio).toBe(2)
		expect(p.byUri).toEqual({'@ko002': 2})
	})

	it('leaves the broadcaster out of every listener count', () => {
		const p = parseChannelPresence({a: tab(host), b: tab(listen)})
		expect(p.broadcast).toBe(1)
		expect(p.autoRadio).toBe(0)
		expect(p.byUri).toEqual({})
	})

	it('counts a tab once when it shows up with several metas', () => {
		const p = parseChannelPresence({a: [{roles: [listen]}, {roles: [listen]}]})
		expect(p.broadcast).toBe(1)
	})

	it('reads older clients that send a single mode', () => {
		const p = parseChannelPresence({a: [{mode: 'broadcast', uri: '@ko002'}], b: [auto]})
		expect(p.broadcast).toBe(1)
		expect(p.byUri).toEqual({'@ko002': 1})
	})
})
