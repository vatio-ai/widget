import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatAttachment, ChatButton, ChatCard, ChatConfirmation, ChatMessage, ChatSession, ChatStatus, ConversationEntry, ReplyStyle, SessionKey, VatioSdk } from "../lib/sdk";
import { kindOf } from "../lib/files";
import { cardsOf, replyButtons, urlButtons, withoutButtonLinks, withoutTitleLines } from "../lib/buttons";
import type { FeedbackRating, VisitorFeedback } from "../lib/feedback";
import type { Copy } from "../lib/copy";

export interface TurnAttachment {
  kind: "image" | "audio" | "video" | "file";
  filename: string;
  // A local object URL while the upload is pending, the stored file's after.
  url: string | null;
}

export interface Turn {
  id: number;
  role: "user" | "assistant";
  text: string;
  pending?: boolean;
  failed?: boolean;
  streaming?: boolean;
  // The server's id, so a later `update` (a voice note's transcript) finds it.
  messageId?: number;
  attachments?: TurnAttachment[];
  // `text` is a stand-in ("Image", "Audio") the bubble should not print.
  mediaLabel?: boolean;
  // Kept for a retry of a message that failed to send.
  files?: File[];
  // Links the agent's answer sends as buttons, drawn under it; `text` no
  // longer has them.
  buttons?: ChatButton[];
  // The options it offers to tap, and the cards it shows: drawn under it,
  // and `text` no longer has their lines.
  options?: ChatButton[];
  cards?: ChatCard[];
  // On the visitor's own turn that was a tap: the option's id.
  buttonId?: string;
  // A card the visitor confirms with a tap, and their tap while it is out.
  confirmation?: ChatConfirmation;
  answering?: "confirm" | "cancel";
}

function fromServer(attachments: ChatAttachment[] | undefined): TurnAttachment[] | undefined {
  if (!attachments || !attachments.length) return undefined;
  return attachments.map((attachment) => ({ kind: attachment.kind, filename: attachment.filename, url: attachment.url }));
}

// Codes the SDK and the server use for a file they will not take. None of
// them is worth a retry: the same file fails the same way.
const FILE_ERRORS: Record<string, keyof Pick<Copy, "fileTooLarge" | "tooManyFiles" | "fileUnsupported">> = {
  file_too_large: "fileTooLarge",
  too_many_files: "tooManyFiles",
  unsupported_file_type: "fileUnsupported"
};

export interface UseVatioChatArgs {
  vatio: VatioSdk;
  workspace: string;
  token: string;
  baseUrl: string;
  sessionScope: string | null;
  initialVisitorToken: string | null;
  replyStyle: ReplyStyle;
  copy: Copy;
  onChatEvent: (detail: { chatId: string | number; workspace: string; environment: string; settled: boolean }) => void;
}

let nextId = 1;

// The painter chases a target string rather than animating a fixed one --
// ported from openAssistant/feed/close/frame/settle in public/vatio-widget.js.
// Only one turn paints at a time: a new answer settles whatever came before
// it first (see start()/submit() calling through addAssistant equivalents).
function paintRate(behindChars: number): number {
  return Math.max(170, Math.min(900, behindChars / 0.4));
}

export function useVatioChat(args: UseVatioChatArgs) {
  const { vatio, workspace, token, baseUrl, sessionScope, replyStyle, copy, onChatEvent } = args;

  const [visitorToken, setVisitorToken] = useState(args.initialVisitorToken);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [typing, setTyping] = useState(false);
  const [status, setStatusState] = useState<{ text: string; busy: boolean }>({ text: "", busy: false });
  const [conversations, setConversations] = useState<ConversationEntry[]>([]);
  const [browsing, setBrowsing] = useState(false);
  const [chatId, setChatId] = useState<string | number | null>(null);
  const [connected, setConnected] = useState(false);
  const [feedback, setFeedback] = useState<VisitorFeedback | null>(null);
  const [starting, setStarting] = useState(false);

  const chatRef = useRef<ChatSession | null>(null);
  const startingRef = useRef<Promise<ChatSession | void> | null>(null);
  const announcedRef = useRef(false);
  const paintRaf = useRef(0);
  const activePaint = useRef<{ turnId: number; target: string } | null>(null);

  // config.visitorToken can change under us (see identify()), so every call
  // that touches stored state reads it fresh via this ref rather than
  // closing over a stale value.
  const sessionKeyRef = useRef<SessionKey>({ workspace, baseUrl, scope: sessionScope, visitorToken });
  sessionKeyRef.current = { workspace, baseUrl, scope: sessionScope, visitorToken };

  const setStatus = useCallback((text: string, busy: boolean) => setStatusState({ text, busy }), []);

  const settlePainting = useCallback((turnId: number, finalText: string) => {
    cancelAnimationFrame(paintRaf.current);
    paintRaf.current = 0;
    activePaint.current = null;
    setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, text: finalText, streaming: false } : t)));
  }, []);

  // Also what the composer's Stop button does: finishes whatever is being
  // written at once, dropping the caret.
  const stopPainting = useCallback(() => {
    if (!activePaint.current) return;
    const { turnId, target } = activePaint.current;
    settlePainting(turnId, target);
  }, [settlePainting]);

  const paint = useCallback((turnId: number, target: string) => {
    activePaint.current = { turnId, target };
    let shown = 0;
    let last = 0;

    const frame = (now: number) => {
      if (!last) last = now;
      const elapsed = (now - last) / 1000;
      last = now;

      const behind = target.length - shown;
      const rate = paintRate(behind);
      shown = Math.min(target.length, shown + Math.max(1, Math.round(rate * elapsed)));
      setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, text: target.slice(0, shown) } : t)));

      if (shown < target.length) paintRaf.current = requestAnimationFrame(frame);
      else settlePainting(turnId, target);
    };

    paintRaf.current = requestAnimationFrame(frame);
  }, [settlePainting]);

  const addUser = useCallback((text: string, extra: Partial<Turn> = {}): number => {
    const id = nextId++;
    setTurns((prev) => [...prev, { id, role: "user", text, ...extra }]);
    return id;
  }, []);

  const addAssistant = useCallback((message: ChatMessage, animate: boolean) => {
    const id = nextId++;
    const reducedMotion = typeof window !== "undefined" && window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const buttons = urlButtons(message.buttons);
    const options = replyButtons(message.buttons);
    const cards = cardsOf(message.cards);
    const content = String(message.content == null ? "" : message.content);
    const linked = buttons.length ? withoutButtonLinks(content, buttons) : content;
    const value = withoutTitleLines(linked, [...options, ...cards].map((entry) => entry.title));
    const extra: Partial<Turn> = buttons.length ? { buttons } : {};
    if (options.length) extra.options = options;
    if (cards.length) extra.cards = cards;
    if (message.id) extra.messageId = message.id;
    if (message.confirmation) extra.confirmation = message.confirmation;

    if (!animate || reducedMotion || value.length < 2) {
      setTurns((prev) => [...prev, { id, role: "assistant", text: value, ...extra }]);
      return;
    }

    setTurns((prev) => [...prev, { id, role: "assistant", text: "", streaming: true, ...extra }]);
    paint(id, value);
  }, [paint]);

  const detach = useCallback(() => {
    cancelAnimationFrame(paintRaf.current);
    paintRaf.current = 0;
    activePaint.current = null;
    if (chatRef.current) {
      try {
        chatRef.current.close();
      } catch {
        /* already gone */
      }
    }
    chatRef.current = null;
    startingRef.current = null;
    announcedRef.current = false;
    setFeedback(null);
    setChatId(null);
    setConnected(false);
    setStarting(false);
    setTurns([]);
    setTyping(false);
    setStatus("", false);
  }, [setStatus]);

  const refreshThreads = useCallback(() => {
    if (typeof vatio.conversations !== "function") return Promise.resolve();
    return vatio
      .conversations({ ...sessionKeyRef.current, token })
      .then((list) => setConversations(list))
      // A list that would not load is not worth a message over a
      // conversation that works: the way back just stays hidden.
      .catch(() => {});
  }, [vatio, token]);

  const start = useCallback((conversation?: ConversationEntry | null): Promise<ChatSession | void> => {
    if (chatRef.current || startingRef.current) return startingRef.current ?? Promise.resolve();

    setStatus(copy.connecting, true);
    setStarting(true);
    const promise = vatio
      .chat({
        workspace,
        token,
        baseUrl,
        scope: sessionScope,
        visitorToken: sessionKeyRef.current.visitorToken,
        conversation: conversation ?? null,
        replyStyle,
        widget: true
      })
      .then((session) => {
        // Detached while it was starting -- another conversation was opened,
        // or the visitor signed in as someone else: not the one on screen.
        if (startingRef.current !== promise) {
          try {
            session.close();
          } catch {
            /* already gone */
          }
          return;
        }
        chatRef.current = session;
        startingRef.current = null;
        setStarting(false);
        setChatId(session.chatId);
        setConnected(true);
        setStatus("", false);

        onChatEvent({ chatId: session.chatId, workspace, environment: session.environment, settled: false });

        session.on("message", (message) => {
          if (message.role === "user") return;
          // A paced bubble lands whole, the way a text does, and takes the
          // dots down with it: the server raises them again before the next
          // one, and lowers them for good after the last.
          if (replyStyle === "paced") {
            setTyping(false);
            addAssistant(message, false);
          } else addAssistant(message, true);
        });
        session.on("typing", (isTyping) => setTyping(isTyping));
        session.on("status", (state: ChatStatus) => {
          if (state === "reconnecting") setStatus(copy.reconnecting, true);
          else if (state === "connected") setStatus("", false);
        });
        session.on("error", (error) => setStatus(error && error.message ? error.message : copy.failed, false));

        // Pushed when Vatio offers it, and fetched by the SDK on connect for a
        // conversation that was resumed. Null once the moment has passed.
        session.on("feedback", (next) => {
          if (chatRef.current !== session) return;
          setFeedback(next?.dismissed ? null : next);
        });
        // A voice note arrives as "Audio" and its transcript a few seconds
        // later, for the message with that id; a card, when it was answered.
        session.on("update", (update) => {
          if (chatRef.current !== session) return;
          setTurns((prev) => prev.map((t) => {
            if (t.messageId !== update.id) return t;
            if (update.confirmation) return { ...t, confirmation: update.confirmation };
            return { ...t, text: update.content, mediaLabel: update.content_is_media_label };
          }));
        });
        void refreshThreads();

        return session.history().then((messages) => {
          if (!messages.length) return;
          // A resumed conversation replaces the empty state with what was
          // actually said, replayed at once -- nobody wants to watch
          // yesterday's answers being written out again.
          messages.forEach((message) => {
            if (message.role === "user") {
              addUser(message.content, {
                messageId: message.id,
                attachments: fromServer(message.attachments),
                mediaLabel: message.content_is_media_label,
                buttonId: message.button_id || undefined
              });
            } else addAssistant(message, false);
          });
        });
      })
      .catch((error) => {
        if (startingRef.current !== promise) return;
        startingRef.current = null;
        setStarting(false);
        setStatus(error && error.message ? error.message : copy.cannotStart, false);
      });

    startingRef.current = promise;
    return promise;
  }, [vatio, workspace, token, baseUrl, sessionScope, replyStyle, copy, addAssistant, addUser, onChatEvent, refreshThreads, setStatus]);

  const submit = useCallback((text: string, files: File[] = []) => {
    setFeedback((current) => current?.rating ? current : null);
    // Drawn from the files themselves until the server says where it kept
    // them, so a photo is on screen the moment it is sent.
    const local = files.map((file) => ({
      kind: kindOf(file),
      filename: file.name,
      url: kindOf(file) === "file" ? null : URL.createObjectURL(file)
    }));
    const turnId = addUser(text, {
      pending: true,
      attachments: local.length ? local : undefined,
      mediaLabel: !text.trim() && files.length > 0,
      files: files.length ? files : undefined
    });

    Promise.resolve(start())
      .then(() => {
        if (!chatRef.current) throw new Error("chat unavailable");
        return chatRef.current.send(text, files.length ? { files } : undefined);
      })
      .then((result) => {
        const stored = result && result.message;
        setTurns((prev) => prev.map((t) => {
          if (t.id !== turnId) return t;
          if (!stored) return { ...t, pending: false };
          local.forEach((attachment) => attachment.url && URL.revokeObjectURL(attachment.url));
          return {
            ...t,
            pending: false,
            files: undefined,
            messageId: stored.id,
            text: stored.content,
            attachments: fromServer(stored.attachments) || t.attachments,
            mediaLabel: stored.content_is_media_label
          };
        }));
        if (!announcedRef.current && chatRef.current) {
          announcedRef.current = true;
          onChatEvent({ chatId: chatRef.current.chatId, workspace, environment: chatRef.current.environment, settled: true });
          void refreshThreads();
        }
      })
      .catch((error) => {
        const fileError = FILE_ERRORS[(error && error.code) || ""];
        if (fileError) {
          // Refused, not lost: the same file would fail again, so there is
          // nothing to retry. Say why and take the bubble back.
          setTurns((prev) => prev.filter((t) => t.id !== turnId));
          setStatus(copy[fileError], false);
          return;
        }
        setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, pending: false, failed: true } : t)));
        setStatus(copy.retry, false);
      });
  }, [addUser, start, onChatEvent, workspace, refreshThreads, setStatus, copy]);

  // A tap on an option under a reply, or on a card's: the visitor says its
  // title, and the agent gets its id. One with no id (a suggestion under the
  // greeting) is the visitor saying its title, as if they had typed it.
  const tap = useCallback((button: ChatButton) => {
    if (!button.id) {
      submit(button.title);
      return;
    }
    setFeedback((current) => current?.rating ? current : null);
    const turnId = addUser(button.title, { pending: true, buttonId: button.id });

    Promise.resolve(start())
      .then(() => {
        const session = chatRef.current;
        if (!session) throw new Error("chat unavailable");
        return typeof session.tap === "function" ? session.tap(button) : tapDirectly(sessionKeyRef.current, session, button.id!);
      })
      .then((result) => {
        const stored = result && result.message;
        setTurns((prev) => prev.map((t) => {
          if (t.id !== turnId) return t;
          return stored ? { ...t, pending: false, messageId: stored.id, text: stored.content } : { ...t, pending: false };
        }));
      })
      .catch((error) => {
        if (error && error.code === "unknown_button") {
          setTurns((prev) => prev.filter((t) => t.id !== turnId));
          setStatus(copy.optionGone, false);
          return;
        }
        setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, pending: false, failed: true } : t)));
        setStatus(copy.retry, false);
      });
  }, [addUser, start, submit, setStatus, copy]);

  const retry = useCallback((turnId: number, text: string, files: File[] = []) => {
    const failed = turns.find((t) => t.id === turnId);
    setTurns((prev) => prev.filter((t) => t.id !== turnId));
    setStatus("", false);
    if (failed?.buttonId) tap({ type: "reply", id: failed.buttonId, title: failed.text });
    else submit(text, files);
  }, [turns, submit, tap, setStatus]);

  const restart = useCallback(() => {
    detach();
    vatio.reset(sessionKeyRef.current);
    setBrowsing(false);
    void start();
  }, [detach, vatio, start]);

  const openConversation = useCallback((entry: ConversationEntry) => {
    if (chatRef.current && String(chatRef.current.chatId) === String(entry.chatId)) {
      setBrowsing(false);
      return;
    }
    detach();
    setBrowsing(false);
    void start(entry);
  }, [detach, start]);

  // The same from nothing but an id: open() from the host page, with the
  // conversation a notification named. The server hands it over only if it
  // is this visitor's; when it is not, they land on their list rather than
  // on an error. The latest call wins.
  const openSeq = useRef(0);
  const openConversationById = useCallback((conversationId: string | number) => {
    if (chatRef.current && String(chatRef.current.chatId) === String(conversationId)) {
      setBrowsing(false);
      return;
    }
    const seq = ++openSeq.current;
    detach();
    setBrowsing(false);
    setStatus(copy.connecting, true);

    const key = { ...sessionKeyRef.current, token };
    const lookup: Promise<ConversationEntry | null> = typeof vatio.conversation === "function"
      ? vatio.conversation({ ...key, conversationId })
      : typeof vatio.conversations === "function"
        ? vatio.conversations(key).then((list) => list.find((entry) => String(entry.chatId) === String(conversationId)) ?? null)
        : Promise.resolve(null);

    lookup
      .catch(() => null)
      .then((entry) => {
        if (seq !== openSeq.current || chatRef.current || startingRef.current) return;
        if (entry) {
          void start(entry);
          return;
        }
        setStatus("", false);
        setBrowsing(true);
        void refreshThreads();
      });
  }, [vatio, token, detach, start, refreshThreads, setStatus, copy]);

  // Signing in mid-conversation does not throw the conversation away. This
  // detaches and starts again, but `start()` reloads history from the server
  // and the SDK carries the anonymous chat over to the identity it just
  // gained — so what comes back is the same conversation, now with a name on
  // it. The one case that really does begin again is signing in as somebody
  // else, and there the server refuses to hand over the old chat.
  const identify = useCallback((visitorTokenValue: string | null | undefined) => {
    const next = visitorTokenValue == null || visitorTokenValue === "" ? null : String(visitorTokenValue);
    if (next === sessionKeyRef.current.visitorToken) return;

    const wasLive = Boolean(chatRef.current || startingRef.current);
    // Updated synchronously, not just via setState: start() (called
    // synchronously below when wasLive) must see `next` immediately rather
    // than waiting for a re-render.
    sessionKeyRef.current = { ...sessionKeyRef.current, visitorToken: next };
    setVisitorToken(next);
    detach();
    setConversations([]);
    setBrowsing(false);
    if (wasLive) start();
  }, [detach, start]);

  useEffect(() => () => {
    cancelAnimationFrame(paintRaf.current);
    if (chatRef.current) {
      try {
        chatRef.current.close();
      } catch {
        /* unmounting */
      }
    }
    chatRef.current = null;
  }, []);

  const submitFeedback = useCallback(async (body: { rating?: FeedbackRating; comment?: string; dismiss?: boolean }) => {
    const session = chatRef.current;
    if (!session) throw new Error("chat unavailable");
    const next = body.dismiss
      ? await session.dismissFeedback()
      : await session.rate(body.rating!, body.comment === undefined ? {} : { comment: body.comment });
    if (chatRef.current !== session) return;
    setFeedback(next?.dismissed ? null : next);
  }, []);

  // The visitor's tap on a card. The answer comes back once the business did
  // it (or not), and the agent's reply about it arrives as a message.
  const answerConfirmation = useCallback(async (turnId: number, answer: "confirm" | "cancel") => {
    const session = chatRef.current;
    const turn = turns.find((t) => t.id === turnId);
    const card = turn?.confirmation;
    if (!session || !card || turn?.answering) return;

    const mark = (patch: Partial<Turn>) => setTurns((prev) => prev.map((t) => (t.id === turnId ? { ...t, ...patch } : t)));
    mark({ answering: answer });
    try {
      const next = typeof session.answerConfirmation === "function"
        ? await session.answerConfirmation(card.id, answer)
        : await answerDirectly(sessionKeyRef.current, session, card.id, answer);
      if (chatRef.current !== session) return;
      mark({ answering: undefined, confirmation: next });
    } catch (error) {
      if (chatRef.current !== session) return;
      mark({ answering: undefined });
      setStatus(error instanceof Error && error.message ? error.message : copy.failed, false);
    }
  }, [turns, setStatus, copy]);

  const painting = turns.some((t) => t.streaming);

  return {
    turns,
    feedback,
    submitFeedback,
    answerConfirmation,
    typing,
    status,
    conversations,
    browsing,
    setBrowsing,
    chatId,
    connected,
    starting,
    painting,
    stopPainting,
    start,
    submit,
    tap,
    retry,
    restart,
    openConversation,
    openConversationById,
    refreshThreads,
    identify,
    resumable: () => vatio.resumable(sessionKeyRef.current),
    sessionKey: () => sessionKeyRef.current
  };
}

// The same request SDK 3.10.0's tap() makes, for an SDK before it. An option
// the conversation no longer offers comes back as "unknown_button".
async function tapDirectly(key: SessionKey, session: ChatSession, id: string): Promise<{ message?: ChatMessage }> {
  const url = `${key.baseUrl}/api/visitor/v1/${encodeURIComponent(key.workspace)}/chats/${encodeURIComponent(String(session.chatId))}/messages`;
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.chatToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ button_id: id })
  });
  const body: { message?: ChatMessage; error?: string; error_description?: string } = await response.json().catch(() => ({}));
  if (response.ok) return body;
  throw Object.assign(new Error(body.error_description || `HTTP ${response.status}`), { code: body.error });
}

// The same request SDK 3.8.0's answerConfirmation() makes, for an SDK before
// it. A card already answered or lapsed comes back as it is (409).
async function answerDirectly(key: SessionKey, session: ChatSession, id: string, answer: "confirm" | "cancel"): Promise<ChatConfirmation> {
  const url = `${key.baseUrl}/api/visitor/v1/${encodeURIComponent(key.workspace)}/chats/${encodeURIComponent(String(session.chatId))}` +
    `/confirmations/${encodeURIComponent(id)}`;
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.chatToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ answer })
  });
  const body: { confirmation?: ChatConfirmation; error_description?: string } = await response.json().catch(() => ({}));
  if (body.confirmation) return body.confirmation;
  throw new Error(body.error_description || `HTTP ${response.status}`);
}
