import type { FeedbackRating, VisitorFeedback } from "./feedback";

// The shape of the Vatio SDK contract, as this app uses it (../../../sdk,
// published as `@vatio-ai/sdk` and bundled into widget.js -- see README.md).
//
// Still a hand-written view of the SDK rather than its own exported types,
// even now that the import is static: what this file declares is the subset
// the widget depends on, so a change to the SDK that this app does not use
// is not a change to anything here. It is also what src/dev-main.tsx's fake
// implements, which is how the dev server runs with no backend at all.
export interface ChatAttachment {
  filename: string;
  content_type?: string;
  kind: "image" | "audio" | "video" | "file";
  url: string | null;
}

// What the reply puts under its text: a link ("url"), or an option a tool
// returned ("reply"), which a tap sends with its id. Still named in
// `content` too; absent from a server that does not send buttons.
export interface ChatButton {
  type: "url" | "reply" | string;
  title: string;
  url?: string;
  id?: string;
  description?: string;
}

// A card the reply shows, side by side with the others: its picture, title,
// text and one button. Its title is still a line of `content`.
export interface ChatCard {
  title: string;
  text?: string | null;
  image?: string | null;
  button?: ChatButton | null;
}

export interface ChatMessage {
  id?: number;
  role: "user" | "assistant";
  content: string;
  attachments?: ChatAttachment[];
  // `content` is only a stand-in ("Image", "Audio") for a file-only message.
  content_is_media_label?: boolean;
  buttons?: ChatButton[];
  cards?: ChatCard[];
  // On the visitor's own message that was a tap: the option's id.
  button_id?: string | null;
  // A card the visitor confirms with a tap, under the reply that asked.
  confirmation?: ChatConfirmation;
}

// What a tool waits on before it is called: the visitor's own tap on
// Confirm (a tool with `approval: {by: contact}`). `message` is what the
// business answered once it was done.
export interface ChatConfirmation {
  id: string;
  status: "pending" | "confirming" | "confirmed" | "failed" | "cancelled" | "expired" | string;
  text: string;
  expires_at: string | null;
  answered_at: string | null;
  message: string | null;
}

// A message that changed after it was sent: a voice note's transcript, or a
// card that was answered (SDK 3.8.0 and later pass `confirmation` on).
export interface MessageUpdate {
  id: number;
  content: string;
  content_is_media_label: boolean;
  confirmation?: ChatConfirmation;
}

export interface ConversationEntry {
  chatId: string | number;
  title: string | null;
  updatedAt: string | null;
  preview: string | null;
}

export type ChatStatus = "connected" | "reconnecting";

// The two the widget renders. The SDK's third, "instant", is for a program
// polling for a finished answer, not for somebody reading.
export type ReplyStyle = "stream" | "paced";

export interface ChatSession {
  chatId: string | number;
  chatToken?: string;
  environment: string;
  on(event: "message", handler: (message: ChatMessage) => void): void;
  on(event: "typing", handler: (isTyping: boolean) => void): void;
  on(event: "status", handler: (status: ChatStatus) => void): void;
  on(event: "error", handler: (error: { message?: string } | null) => void): void;
  on(event: "feedback", handler: (feedback: VisitorFeedback | null) => void): void;
  on(event: "update", handler: (update: MessageUpdate) => void): void;
  rate(rating: FeedbackRating, options?: { comment?: string }): Promise<VisitorFeedback | null>;
  dismissFeedback(): Promise<VisitorFeedback | null>;
  // SDK 3.8.0 and later; useVatioChat calls the endpoint itself before that.
  answerConfirmation?(id: string, answer: "confirm" | "cancel"): Promise<ChatConfirmation>;
  history(): Promise<ChatMessage[]>;
  send(text: string, options?: { files?: File[] }): Promise<{ message?: ChatMessage } | void>;
  // SDK 3.10.0 and later; useVatioChat makes the request itself before that.
  tap?(button: ChatButton): Promise<{ message?: ChatMessage } | void>;
  close(): void;
}

export interface SessionKey {
  workspace: string;
  baseUrl: string;
  scope: string | null;
  visitorToken: string | null;
}

// What /config serves. Everything outside `agent` is a *default* the host
// page may still override with the matching `data-*` attribute — the snippet
// is two attributes because it no longer has to repeat the workspace's answer,
// not because it lost the ability to disagree with it.
//
// Every field past `accent` is optional on purpose: an older platform does not
// send them, and a workspace that has not set one leaves it out rather than
// sending null. Absent means "the page decides", which is what the widget did
// before any of this existed.
// snake_case, because that is what this API speaks (`avatar_url` next door).
// The camelCase equivalents live on ThemeConfig, which is the widget's own
// shape rather than the wire's.
export interface RemoteTheme {
  accent: string | null;
  accent_ink?: string | null;
  surface?: string | null;
  ink?: string | null;
  muted?: string | null;
  line?: string | null;
  radius?: string | null;
  font?: string | null;
}

export interface RemoteUi {
  position?: string | null;
  scheme?: string | null;
  reply_style?: string | null;
  title?: string | null;
  greeting?: string | null;
  suggestions?: string[] | null;
}

export interface RemoteConfig {
  theme: RemoteTheme;
  ui?: RemoteUi | null;
  agent: { name: string | null; avatar_url: string | null; about: string | null } | null;
  locale: string | null;
}

export interface VatioSdk {
  config(args: { workspace: string; token: string; baseUrl: string }): Promise<RemoteConfig>;
  chat(args: {
    workspace: string;
    token: string;
    baseUrl: string;
    scope: string | null;
    visitorToken: string | null;
    conversation: ConversationEntry | null;
    replyStyle: ReplyStyle;
    widget: boolean;
  }): Promise<ChatSession>;
  resumable(key: SessionKey): boolean;
  reset(key: SessionKey): void;
  conversations?(key: SessionKey & { token: string }): Promise<ConversationEntry[]>;
  // One of them by id (SDK 3.8.0). Optional: the npm widget runs on whichever
  // SDK the app installed, and an older one is asked for the list instead.
  conversation?(key: SessionKey & { token: string; conversationId: string | number }): Promise<ConversationEntry>;
}
