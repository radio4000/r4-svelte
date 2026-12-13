import {defineConfig} from 'cf/config'

export default defineConfig({
	accountId: '46bcc6e9a78b2e839068c0685143e1a2',
	worker: {
		name: 'r5',
		compatibilityDate: '2026-12-10',
		compatibilityFlags: ['nodejs_compat'],
		observability: {logs: {enabled: true, invocationLogs: true}, issues: {enabled: true}}
	}
})
