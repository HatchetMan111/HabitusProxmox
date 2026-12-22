import React, { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Pencil, Plus, Trash2 } from "lucide-react";
import { useApp } from "../store.jsx";
import { dayKey, formatDateTime, habitStats } from "../lib.js";
import { BarChart, HabitDots } from "../components/Charts.jsx";
import { Modal, ConfirmDialog } from "../components/Modal.jsx";
import HabitForm from "../components/HabitForm.jsx";

export default function HabitDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { habits, activities, addHabitActivity, saveHabit, deleteHabit } = useApp();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const habit = habits.find((h) => h.id === id);
  const stats = useMemo(() => (habit ? habitStats(habit, activities) : null), [habit, activities]);

  if (!habit || !stats) {
    return (
      <div className="page">
        <Link to="/gewohnheiten" className="text-link">
          <ArrowLeft size={16} aria-hidden="true" /> Zurück zu den Gewohnheiten
        </Link>
        <div className="panel empty-state">
          <h1 className="serif">Gewohnheit nicht gefunden</h1>
          <p className="muted">Sie wurde vielleicht gelöscht.</p>
        </div>
      </div>
    );
  }

  const today = dayKey(new Date());
  const doneToday = stats.today > 0;
  const maxDay = Math.max(1, ...stats.days30.map((d) => d.count));

  async function submitEdit(data) {
    const ok = await saveHabit(data, habit.id);
    if (ok) setEditOpen(false);
    return Boolean(ok);
  }

  async function confirmDelete() {
    setBusy(true);
    const ok = await deleteHabit(habit.id);
    setBusy(false);
    setDeleteOpen(false);
    if (ok) navigate("/gewohnheiten", { replace: true });
  }

  return (
    <div className="page">
      <Link to="/gewohnheiten" className="text-link back-link">
        <ArrowLeft size={16} aria-hidden="true" /> Alle Gewohnheiten
      </Link>

      <header className={`detail-hero ${habit.isGood ? "good" : "bad"}`}>
        <span className="detail-emoji" aria-hidden="true">
          {habit.emoji}
        </span>
        <div className="detail-hero-text">
          <p className="eyebrow">{habit.isGood ? "Gute Gewohnheit" : "Ungute Gewohnheit"} · Wirkung {habit.impact}/3</p>
          <h1 className="display">{habit.name}</h1>
        </div>
        <div className="detail-hero-actions">
          <button type="button" className="btn btn-secondary" onClick={() => setEditOpen(true)}>
            <Pencil size={17} aria-hidden="true" /> Bearbeiten
          </button>
          <button type="button" className="icon-btn danger" onClick={() => setDeleteOpen(true)} aria-label="Gewohnheit löschen">
            <Trash2 size={18} />
          </button>
        </div>
      </header>

      <div className="stat-cards">
        <div className="stat-card">
          <span className="stat-card-label">Aktuelle Serie</span>
          <strong className="stat-card-value">{stats.current}</strong>
          <span className="muted small">{stats.current === 1 ? "Tag" : "Tage"} in Folge</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">Beste Serie</span>
          <strong className="stat-card-value">{stats.best}</strong>
          <span className="muted small">{stats.best === 1 ? "Tag" : "Tage"}</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">Gesamt</span>
          <strong className="stat-card-value">{stats.total}</strong>
          <span className="muted small">Einträge</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">Letzte 30 Tage</span>
          <strong className="stat-card-value">{stats.last30Total}</strong>
          <span className="muted small">Einträge</span>
        </div>
      </div>

      <section className="panel">
        <div className="section-head">
          <div>
            <p className="eyebrow">Heute</p>
            <h2 className="serif">{doneToday ? `${stats.today}× eingetragen` : "Noch nicht eingetragen"}</h2>
          </div>
          <button type="button" className={`btn ${doneToday ? "btn-secondary" : ""}`} onClick={() => addHabitActivity(habit)}>
            {doneToday ? <Plus size={17} aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
            {doneToday ? "Noch einmal" : "Jetzt eintragen"}
          </button>
        </div>
        <div className="detail-dots">
          <span className="muted small">Letzte 14 Tage</span>
          <HabitDots days={stats.days14} good={habit.isGood} />
        </div>
        <h3 className="minor-title">Letzte 30 Tage</h3>
        <BarChart
          tone={habit.isGood ? "good" : "bad"}
          ariaLabel={`Einträge in den letzten 30 Tagen, maximal ${maxDay} pro Tag`}
          items={stats.days30.map((d, index) => ({
            key: d.key,
            value: d.count,
            label: index % 5 === 0 || index === stats.days30.length - 1 ? d.label.replace(".", ".") : "",
            showLabel: index % 5 === 0 || index === stats.days30.length - 1,
            tooltip: `${d.label}: ${d.count}×`,
          }))}
        />
      </section>

      <section className="panel">
        <div className="section-head">
          <div>
            <p className="eyebrow">Historie</p>
            <h2 className="serif">Alle Einträge</h2>
          </div>
        </div>
        {stats.activities.length ? (
          <ul className="mini-history">
            {stats.activities.slice(0, 30).map((a) => (
              <li key={a.id}>
                <span>{formatDateTime(a.createdAt)}</span>
                <span className={`badge ${habit.isGood ? "good" : "bad"}`}>{habit.emoji} {habit.name}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty-hint">Noch keine Einträge. Trage die Gewohnheit oben zum ersten Mal ein.</p>
        )}
      </section>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Gewohnheit bearbeiten">
        <HabitForm initial={habit} onSubmit={submitEdit} onCancel={() => setEditOpen(false)} />
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Gewohnheit löschen?"
        onClose={() => !busy && setDeleteOpen(false)}
        onConfirm={confirmDelete}
        busy={busy}
        confirmLabel="Gewohnheit löschen"
      >
        <p>
          „{habit.name}“ und alle {stats.total} zugehörigen Einträge werden dauerhaft entfernt.
        </p>
      </ConfirmDialog>
    </div>
  );
}
