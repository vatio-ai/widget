import { useLayoutEffect, useRef } from "react";
import { renderMarkdown } from "../lib/markdown";
import { attachCodeCopyButtons } from "../lib/domCopyButton";
import { CopyButton } from "./CopyButton";
import { ConfirmationCard } from "./ConfirmationCard";
import { FileIcon } from "../lib/icons";
import type { Turn as TurnData, TurnAttachment } from "../hooks/useVatioChat";
import type { Copy } from "../lib/copy";
import type { ChatButton, ChatCard } from "../lib/sdk";

// `live`: nothing the visitor said comes after it, so its options still take
// a tap. Once they answer, by tapping or typing, they are what was offered.
export function Turn({ turn, copy, live, onRetry, onConfirm, onTap }: {
  turn: TurnData;
  copy: Copy;
  live?: boolean;
  onRetry: (turn: TurnData) => void;
  onConfirm?: (turn: TurnData, answer: "confirm" | "cancel") => void;
  onTap?: (button: ChatButton) => void;
}) {
  const isUser = turn.role === "user";
  const bodyRef = useRef<HTMLDivElement>(null);
  const html = isUser ? "" : renderMarkdown(turn.text) || "<p></p>";

  // Buttons go on once the text is final: while it is being written the
  // body is replaced every frame, and a copy button that flickers is worse
  // than one that arrives a second late.
  useLayoutEffect(() => {
    if (isUser || turn.streaming || !bodyRef.current) return;
    attachCodeCopyButtons(bodyRef.current, copy.copyText, copy.copied);
  }, [isUser, html, turn.streaming, copy]);

  if (isUser) {
    return (
      <div
        className={"turn user" + (turn.pending ? " pending" : "") + (turn.failed ? " failed" : "")}
        title={turn.failed ? copy.notDelivered : undefined}
        onClick={turn.failed ? () => onRetry(turn) : undefined}
      >
        {turn.attachments?.length ? (
          <div className="files">
            {turn.attachments.map((attachment, index) => <Attachment key={index} attachment={attachment} />)}
          </div>
        ) : null}
        {!turn.mediaLabel && turn.text ? <div className="bubble">{turn.text}</div> : null}
      </div>
    );
  }

  return (
    <div className="turn assistant">
      {turn.text.trim() || turn.streaming || (!turn.buttons?.length && !turn.confirmation && !turn.options?.length && !turn.cards?.length) ? (
        <div ref={bodyRef} className={"md" + (turn.streaming ? " streaming" : "")} dangerouslySetInnerHTML={{ __html: html }} />
      ) : null}
      {!turn.streaming && turn.buttons?.length ? (
        <div className="cta">
          {turn.buttons.map((button, index) => (
            <a key={index} className="cta-button" href={button.url} target="_blank" rel="noopener noreferrer nofollow">
              {button.title}
            </a>
          ))}
        </div>
      ) : null}
      {!turn.streaming && turn.cards?.length ? (
        <div className="cards" role="list">
          {turn.cards.map((card, index) => <Card key={index} card={card} live={live} onTap={onTap} />)}
        </div>
      ) : null}
      {!turn.streaming && turn.options?.length ? <Options buttons={turn.options} live={live} onTap={onTap} /> : null}
      {!turn.streaming && turn.confirmation ? (
        <ConfirmationCard confirmation={turn.confirmation} answering={turn.answering} copy={copy}
          onAnswer={(answer) => onConfirm?.(turn, answer)} />
      ) : null}
      {!turn.streaming && turn.text.trim() ? (
        <div className="tools">
          <CopyButton className="act" text={turn.text} copy={copy} />
        </div>
      ) : null}
    </div>
  );
}

// The options a reply offers, one chip each, and the suggestions under the
// greeting the same way (Intro). A tap says the option's title; while the
// reply is not the latest, they only show what was offered.
export function Options({ buttons, live, onTap, id, className = "options" }: {
  buttons: ChatButton[];
  live?: boolean;
  onTap?: (button: ChatButton) => void;
  id?: string;
  className?: string;
}) {
  return (
    <div id={id} className={className}>
      {buttons.map((button, index) => (
        <button key={button.id || `${index}:${button.title}`} type="button" disabled={!live || !onTap}
          title={button.description || undefined} onClick={() => onTap?.(button)}>
          {button.title}
          {button.description && className === "options" ? <small>{button.description}</small> : null}
        </button>
      ))}
    </div>
  );
}

// A card: its picture, title, text and button. A link opens in a new tab; an
// option is a tap, like the chips.
function Card({ card, live, onTap }: { card: ChatCard; live?: boolean; onTap?: (button: ChatButton) => void }) {
  const button = card.button;
  const link = button && button.type === "url" && /^https?:\/\//i.test(button.url || "") ? button : null;
  const option = button && button.type === "reply" && button.id ? button : null;
  return (
    <div className="card" role="listitem">
      {card.image ? <img src={card.image} alt="" loading="lazy" /> : null}
      <div className="card-body">
        <div className="card-title">{card.title}</div>
        {card.text ? <div className="card-text">{card.text}</div> : null}
      </div>
      {link ? (
        <a className="card-button" href={link.url} target="_blank" rel="noopener noreferrer nofollow">{link.title}</a>
      ) : option ? (
        <button className="card-button" type="button" disabled={!live || !onTap}
          onClick={() => onTap?.({ ...option, title: card.title })}>{option.title}</button>
      ) : null}
    </div>
  );
}

// A photo is shown, a voice note is a player, anything else is a link to the
// file. While a file-type attachment is still uploading it has no URL yet.
function Attachment({ attachment }: { attachment: TurnAttachment }) {
  const { kind, url, filename } = attachment;
  if (kind === "image" && url) {
    return (
      <a className="file-image" href={url} target="_blank" rel="noopener noreferrer">
        <img src={url} alt={filename} />
      </a>
    );
  }
  if (kind === "audio" && url) return <audio className="file-audio" controls preload="metadata" src={url} />;

  const label = (
    <>
      <FileIcon />
      <span>{filename}</span>
    </>
  );
  return url ? (
    <a className="file-link" href={url} target="_blank" rel="noopener noreferrer">{label}</a>
  ) : (
    <span className="file-link">{label}</span>
  );
}
