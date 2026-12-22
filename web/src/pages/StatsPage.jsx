import React, { useMemo } from "react";
import { BarChart3, CalendarRange, Flame, HeartPulse, Sparkles, TrendingUp } from "lucide-react";
import { useApp } from "../store.jsx";
import { balanceLabel, clamp, computeStreaks, dayKey, lastNDays, plural, summarizeActivities } from "../lib.js";
import { DistributionList, Heatmap, RingGauge, TrendBars } from "../components/Charts.jsx";

export default function StatsPage() {
  const { activities, habits, emotions, notes } = useApp();

  const habitMap = useMemo(() => Object.fromEntries(habits.map((h) => [h.id, h])), [habits]);
  const summary = useMemo(() => summarizeActivities(activities, habitMap), [activities, habitMap]);
  const streaks = useMemo(() => computeStreaks(activities), [activities]);
  const last7 = useMemo(() => {
    const keys = new Set(lastNDays(7).map((d) => d.key));
    return summarizeActivities(activities.filter((a) => keys.has(dayKey(a.createdAt))), habitMap);
  }, [activities, habitMap]);

  const weeks14 = useMemo(() => {
    const days = lastNDays(14);
    const buckets = Object.fromEntries(days.map((d) => [d.key, { key: d.key, label: d.label, up: 0, down: 0, mood: 0 }]));
    for (const a of activities) {
      const bucket = buckets[dayKey(a.createdAt)];
      if (!bucket) continue;
      if (a.habitId && habitMap[a.habitId]) {
        const habit = habitMap[a.habitId];
        if (habit.isGood) bucket.up += Number(habit.impact) || 1;
        else bucket.down += Number(habit.impact) || 1;
      } else if (a.emotionId) bucket.mood += 1;
    }
    return days.map((d, i) => ({
      ...buckets[d.key],
      showLabel: i % 2 === 1,
      tooltip: `${d.label}: +${buckets[d.key].up} gut, −${buckets[d.key].down} ungut`,
    }));
  }, [activities, habitMap]);

  const moodDist = useMemo(() => {
    const counts = {};
    for (const a of activities) if (a.emotionId) counts[a.emotionId] = (counts[a.emotionId] || 0) + 1;
    return emotions
      .map((e) => ({ id: e.id, emoji: e.emoji, name: e.name, color: e.color, count: counts[e.id] || 0 }))
      .filter((e) => e.count > 0)
      .sort((a, b) => b.count - a.count);
  }, [activities, emotions]);

  const topHabits = useMemo(() => {
    const counts = {};
    for (const a of activities) if (a.habitId) counts[a.habitId] = (counts[a.habitId] || 0) + 1;
    return habits
      .map((h) => ({ id: h.id, emoji: h.emoji, name: h.name, color: h.isGood ? "#2f8f6b" : "#c0604f", count: counts[h.id] || 0 }))
      .filter((h) => h.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [activities, habits]);

  const hasData = activities.length > 0;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <BarChart3 size={14} aria-hidden="true" /> Statistik
          </p>
          <h1 className="display">Dein Muster im Blick</h1>
          <p className="lead">Zahlen, die dir zeigen, was dich trägt – ohne Druck, ohne Vergleich.</p>
        </div>
      </header>

      <div className="stat-cards">
        <div className="stat-card accent">
          <span className="stat-card-label">
            <HeartPulse size={15} aria-hidden="true" /> Gesundheitswert
          </span>
          <strong className="stat-card-value">{summary.health > 0 ? `+${summary.health}` : summary.health}</strong>
          <span className="muted small">gute minus ungute Impulse</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">
            <Sparkles size={15} aria-hidden="true" /> Balance
          </span>
          <strong className="stat-card-value">{summary.balance}</strong>
          <span className="muted small">{balanceLabel(summary.balance)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">
            <Flame size={15} aria-hidden="true" /> Aktuelle Serie
          </span>
          <strong className="stat-card-value">{streaks.current}</strong>
          <span className="muted small">{plural(streaks.current, "Tag", "Tage")} in Folge</span>
        </div>
        <div className="stat-card">
          <span className="stat-card-label">
            <TrendingUp size={15} aria-hidden="true" /> Beste Serie
          </span>
          <strong className="stat-card-value">{streaks.best}</strong>
          <span className="muted small">{plural(streaks.best, "Tag", "Tage")} · {plural(streaks.activeDays, "aktiver Tag", "aktive Tage")}</span>
        </div>
      </div>

      {!hasData ? (
        <section className="panel empty-state">
          <BarChart3 size={28} aria-hidden="true" />
          <h2 className="serif">Noch keine Statistik</h2>
          <p className="muted">Sobald du erste Stimmungen, Gewohnheiten oder Notizen festhältst, erscheinen hier deine Auswertungen.</p>
        </section>
      ) : (
        <>
          <div className="stats-grid">
            <section className="panel">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Balance</p>
                  <h2 className="serif">Dein Gleichgewicht</h2>
                </div>
              </div>
              <div className="balance-center">
                <RingGauge value={summary.balance} size={168} stroke={12} label="Balance" />
              </div>
              <p className="muted center-text">
                {balanceLabel(summary.balance)} · zuletzt 7 Tage: <strong>{last7.balance}</strong>
              </p>
              <div className="balance-legend">
                <span>
                  <i className="legend-dot good" /> +{summary.goodScore} gut ({summary.goodCount}×)
                </span>
                <span>
                  <i className="legend-dot bad" /> −{summary.badScore} ungut ({summary.badCount}×)
                </span>
              </div>
            </section>

            <section className="panel">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Letzte 14 Tage</p>
                  <h2 className="serif">Impulse pro Tag</h2>
                </div>
                <span className="pill-soft">+ gut / − ungut</span>
              </div>
              <TrendBars items={weeks14} ariaLabel="Gute und ungute Impulse der letzten 14 Tage" />
              <div className="bars-legend">
                <span>
                  <i className="legend-dot good" /> Gut
                </span>
                <span>
                  <i className="legend-dot bad" /> Ungut
                </span>
              </div>
            </section>
          </div>

          <section className="panel">
            <div className="section-head">
              <div>
                <p className="eyebrow">
                  <CalendarRange size={14} aria-hidden="true" /> 12 Wochen
                </p>
                <h2 className="serif">Aktivität auf einen Blick</h2>
              </div>
              <span className="pill-soft">{plural(activities.length, "Eintrag", "Einträge")}</span>
            </div>
            <Heatmap activities={activities} />
            <div className="hm-legend" aria-hidden="true">
              <span>weniger</span>
              {[0, 1, 2, 3, 4].map((level) => (
                <i key={level} className={`hm-cell l${level}`} />
              ))}
              <span>mehr</span>
            </div>
          </section>

          <div className="stats-grid">
            <section className="panel">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Stimmungen</p>
                  <h2 className="serif">Wie du dich fühlst</h2>
                </div>
              </div>
              <DistributionList items={moodDist} />
            </section>
            <section className="panel">
              <div className="section-head">
                <div>
                  <p className="eyebrow">Gewohnheiten</p>
                  <h2 className="serif">Deine häufigsten</h2>
                </div>
              </div>
              <DistributionList items={topHabits} />
              <p className="field-hint">Notizen gesamt: {notes.length}</p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
