import React from "react";
import { BookOpen, Trash2 } from "lucide-react";
import { formatDateTime, formatTime } from "../lib.js";

function formatAmount(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value === 1) return "";
  return `×${Number.isInteger(value) ? value : value.toFixed(1).replace(".", ",")}`;
}

export default function ActivityRow({
  activity,
  habits = [],
  emotions = [],
  notes = [],
  tags = [],
  onDelete,
  compact = false,
  showDate = false,
}) {
  const habit = activity.habitId ? habits.find((item) => item.id === activity.habitId) : null;
  const emotion = activity.emotionId ? emotions.find((item) => item.id === activity.emotionId) : null;
  const note = activity.noteId ? notes.find((item) => item.id === activity.noteId) : null;

  let icon;
  let title;
  let kind = "neutral";
  if (habit) {
    icon = habit.emoji;
    title = habit.name;
    kind = habit.isGood ? "good" : "bad";
  } else if (emotion) {
    icon = emotion.emoji;
    title = emotion.name;
    kind = "emotion";
  } else if (note) {
    icon = <BookOpen size={18} aria-hidden="true" />;
    title = "Notiz";
    kind = "note";
  } else {
    icon = "•";
    title = "Eintrag";
  }

  const tagList = (activity.tagIds || [])
    .map((id) => tags.find((tag) => tag.id === id))
    .filter(Boolean);

  return (
    <li className="tl-item">
      <span className={`tl-icon ${kind}`} aria-hidden="true">
        {icon}
      </span>
      <div className="tl-main">
        <div className="tl-title">
          {title}
          {habit && formatAmount(activity.amount) ? (
            <span className="tl-amount">{formatAmount(activity.amount)}</span>
          ) : null}
        </div>
        {note?.content ? (
          <p className={`tl-sub ${compact ? "clamp" : "full"}`}>{note.content}</p>
        ) : null}
        <div className="tl-meta">
          <span className="tl-time">
            {showDate ? formatDateTime(activity.createdAt) : formatTime(activity.createdAt)}
          </span>
          {habit ? (
            <span className={`badge ${habit.isGood ? "good" : "bad"}`}>
              {habit.isGood ? "Gut" : "Ungut"}
            </span>
          ) : null}
          {emotion ? <span className="badge neutral">Stimmung</span> : null}
          {tagList.map((tag) => (
            <span className="mini-tag" key={tag.id}>
              <i style={{ background: tag.color }} />
              {tag.name}
            </span>
          ))}
        </div>
      </div>
      {onDelete ? (
        <button
          type="button"
          className="icon-btn danger tl-del"
          aria-label={`${title} löschen`}
          onClick={() => onDelete(activity)}
        >
          <Trash2 size={17} />
        </button>
      ) : null}
    </li>
  );
}
