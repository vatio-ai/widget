import { Vatio } from "@vatio-ai/sdk";

import type { AppConfig, WidgetApi } from "./App";
import { copyFor } from "./lib/copy";
import { replyStyleFrom, schemeFrom, suggestionsFrom, themeWith, type PageTheme } from "./lib/config";
import { mountShadowWidget } from "./shadowMount";
import type { VatioSdk } from "./lib/sdk";

// Bundled, not fetched. This used to be a dynamic `import()` of a sibling
// /v1/sdk.js on the CDN, so the two files could be versioned and cached
// together. That bought one shared copy and cost a class of failure nobody
// could read: an import() is a *module* fetch, so it is a CORS request from
// every page that is not vatio.ai, and when it failed all the browser said
// was "Failed to fetch dynamically imported module" -- which reads like a 404
// and never was one. It reached production once.
const sdk = Vatio as unknown as VatioSdk;

// Everything the widget is configured with, whichever way it was installed:
// embed.tsx fills it from a <script data-*> tag, index.ts from the object a
// bundled app passes. The page is the only source: unset is null, and null
// is the built-in default. Nothing is asked of Vatio until the visitor opens
// the panel.
export interface StartOptions {
  workspace: string;
  token: string;
  baseUrl: string;
  visitorToken: string | null;
  theme: PageTheme;
  position: string | null;
  scheme: string | null;
  replyStyle: string | null;
  title: string | null;
  avatar: string | null;
  about: string | null;
  greeting: string | null;
  locale: string | null;
  suggestions: string | string[] | null;
  sessionScope: string | null;
  eager: boolean;
  // The inbox's Try the agent panel: always open, filling an element of its own.
  inline?: { container: () => Element | null; subtitle: string | null; stillWanted: () => boolean };
}

export interface OpenOptions {
  conversationId?: string | number | null;
}

export interface StartedWidget {
  identify(visitorToken: string | null | undefined): void;
  open(options?: OpenOptions): void;
  unmount(): void;
}

export function start(options: StartOptions): StartedWidget {
  let visitorToken = options.visitorToken;
  // Until <App> is rendered, identify() only records who is signed in;
  // initialVisitorToken is read from `visitorToken` when it does render.
  let liveIdentify: ((token: string | null) => void) | null = null;
  // The same for open(): asked before the widget is on the page (it waits
  // for the page to go idle), it happens once it is.
  let liveOpen: WidgetApi["open"] | null = null;
  let pendingOpen: OpenOptions | null = null;
  let mounted: { unmount(): void } | null = null;
  let stopped = false;

  whenIdle(options.eager, mount);

  function mount() {
    if (stopped) return;
    if (document.getElementById("vatio-widget-host")) return; // one per page

    let container: Element = document.body;
    if (options.inline) {
      if (!options.inline.stillWanted()) return;
      const target = options.inline.container();
      if (!target) {
        console.error('[vatio-widget] data-mode="inline" needs data-container to match an element on the page');
        return;
      }
      container = target;
    }

    // The visitor's own browser says which language to label the widget in
    // when the page does not.
    const locale = options.locale || (typeof navigator !== "undefined" ? navigator.language : null);

    const config: AppConfig = {
      workspace: options.workspace,
      token: options.token,
      baseUrl: options.baseUrl,
      sessionScope: options.sessionScope,
      inline: Boolean(options.inline),
      subtitle: options.inline?.subtitle ?? null,
      initialVisitorToken: visitorToken,
      title: options.title,
      avatar: options.avatar,
      about: options.about,
      greeting: options.greeting,
      locale,
      suggestions: suggestionsFrom(options.suggestions),
      replyStyle: replyStyleFrom(options.replyStyle)
    };

    mounted = mountShadowWidget({
      container,
      theme: themeWith(options.theme),
      scheme: schemeFrom(options.scheme || "auto"),
      position: options.position === "left" ? "left" : "right",
      mode: options.inline ? "inline" : undefined,
      lang: copyFor(locale).lang,
      app: {
        vatio: sdk,
        config,
        onReady: (api) => {
          liveIdentify = api.identify;
          liveOpen = api.open;
          if (pendingOpen) {
            const options = pendingOpen;
            pendingOpen = null;
            api.open(options);
          }
        }
      }
    });
  }

  return {
    identify(value) {
      const next = value == null || value === "" ? null : String(value);
      if (next === visitorToken) return;
      visitorToken = next;
      liveIdentify?.(next);
    },
    // Opens the panel, onto the conversation with that id when given one. Pass
    // the visitor's token first (identify) when it is a signed-in visitor's.
    open(options) {
      const request = { conversationId: options?.conversationId ?? null };
      if (liveOpen) liveOpen(request);
      else if (!stopped) pendingOpen = request;
    },
    // Closes the connection and removes the widget, and stops a mount that
    // is still waiting for the page to go idle from happening at all.
    unmount() {
      stopped = true;
      mounted?.unmount();
      mounted = null;
      liveIdentify = null;
      liveOpen = null;
      pendingOpen = null;
    }
  };
}

function whenIdle(eager: boolean, run: () => void) {
  if (eager) return run();

  const afterLoad = () => {
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2500 });
    else setTimeout(run, 500);
  };

  if (document.readyState === "complete") afterLoad();
  else window.addEventListener("load", afterLoad, { once: true });
}
