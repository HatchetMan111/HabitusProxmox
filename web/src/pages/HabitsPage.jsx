import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, ListChecks, Pencil, Plus, Trash2 } from "lucide-react";
import { useApp } from "../store.jsx";
import { habitStats } from "../lib.js";
import { HabitDots } from "../components/Charts.jsx";
import { Modal, ConfirmDialog } from "../components/Modal.jsx";
import HabitForm from "../components/HabitForm.jsx";

function ImpactDots({ value }) {
  return (
    <span className="impact" aria-label={`Wirkung ${value} von 3`}>
      {[1, 2, 3].map((n) => (
        <i key={n} className={`dot ${n <= value ? "on" : ""}`} />
      ))}
    </span>
  );
}

export default function HabitsPage() {
  const { habits, activities, saveHabit, deleteHabit, notify } = useApp();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busy, setBusy] = useState(false);

  const statsMap = useMemo(() => {
    const map = {};
    for (const habit of habits) map[habit.id] = habitStats(habit, activities);
    return map;
  }, [habits, activities]);

  const good = habits.filter((h) => h.isGood);
  const bad = habits.filter((h) => !h.isGood);

  function openCreate(isGood = true) {
    setEditing({ _new: true, isGood });
    setFormOpen(true);
  }
  function openEdit(habit) {
    setEditing(habit);
    setFormOpen(true);
  }
  function closeForm() {
    setFormOpen(false);
    setEditing(null);
  }

  async function submitForm(data) {
    const editingId = editing && !editing._new ? editing.id : null;
    const result = await saveHabit(data, editingId);
    if (result) {
      closeForm();
      return true;
    }
    return false;
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setBusy(true);
    await deleteHabit(pendingDelete.id);
    setBusy(false);
    setPendingDelete(null);
  }

  function renderList(title, hint, list, emptyText) {
    return (
      <section className="habit-section" aria-label={title}>
        <div className="habit-section-head">
          <div>
            <h2 className="serif">{title}</h2>
            <p className="muted small">{hint}</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openCreate(title.startsWith("Gute"))}>
            <Plus size={16} aria-hidden="true" /> Neu
          </button>
        </div>
        {list.length ? (
          <ul className="habit-list">
            {list.map((habit) => {
              const stats = statsMap[habit.id];
              return (
                <li key={habit.id} className={`habit-row ${habit.isGood ? "" : "bad"}`}>
                  <Link to={`/gewohnheiten/${habit.id}`} className="habit-row-main" aria-label={`${habit.name} – Details öffnen`}>
                    <span className="habit-row-emoji" aria-hidden="true">
                      {habit.emoji}
                    </span>
                    <span className="habit-row-text">
                      <strong>{habit.name}</strong>
                      <span className="habit-row-meta">
                        <ImpactDots value={habit.impact} />
                        <span>{stats.current > 0 ? `${stats.current} ${stats.current === 1 ? "Tag" : "Tage"} Serie` : "heute noch offen"}</span>
                        <span>· {stats.total}× gesamt</span>
                      </span>
                    </span>
                    <HabitDots days={stats.days14} good={habit.isGood} label={`${habit.name}: letzte 14 Tage`} />
                  </Link>
                  <div className="habit-row-actions">
                    <button type="button" className="icon-btn" onClick={() => openEdit(habit)} aria-label={`${habit.name} bearbeiten`}>
                      <Pencil size={17} />
                    </button>
                    <button type="button" className="icon-btn danger" onClick={() => setPendingDelete(habit)} aria-label={`${habit.name} löschen`}>
                      <Trash2 size={17} />
                    </button>
                    <Link to={`/gewohnheiten/${habit.id}`} className="icon-btn" aria-label={`${habit.name} Details`}>
                      <ChevronRight size={19} />
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="empty-hint">{emptyText}</p>
        )}
      </section>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <ListChecks size={14} aria-hidden="true" /> Gewohnheiten
          </p>
          <h1 className="display">Was dich täglich formt</h1>
          <p className="lead">Kleine Routinen, große Wirkung. Gute Gewohnheiten heben deine Balance, ungute senken sie.</p>
        </div>
        <button type="button" className="btn page-cta" onClick={() => openCreate(true)}>
          <Plus size={18} aria-hidden="true" /> Gewohnheit anlegen
        </button>
      </header>

      <div className="panels-stack">
        {renderList("Gute Gewohnheiten", "Stärken deine Tagesbalance.", good, "Noch keine guten Gewohnheiten angelegt. Starte mit einer kleinen Routine.")}
        {renderList("Ungute Gewohnheiten", "Bewusst wahrnehmen statt verdrängen – jeder Eintrag zählt als Achtsamkeit.", bad, "Keine unguten Gewohnheiten erfasst.")}
      </div>

      <Modal open={formOpen} onClose={closeForm} title={editing && !editing._new ? "Gewohnheit bearbeiten" : "Neue Gewohnheit"} size="md">
        <HabitForm initial={editing && !editing._new ? editing : undefined} onSubmit={submitForm} onCancel={closeForm} />
      </Modal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Gewohnheit löschen?"
        onClose={() => !busy && setPendingDelete(null)}
        onConfirm={confirmDelete}
        busy={busy}
        confirmLabel="Gewohnheit löschen"
      >
        <p>
          „{pendingDelete?.name}“ und alle zugehörigen Einträge ({statsMap[pendingDelete?.id]?.total || 0}) werden dauerhaft entfernt.
        </p>
      </ConfirmDialog>
    </div>
  );
}
