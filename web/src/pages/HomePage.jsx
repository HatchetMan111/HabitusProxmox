import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, Flame, HeartPulse, Plus, Sparkles, Tag } from "lucide-react";
import { useApp } from "../store.jsx";
import { api } from "../api.js";
import {
  balanceLabel,
  balanceNote,
  dayKey,
  formatDateLong,
  formatTime,
  greetingForHour,
  summarizeActivities,
} from "../lib.js";
import { RingGauge } from "../components/Charts.jsx";

function todayCounts(activities) {
  const today = dayKey(new Date());
  const counts = {};
  for (const activity of activities) {
    if (dayKey(activity.createdAt) !== today) continue;
    const key = activity.habitId ? `h:${activity.habitId}` : activity.emotionId ? `e:${activity.emotionId}` : activity.noteId ? `n:${activity.noteId}` : null;
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

export default function HomePage() {
  const {
    profile,
    habits,
    emotions,
    notes,
    activities,
    tags,
    addHabitActivity,
    addEmotion,
    saveNote,
    deleteActivity,
    ensureTag,
    run,
  } = useApp();
  const [noteText, setNoteText] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [busyHabit, setBusyHabit] = useState(null);

  const today = dayKey(new Date());
  const counts = useMemo(() => todayCounts(activities), [activities]);
  const todayActivities = useMemo(
    () => activities.filter((a) => dayKey(a.createdAt) === today),
    [activities, today]
  );
  const summary = useMemo(() => summarizeActivities(todayActivities, Object.fromEntries(habits.map((h) => [h.id, h]))), [todayActivities, habits]);

  const goodHabits = habits.filter((h) => h.isGood);
  const badHabits = habits.filter((h) => !h.isGood);

  const goodDays = useMemo(() => {
    const set = new Set(activities.map((a) => dayKey(a.createdAt)).filter(Boolean));
    let streak = 0;
    const cursor = new Date();
    if (!set.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
    while (set.has(dayKey(cursor))) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }, [activities]);

  async function toggleHabit(habit) {
    if (busyHabit) return;
    const key = `h:${habit.id}`;
    const existing = todayActivities.find((a) => a.habitId === habit.id);
    setBusyHabit(habit.id);
    if (existing) {
      await run(() => api.deleteActivity(existing.id), `${habit.emoji} ${habit.name} entfernt`);
    } else {
      await addHabitActivity(habit);
      if (!habit.isGood) {
        // ungute Gewohnheit zählt als bewusster Eintrag
      }
    }
    setBusyHabit(null);
  }

  async function submitNote(event) {
    event.preventDefault();
    const content = noteText.trim();
    if (!content || savingNote) return;
    setSavingNote(true);
    const tagIds = [];
    const parts = tagInput
      .split(/[,;]/)
      .map((t) => t.trim().replace(/^#/, ""))
      .filter(Boolean);
    for (const name of parts) {
      const tag = await ensureTag(name);
      if (tag?.id) tagIds.push(tag.id);
    }
    const ok = await saveNote(content, tagIds);
    if (ok) {
      setNoteText("");
      setTagInput("");
    }
    setSavingNote(false);
  }

  return (
    <div className="page home-page">
      <header className="home-head">
        <div>
          <p className="eyebrow">{formatDateLong(new Date())}</p>
          <h1 className="display">
            {greetingForHour()}
            <br />
            <span className="soft">{profile?.name || "Gast"}, wie geht’s dir?</span>
          </h1>
        </div>
        <div className="home-streak" title="Tage in Folge mit mindestens einem Eintrag">
          <Flame size={20} aria-hidden="true" />
          <div>
            <strong>{goodDays}</strong>
            <span>{goodDays === 1 ? "Tag" : "Tage"} in Folge</span>
          </div>
        </div>
      </header>

      <section className="panel balance-panel" aria-labelledby="balance-title">
        <div className="balance-main">
          <RingGauge value={summary.balance} size={148} stroke={11} label="Balance" sublabel={balanceLabel(summary.balance)} />
          <div className="balance-copy">
            <p className="eyebrow" id="balance-title">
              Tagesbalance
            </p>
            <h2 className="serif">{balanceLabel(summary.balance)}</h2>
            <p className="muted">{balanceNote(summary.balance)}</p>
            <dl className="stat-strip">
              <div>
                <dt>
                  <HeartPulse size={15} aria-hidden="true" /> Gut
                </dt>
                <dd>{summary.goodScore}</dd>
              </div>
              <div>
                <dt>Ungut</dt>
                <dd>{summary.badScore}</dd>
              </div>
              <div>
                <dt>Stimmung</dt>
                <dd>{summary.emotionCount}</dd>
              </div>
              <div>
                <dt>Notizen</dt>
                <dd>{summary.noteCount}</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="mood-title">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              <Sparkles size={14} aria-hidden="true" /> Check-in
            </p>
            <h2 id="mood-title" className="serif">
              Wie fühlst du dich gerade?
            </h2>
          </div>
          <span className="pill-soft">Tippe zum Festhalten</span>
        </div>
        <div className="emoji-grid">
          {emotions.map((emotion) => {
            const used = counts[`e:${emotion.id}`] || 0;
            return (
              <button
                key={emotion.id}
                type="button"
                className={`mood-btn ${used ? "is-active" : ""}`}
                onClick={() => addEmotion(emotion)}
                aria-label={`${emotion.name} festhalten${used ? ` (heute ${used}×)` : ""}`}
              >
                <span className="mood-emoji" aria-hidden="true">
                  {emotion.emoji}
                </span>
                <span className="mood-name">{emotion.name}</span>
                {used ? <span className="mood-count">{used}</span> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section className="panel" aria-labelledby="good-title">
        <div className="section-head">
          <div>
            <p className="eyebrow">Gewohnheiten</p>
            <h2 id="good-title" className="serif">
              Was tut dir heute gut?
            </h2>
          </div>
          <Link to="/gewohnheiten" className="text-link">
            Verwalten <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>

        {goodHabits.length ? (
          <div className="habit-grid">
            {goodHabits.map((habit) => {
              const used = counts[`h:${habit.id}`] || 0;
              return (
                <button
                  key={habit.id}
                  type="button"
                  className={`habit-card ${used ? "is-active" : ""}`}
                  onClick={() => toggleHabit(habit)}
                  aria-pressed={used > 0}
                  aria-label={`${habit.name} ${used ? `ablegen, heute ${used}×` : "als erledigt eintragen"}`}
                  disabled={busyHabit === habit.id}
                >
                  <span className="habit-emoji" aria-hidden="true">
                    {habit.emoji}
                  </span>
                  <span className="habit-name">{habit.name}</span>
                  <span className="habit-impact" aria-hidden="true">
                    {Array.from({ length: habit.impact }).map((_, i) => (
                      <i key={i} className="dot on" />
                    ))}
                  </span>
                  {used ? <span className="habit-check">{used}</span> : <Plus size={16} className="habit-plus" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="empty-hint">
            Noch keine Gewohnheiten. <Link to="/gewohnheiten">Lege deine erste an.</Link>
          </p>
        )}

        {badHabits.length ? (
          <>
            <h3 className="minor-title">Bewusst wahrnehmen</h3>
            <div className="habit-grid habit-grid-bad">
              {badHabits.map((habit) => {
                const used = counts[`h:${habit.id}`] || 0;
                return (
                  <button
                    key={habit.id}
                    type="button"
                    className={`habit-card bad ${used ? "is-active" : ""}`}
                    onClick={() => toggleHabit(habit)}
                    aria-pressed={used > 0}
                    aria-label={`${habit.name} ${used ? `ablegen, heute ${used}×` : "eintragen"}`}
                    disabled={busyHabit === habit.id}
                  >
                    <span className="habit-emoji" aria-hidden="true">
                      {habit.emoji}
                    </span>
                    <span className="habit-name">{habit.name}</span>
                    {used ? <span className="habit-check">{used}</span> : <Plus size={16} className="habit-plus" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </section>

      <div className="two-col">
        <section className="panel" aria-labelledby="note-title">
          <div className="section-head">
            <div>
              <p className="eyebrow">
                <BookOpen size={14} aria-hidden="true" /> Journal
              </p>
              <h2 id="note-title" className="serif">
                Kurzer Gedanke
              </h2>
            </div>
          </div>
          <form onSubmit={submitNote} className="note-form">
            <label className="sr-only" htmlFor="quick-note">
              Notiz
            </label>
            <textarea
              id="quick-note"
              className="input textarea"
              rows={3}
              maxLength={2000}
              placeholder="Was beschäftigt dich gerade? Was lief gut?"
              value={noteText}
              onChange={(event) => setNoteText(event.target.value)}
            />
            <div className="note-form-row">
              <div className="tag-input-wrap">
                <Tag size={15} aria-hidden="true" />
                <label className="sr-only" htmlFor="quick-note-tags">
                  Tags (kommagetrennt)
                </label>
                <input
                  id="quick-note-tags"
                  className="input input-tags"
                  placeholder="Tags, z. B. arbeit, ruhe"
                  value={tagInput}
                  onChange={(event) => setTagInput(event.target.value)}
                  maxLength={120}
                  autoComplete="off"
                />
              </div>
              <button type="submit" className="btn" disabled={!noteText.trim() || savingNote}>
                {savingNote ? "Speichert…" : "Festhalten"}
              </button>
            </div>
          </form>
        </section>

        <section className="panel" aria-labelledby="today-title">
          <div className="section-head">
            <div>
              <p className="eyebrow">Heute</p>
              <h2 id="today-title" className="serif">
                Dein Tag bisher
              </h2>
            </div>
            <Link to="/verlauf" className="text-link">
              Verlauf <ArrowRight size={15} aria-hidden="true" />
            </Link>
          </div>
          {todayActivities.length ? (
            <ul className="timeline compact-timeline">
              {todayActivities.slice(0, 5).map((activity) => {
                const habit = habits.find((h) => h.id === activity.habitId);
                const emotion = emotions.find((e) => e.id === activity.emotionId);
                const note = notes.find((n) => n.id === activity.noteId);
                const label = habit ? `${habit.emoji} ${habit.name}` : emotion ? `${emotion.emoji} ${emotion.name}` : note ? `📝 ${note.content}` : "Eintrag";
                return (
                  <li key={activity.id} className="mini-row">
                    <span className="mini-time">{formatTime(activity.createdAt)}</span>
                    <span className="mini-label">{label}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty-hint">Noch nichts eingetragen. Ein erster Check-in oben reicht für den Anfang.</p>
          )}
          {tags.length ? (
            <div className="tag-cloud" aria-label="Deine Tags">
              {tags.slice(0, 8).map((tag) => (
                <span key={tag.id} className="mini-tag">
                  <i style={{ background: tag.color }} />
                  {tag.name}
                </span>
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
