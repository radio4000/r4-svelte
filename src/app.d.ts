// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	interface Document {
		modelContext?: import('#lib/webmcp.js').ModelContext
	}

	namespace App {
		// interface Error {}
		interface Locals {
			embedMode: boolean
		}
		// interface PageData {}
		interface PageState {
			tab?: string
			focus?: boolean
		}
		// interface Platform {}
	}
}

export {}
