import {readFileSync} from 'node:fs'
import {describe, expect, test} from 'vitest'

const html = readFileSync(new URL('./app.html', import.meta.url), 'utf8')

describe('app.html: installed app fills the phone screen', () => {
	test('page draws under notch and home bar', () => {
		expect(html).toMatch(/name="viewport"[^>]*viewport-fit=cover/)
	})

	test('iOS status bar is see-through, so the app background shows instead of a light bar', () => {
		expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="black-translucent"')
	})

	test('theme-color exists for both schemes', () => {
		expect(html).toMatch(/name="theme-color"[^>]*prefers-color-scheme: light/)
		expect(html).toMatch(/name="theme-color"[^>]*prefers-color-scheme: dark/)
	})
})
