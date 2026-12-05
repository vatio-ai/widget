import type { AppConfig } from "./App";
import { mountShadowWidget } from "./shadowMount";
import type { ChatButton, ChatConfirmation, ChatMessage, ChatSession, ChatStatus, ConversationEntry, MessageUpdate, RemoteConfig, ReplyStyle, SessionKey, VatioSdk } from "./lib/sdk";
import { replyStyleFrom } from "./lib/config";
import { kindOf } from "./lib/files";
import type { FeedbackRating, VisitorFeedback } from "./lib/feedback";

// A fake Vatio SDK so `npm run dev` gives instant hot-reload on <App>
// without a real workspace/token/backend. Not a contract to keep in step
// with `@vatio-ai/sdk` -- just enough behavior to exercise streaming,
// history and the conversation list. It implements src/lib/sdk.ts, which is
// why that file stays a hand-written view of the SDK rather than its types.
class FakeSession implements ChatSession {
  chatId = "dev-chat-1";
  environment = "dev";
  private log: ChatMessage[] = [];
  private onMessage: ((message: ChatMessage) => void) | null = null;
  private onTyping: ((isTyping: boolean) => void) | null = null;
  private onFeedback: ((feedback: VisitorFeedback | null) => void) | null = null;
  private onUpdate: ((update: MessageUpdate) => void) | null = null;
  private nextMessageId = 1;
  private replies = 0;

  constructor(private replyStyle: ReplyStyle) {}

  on(event: "message", handler: (message: ChatMessage) => void): void;
  on(event: "typing", handler: (isTyping: boolean) => void): void;
  on(event: "status", handler: (status: ChatStatus) => void): void;
  on(event: "error", handler: (error: { message?: string } | null) => void): void;
  on(event: "feedback", handler: (feedback: VisitorFeedback | null) => void): void;
  on(event: "update", handler: (update: MessageUpdate) => void): void;
  on(event: string, handler: (value: never) => void): void {
    if (event === "update") this.onUpdate = handler as (update: MessageUpdate) => void;
    if (event === "message") this.onMessage = handler as (message: ChatMessage) => void;
    if (event === "typing") this.onTyping = handler as (isTyping: boolean) => void;
    if (event === "feedback") this.onFeedback = handler as (feedback: VisitorFeedback | null) => void;
  }

  // Offered after the third reply, so the card can be worked on without a
  // backend deciding when a conversation is resolved.
  private moment: VisitorFeedback | null = null;

  async rate(rating: FeedbackRating) {
    if (!this.moment) return null;
    this.moment = { ...this.moment, rating, submittedAt: new Date().toISOString() };
    return this.moment;
  }

  async dismissFeedback() {
    if (!this.moment) return null;
    this.moment = { ...this.moment, dismissed: true };
    return this.moment;
  }

  async history() {
    return this.log;
  }

  // Files come back as object URLs, and a voice note gets a made-up
  // transcript a moment later, the way the backend's job delivers one.
  async send(text: string, options: { files?: File[] } = {}) {
    const files = options.files || [];
    const id = this.nextMessageId++;
    const audio = files.some((file) => kindOf(file) === "audio");
    const label = files.length && !text ? (audio ? "Audio" : kindOf(files[0]!) === "image" ? "Image" : files[0]!.name) : "";
    const message: ChatMessage = {
      id,
      role: "user",
      content: text || label,
      content_is_media_label: Boolean(label),
      attachments: files.map((file) => ({ filename: file.name, content_type: file.type, kind: kindOf(file), url: URL.createObjectURL(file) }))
    };
    this.log.push(message);
    if (audio) {
      setTimeout(() => this.onUpdate?.({ id, content: "(dev) Transcript of the voice note.", content_is_media_label: false }), 1200);
    }
    void this.reply(text || label);
    return { message };
  }

  // "book" gets a card to confirm, the way a tool with
  // `approval: {by: contact}` does; Confirm "does" it a moment later.
  async answerConfirmation(id: string, answer: "confirm" | "cancel"): Promise<ChatConfirmation> {
    const carrier = this.log.find((message) => message.confirmation?.id === id);
    if (!carrier?.confirmation) throw new Error("unknown confirmation");
    await new Promise((resolve) => setTimeout(resolve, 900));
    const confirmed = answer === "confirm";
    carrier.confirmation = {
      ...carrier.confirmation,
      status: confirmed ? "confirmed" : "cancelled",
      answered_at: new Date().toISOString(),
      message: confirmed ? "(dev) Booked for Thursday at 10:00." : null
    };
    const followUp = confirmed ? "Done, you're booked for Thursday at 10:00." : "No problem, I didn't book it.";
    setTimeout(() => {
      this.log.push({ id: this.nextMessageId, role: "assistant", content: followUp });
      this.onMessage?.({ id: this.nextMessageId++, role: "assistant", content: followUp });
    }, 600);
    return carrier.confirmation;
  }

  // A tap on an option or a card's: the visitor said its title. The fake
  // finds it among what it offered, as the backend does (Vatio::Taps).
  async tap(button: ChatButton) {
    const offered = this.log.flatMap((message) => [
      ...(message.buttons || []),
      ...(message.cards || []).flatMap((card) => (card.button ? [{ ...card.button, title: card.title }] : []))
    ]);
    const option = offered.find((entry) => entry.type === "reply" && entry.id === button.id);
    if (!option) throw Object.assign(new Error("(dev) That option is not offered."), { code: "unknown_button" });
    const message: ChatMessage = { id: this.nextMessageId++, role: "user", content: option.title, button_id: option.id };
    this.log.push(message);
    void this.reply(option.title);
    return { message };
  }

  private async reply(text: string) {
    if (/\bbook\b/i.test(text)) return this.replyWithCard();
    if (/\b(time|slot|hora)s?\b/i.test(text)) return this.replyWith(
      "These are the times open on Thursday. Which one suits you?\n10:00\n11:30\n16:00",
      { buttons: [
        { type: "reply", id: "slot_1000", title: "10:00", description: "Dr. Rojas" },
        { type: "reply", id: "slot_1130", title: "11:30" },
        { type: "reply", id: "slot_1600", title: "16:00" }
      ] }
    );
    if (/\bplans?\b/i.test(text)) return this.replyWith(
      "These are our plans:\nStarter\nPro",
      { cards: [
        { title: "Starter", text: "One agent, one channel.", image: "https://picsum.photos/seed/starter/400/240",
          button: { type: "reply", id: "plan_starter", title: "Choose" } },
        { title: "Pro", text: "Every channel, and the team.", image: "https://picsum.photos/seed/pro/400/240",
          button: { type: "url", title: "See more", url: "https://example.com/pro" } }
      ] }
    );
    if (this.replyStyle === "paced") return this.replyPaced(text);
    this.onTyping?.(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    this.onTyping?.(false);
    const reply = `You said: **${text}**\n\nHere's a fenced example:\n\n\`\`\`js\nconsole.log("hello from dev-main.tsx");\n\`\`\`\n\nAnd a list:\n\n1. Edit \`src/App.tsx\`\n2. Save\n3. Watch it hot-reload\n\n[Talk to support](https://example.com/support)`;
    // The last line goes out as a button, as a `button: true` link does.
    const buttons = [{ type: "url", title: "Talk to support", url: "https://example.com/support" }];
    this.log.push({ role: "assistant", content: reply, buttons });
    this.onMessage?.({ role: "assistant", content: reply, buttons });
    this.replies += 1;
    if (this.replies === 3) {
      this.moment = { agentName: "Dev Agent", messageId: this.replies, rating: null, submittedAt: null, dismissed: false };
      this.onFeedback?.(this.moment);
    }
  }

  // "times" offers options to tap, "plans" shows cards: what a tool's
  // `respond.choices` and `respond.cards` put under a reply.
  private async replyWith(content: string, extra: Partial<ChatMessage>) {
    this.onTyping?.(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    this.onTyping?.(false);
    const message: ChatMessage = { id: this.nextMessageId++, role: "assistant", content, ...extra };
    this.log.push(message);
    this.onMessage?.(message);
  }

  private async replyWithCard() {
    this.onTyping?.(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    this.onTyping?.(false);
    const message: ChatMessage = {
      id: this.nextMessageId++,
      role: "assistant",
      content: "Check the card below and tap Confirm to book it.",
      confirmation: {
        id: `job_dev${this.nextMessageId}`,
        status: "pending",
        text: "You're booking a 30-minute visit with Dr. Rojas on Thursday at 10:00.",
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
        answered_at: null,
        message: null
      }
    };
    this.log.push(message);
    this.onMessage?.(message);
  }

  // What PacedReplyDeliveryJob sends: typing before each bubble, and one
  // typing stop after the last.
  private async replyPaced(text: string) {
    const bubbles = [`You said: **${text}**`, "This is the second bubble, a moment later.", "And a third, to close."];
    for (const bubble of bubbles) {
      this.onTyping?.(true);
      await new Promise((resolve) => setTimeout(resolve, 1200));
      this.log.push({ role: "assistant", content: bubble });
      this.onMessage?.({ role: "assistant", content: bubble });
    }
    this.onTyping?.(false);
  }

  close() {}
}

const DEV_ABOUT = "The dev harness's stand-in for vatio.yml's widget.about — a line or two about the business, shown on the panel's opening screen.";

const vatio: VatioSdk = {
  async config(): Promise<RemoteConfig> {
    return { theme: { accent: "#4f46e5" }, agent: { name: "Dev Agent", avatar_url: null, about: DEV_ABOUT }, locale: null };
  },
  async chat({ replyStyle }) {
    return new FakeSession(replyStyle);
  },
  resumable(_key: SessionKey) {
    return false;
  },
  reset(_key: SessionKey) {},
  async conversations(_key): Promise<ConversationEntry[]> {
    return [
      { chatId: "dev-chat-0", title: "An earlier conversation", updatedAt: new Date(Date.now() - 3_600_000).toISOString(), preview: "Thanks, that fixed it!" }
    ];
  }
};

const config: AppConfig = {
  workspace: "dev",
  token: "vatpub_dev",
  baseUrl: "http://localhost",
  sessionScope: null,
  inline: false,
  subtitle: null,
  initialVisitorToken: null,
  title: null,
  about: null,
  greeting: "Hi! What can I help with?",
  locale: "en",
  suggestions: ["Pricing", "Book a demo", "Talk to a human"],
  // `?reply-style=paced` shows what a paced workspace's visitors see.
  replyStyle: replyStyleFrom(new URLSearchParams(location.search).get("reply-style"))
};

const root = document.getElementById("root");
if (root) {
  // Same mounting path as start.ts (mountShadowWidget), so the dev harness
  // is styled and themed identically to production -- only the config and
  // the SDK are fake here.
  mountShadowWidget({
    container: root,
    theme: { accent: null, accentInk: null, surface: null, ink: null, muted: null, line: null, radius: "16px", font: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' },
    remoteAccent: "#4f46e5",
    scheme: "auto",
      position: "right",
    lang: "en",
    app: {
      vatio,
      config,
      remote: { theme: { accent: "#4f46e5" }, agent: { name: "Dev Agent", avatar_url: null, about: DEV_ABOUT }, locale: null },
      onReady: () => {}
    }
  });
}
