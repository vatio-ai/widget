import { Options } from "./Turn";
import type { ChatButton } from "../lib/sdk";

// The greeting, and under it the workspace's suggestions as its options: the
// same chips a reply's options are, tapped the same way (useVatioChat#tap).
// A suggestion has no id, so its tap is the visitor saying it.
export function Intro({
  name,
  avatarUrl,
  greeting,
  suggestions,
  onTap
}: {
  name: string;
  avatarUrl: string | null;
  greeting: string | null;
  suggestions: string[];
  onTap: (button: ChatButton) => void;
}) {
  const buttons: ChatButton[] = suggestions.map((title) => ({ type: "reply", title }));
  return (
    <div id="intro">
      {avatarUrl ? (
        <img className="avatar big" src={avatarUrl} alt="" />
      ) : (
        <span className="avatar big" aria-hidden="true">
          {name.slice(0, 1)}
        </span>
      )}
      <div className="who">{name}</div>
      {greeting ? <div className="greet">{greeting}</div> : null}
      {buttons.length ? <Options id="chips" className="chips" buttons={buttons} live onTap={onTap} /> : null}
    </div>
  );
}
