# WebMCP

R4 registers browser-agent tools for channel discovery and player control. Browsers without WebMCP ignore the integration.

`src/lib/webmcp.ts` exposes `search_channels`, `play_channel`, `get_player_state`, and `control_player`. The root layout registers them once through `document.modelContext.registerTool()`, which returns a promise, and aborts the registrations when the layout unmounts. Where Chrome has `waitForToolsUntil()`, agents wait for registration to settle before reading the tools. `play_channel` and `control_player` wait up to three seconds for the media element to start or pause, so the state they return is the real one.

To try it, enable `chrome://flags/#enable-webmcp-testing`, relaunch Chrome, and open R4. Call the tools with the [Model Context Tool Inspector](https://chromewebstore.google.com/detail/model-context-tool-inspec/jbdchjihjckffmamieibhlkfkbhjggcf) extension. Scripted, launch Chrome with `--enable-features=WebMCP` and call `document.modelContext.getTools()` and `executeTool(tool, input)` from the page.

The API is experimental: keep feature detection and don't add a polyfill to the production bundle.
