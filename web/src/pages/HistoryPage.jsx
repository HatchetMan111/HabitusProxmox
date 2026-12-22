import React, { useMemo, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Filter, History } from "lucide-react";
import { useApp } from "../store.jsx";
import { addDays, dayKey, dayLabel, formatDateLong, parseDayKey } from "../lib.js";
import ActivityRow from "../components/ActivityRow.jsx";
import { ConfirmDialog } from "../components/Modal.jsx";

const FILTERS = [
  { id: "all", label: "Alle" },
  { id: "good", label: "Gute Gewohnheiten" },
  { id: "bad", label: "Ungute Gewohnheiten" },
  { id: "emotion", label: "Stimmungen" },
  { id: "note", label: "Notizen" },
];

export default function HistoryPage() {
  const { activities, habits, emotions, notes, tags, deleteActivity } = useApp();
  const todayKey = dayKey(new Date());
  const [day, setDay] = useState(() => parseDayKey(todayKey));
  const [filter, setFilter] = useState("all");
  const [tagFilter, setTagFilter] = useState("");
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);

  const currentKey = dayKey(day);
  const habitMap = useMemo(() => Object.fromEntries(habits.map((h) => [h.id, h])), [habits]);

  const dayActivities = useMemo(
    () =>
      activities
        .filter((a) => dayKey(a.createdAt) === currentKey)
        .filter((a) => {
          if (filter === "good") return a.habitId && habitMap[a.habitId]?.isGood;
          if (filter === "bad") return a.habitId && habitMap[a.habitId] && !habitMap[a.habitId].isGood;
          if (filter === "emotion") return Boolean(a.emotionId);
          if (filter === "note") return Boolean(a.noteId);
          return true;
        })
        .filter((a) => !tagFilter || (a.tagIds || []).includes(tagFilter)),
    [activities, currentKey, filter, tagFilter, habitMap]
  );

  // Tage mit Einträgen für die 7-Tage-Schnellwahl rund um den gewählten Tag
  const week = useMemo(() => {
    const keys = new Set(activities.map((a) => dayKey(a.createdAt)));
    const base = day;
    const mondayOffset = (base.getDay() + 6) % 7;
    const start = addDays(base, -mondayOffset);
    return Array.from({ length: 7 }).map((_, i) => {
      const d = addDays(start, i);
      const key = dayKey(d);
      return { key, date: d, has: keys.has(key), isToday: key === todayKey, dayNum: d.getDate(), wd: new Intl.DateTimeFormat("de-DE", { weekday: "short" }).format(d) };
    });
  }, [activities, day, todayKey]);

  async function confirmDelete() {
    if (!pendingDelete) return;
    setBusy(true);
    await deleteActivity(pendingDelete.id);
    setBusy(false);
    setPendingDelete(null);
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <History size={14} aria-hidden="true" /> Rückblick
          </p>
          <h1 className="display">Verlauf</h1>
          <p className="lead">Jeder Eintrag erzählt ein Stück deines Tages.</p>
        </div>
      </header>

      <section className="panel day-nav-panel" aria-label="Tag auswählen">
        <div className="day-nav-top">
          <button type="button" className="icon-btn" onClick={() => setDay(addDays(day, -1))} aria-label="Vorheriger Tag">
            <ChevronLeft size={20} />
          </button>
          <div className="day-title">
            <strong>{dayLabel(currentKey, todayKey)}</strong>
            <span>{formatDateLong(day)}</span>
          </div>
          <button type="button" className="icon-btn" onClick={() => setDay(addDays(day, 1))} aria-label="Nächster Tag">
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="week-strip" role="group" aria-label="Woche">
          {week.map((d) => (
            <button
              key={d.key}
              type="button"
              className={`week-day ${d.key === currentKey ? "active" : ""} ${d.isToday ? "today" : ""} ${d.has ? "has" : ""}`}
              onClick={() => setDay(d.date)}
              aria-pressed={d.key === currentKey}
              aria-label={`${d.wd}, ${d.dayNum}.${d.has ? ", hat Einträge" : ""}`}
            >
              <span className="week-wd">{d.wd}</span>
              <span className="week-num">{d.dayNum}</span>
              <i className="week-dot" aria-hidden="true" />
            </button>
          ))}
        </div>
        <div className="day-nav-foot">
          <label className="date-pick">
            <CalendarDays size={16} aria-hidden="true" />
            <span className="sr-only">Datum wählen</span>
            <input type="date" className="input input-date" value={currentKey} onChange={(event) => event.target.value && setDay(parseDayKey(event.target.value))} />
          </label>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDay(parseDayKey(todayKey))} disabled={currentKey === todayKey}>
            Heute
          </button>
        </div>
      </section>

      <section className="panel" aria-labelledby="entries-title">
        <div className="section-head">
          <div>
            <p className="eyebrow">Einträge</p>
            <h2 id="entries-title" className="serif">
              {dayActivities.length ? `${dayActivities.length} ${dayActivities.length === 1 ? "Eintrag" : "Einträge"}` : "Noch nichts an diesem Tag"}
            </h2>
          </div>
        </div>

        <div className="filter-row">
          <div className="chip-row" role="group" aria-label="Nach Art filtern">
            {FILTERS.map((item) => (
              <button key={item.id} type="button" className={`chip ${filter === item.id ? "active" : ""}`} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
          {tags.length ? (
            <label className="tag-filter">
              <Filter size={15} aria-hidden="true" />
              <span className="sr-only">Nach Tag filtern</span>
              <select className="input input-select" value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
                <option value="">Alle Tags</option>
                {tags.map((tag) => (
                  <option key={tag.id} value={tag.id}>
                    #{tag.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {dayActivities.length ? (
          <ul className="timeline">
            {dayActivities.map((activity) => (
              <ActivityRow
                key={activity.id}
                activity={activity}
                habits={habits}
                emotions={emotions}
                notes={notes}
                tags={tags}
                onDelete={setPendingDelete}
              />
            ))}
          </ul>
        ) : (
          <p className="empty-hint">
            {filter !== "all" || tagFilter ? "Keine Einträge für diese Filter." : "An diesem Tag wurde noch nichts festgehalten."}
          </p>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Eintrag löschen?"
        onClose={() => !busy && setPendingDelete(null)}
        onConfirm={confirmDelete}
        busy={busy}
        confirmLabel="Endgültig löschen"
      >
        <p>Der Eintrag wird dauerhaft aus deinem Verlauf entfernt. Das lässt sich nicht rückgängig machen.</p>
      </ConfirmDialog>
    </div>
  );
}
