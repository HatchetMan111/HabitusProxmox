import React, { useState } from "react";

export const EMOJI_PRESETS = [
  "💧",
  "🏃",
  "📚",
  "🧘",
  "🥗",
  "😴",
  "🚶",
  "💪",
  "🎨",
  "✍️",
  "🎸",
  "🌱",
  "☀️",
  "🚭",
  "🛌",
  "📱",
  "🍬",
  "🍺",
  "🎮",
  "☕",
  "🧹",
  "🙏",
];

export default function HabitForm({ initial, onSubmit, onCancel }) {
  const [name, setName] = useState(initial?.name || "");
  const [emoji, setEmoji] = useState(initial?.emoji || "✨");
  const [isGood, setIsGood] = useState(initial ? Boolean(initial.isGood) : true);
  const [impact, setImpact] = useState(initial?.impact || 1);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Bitte gib der Gewohnheit einen Namen.");
      return;
    }
    setError("");
    setBusy(true);
    const ok = await onSubmit({
      name: trimmed,
      emoji: (emoji || "✨").trim().slice(0, 8) || "✨",
      isGood,
      impact: Number(impact),
    });
    setBusy(false);
    if (!ok) setError("Speichern hat nicht geklappt. Bitte versuche es erneut.");
  }

  return (
    <form className="habit-form" onSubmit={handleSubmit} noValidate>
      <div className="field">
        <label className="field-label" htmlFor="habit-name">
          Name
        </label>
        <input
          id="habit-name"
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="z. B. 10 Minuten spazieren"
          maxLength={60}
          autoComplete="off"
          data-autofocus
        />
      </div>

      <div className="field">
        <span className="field-label">Symbol</span>
        <div className="emoji-row" role="group" aria-label="Symbol auswählen">
          {EMOJI_PRESETS.map((item) => (
            <button
              key={item}
              type="button"
              className="emoji-option"
              aria-label={`Symbol ${item}`}
              aria-pressed={emoji === item}
              onClick={() => setEmoji(item)}
            >
              {item}
            </button>
          ))}
        </div>
        <input
          className="input input-emoji"
          value={emoji}
          onChange={(event) => setEmoji(event.target.value.slice(0, 8))}
          placeholder="Eigenes Emoji"
          aria-label="Eigenes Emoji"
          maxLength={8}
          autoComplete="off"
        />
      </div>

      <div className="field">
        <span className="field-label">Art</span>
        <div className="segmented" role="group" aria-label="Art der Gewohnheit">
          <button type="button" aria-pressed={isGood} onClick={() => setIsGood(true)}>
            Gut für mich
          </button>
          <button type="button" aria-pressed={!isGood} onClick={() => setIsGood(false)}>
            Eher ungut
          </button>
        </div>
      </div>

      <div className="field">
        <span className="field-label">Wirkung auf deine Balance</span>
        <div className="segmented" role="group" aria-label="Wirkung der Gewohnheit">
          {[
            [1, "Leicht"],
            [2, "Mittel"],
            [3, "Stark"],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={Number(impact) === value}
              onClick={() => setImpact(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="field-hint">
          Gute Gewohnheiten heben deine Tagesbalance, ungute senken sie.
        </p>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn" disabled={busy}>
          {busy ? "Speichern…" : initial ? "Speichern" : "Gewohnheit anlegen"}
        </button>
      </div>
    </form>
  );
}
