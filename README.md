# Vatio widget

The chat widget for [Vatio](https://vatio.ai) agents: a bubble in the corner of
your site that opens a conversation with your agent. Preact inside a shadow
root, so it does not care which framework your page uses and your CSS does not
reach it.

You need a Vatio workspace and its **publishable key** (`vatpub_…`). One key
works from any site, `localhost` and production alike: there is no list of
allowed origins. The Vatio MCP's `get_status` returns the key and the widget's
script tag ready to paste (`put_in_the_app`); the inbox shows the same snippet
on its **Web chat** page. See <https://vatio.ai/docs/channels/widget>.

## The quickest way

Let your coding agent do all of this. Add the Vatio MCP to it, in Claude Code:

```bash
claude mcp add --transport http vatio https://vatio.ai/mcp
```

or run `npx @vatio-ai/skills` in your project for the `vatio` skill, or add
`https://vatio.ai/mcp` to any MCP client. Then ask it to build the agent and
put this widget on your site: it takes the tag from `get_status`.

## With a script tag

```html
<script async src="https://cdn.vatio.ai/v1/widget.js"
        data-workspace="your-workspace"
        data-token="vatpub_REPLACE_ME"
        data-title="Ana"
        data-avatar="https://your-site.com/ana.png"
        data-accent="#28536B"></script>
```

## From your app's code

```bash
npm install @vatio-ai/widget
```

```ts
import { mountVatioWidget } from "@vatio-ai/widget";

const widget = mountVatioWidget({
  workspace: "your-workspace",
  token: "vatpub_REPLACE_ME",
});

// When someone signs in or out:
widget.identify(jwt); // or null
// To open the panel, or open it onto a conversation by id (a notification's):
widget.open({ conversationId: 812 });
// When the page that showed it goes away:
widget.unmount();
```

In React, mount it in an effect and unmount it in the cleanup:

```tsx
useEffect(() => {
  const widget = mountVatioWidget({ workspace: "your-workspace", token: "vatpub_REPLACE_ME" });
  return () => widget.unmount();
}, []);
```

## Options

Every option is also a `data-*` attribute on the script tag (`replyStyle` is
`data-reply-style`). How the widget looks and what it says before anyone
writes is yours, on the page: Vatio stores none of it, and the widget asks
Vatio nothing until a visitor opens it. Anything you leave out is the built-in
default; the language follows the visitor's browser.

| Option | |
|---|---|
| `workspace`, `token` | Required. |
| `baseUrl` | Where the Vatio API answers. Defaults to `https://vatio.ai`. |
| `visitorToken` | The signed-in visitor's JWT, signed by your backend. |
| `position` | `"left"` or `"right"`. |
| `scheme` | `"auto"`, `"light"` or `"dark"`. |
| `replyStyle` | `"stream"` or `"paced"`. |
| `title` | The agent's name, in the header. |
| `avatar` | The agent's picture: the URL of an image you host. |
| `about`, `greeting`, `locale`, `suggestions` | Copy on the panel. |
| `sessionScope` | Separate conversations per value, e.g. per signed-in account. |
| `eager` | Mount right away instead of when the page goes idle. |
| `theme` | `accent`, `accentInk`, `surface`, `ink`, `muted`, `line`, `radius`, `font`. |

Full reference: [vatio.ai/docs/channels/widget](https://vatio.ai/docs/channels/widget).

## Develop

```bash
npm install
npm run dev        # the widget against a fake agent, with hot reload
npm run build      # the script-tag bundle, dist/script/widget.js
npm run build:lib  # the npm package, dist/index.js + dist/index.d.ts
```

## Issues

Bugs and ideas go to [issues](https://github.com/vatio-ai/widget/issues). This
repository is a read-only mirror of the widget as it ships inside Vatio, so a
pull request cannot be merged here: open an issue describing the change instead.

The widget is MIT licensed. It talks to Vatio through
[`@vatio-ai/sdk`](https://www.npmjs.com/package/@vatio-ai/sdk), a dependency
with its own license.
