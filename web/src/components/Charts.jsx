import React from "react";
import { addDays, dayKey, startOfDay } from "../lib.js";

export function RingGauge({ value, size = 132, stroke = 10, label = "Balance", tone = "auto", sublabel }) {
  const safe = Math.max(0, Math.min(100, Number(value) || 0));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - safe / 100);
  const resolvedTone = tone === "auto" ? (safe >= 58 ? "good" : safe >= 42 ? "mid" : "low") : tone;
  return (
    <div
      className={`ring tone-${resolvedTone}`}
      style={{ width: size, height: size }}
      role="img"
      aria-label={`${label}: ${Math.round(safe)} von 100${sublabel ? `, ${sublabel}` : ""}`}
    >
      <svg viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle
          className="ring-track"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
        />
        <circle
          className="ring-fill"
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="ring-center">
        <span className="ring-value">{Math.round(safe)}</span>
        <span className="ring-label">{label}</span>
      </span>
    </div>
  );
}

export function HabitDots({ days, good = true, label }) {
  return (
    <div className="hc-dots" role="img" aria-label={label || "Verlauf der letzten 14 Tage"}>
      {days.map((day) => (
        <span
          key={day.key}
          className={`hc-dot ${day.count > 0 ? "on" : ""}`}
          title={`${day.label}: ${day.count}×`}
        />
      ))}
    </div>
  );
}

export function TrendBars({ items, ariaLabel }) {
  const max = Math.max(1, ...items.map((item) => Math.max(item.up || 0, item.down || 0)));
  return (
    <div className="trend" role="img" aria-label={ariaLabel}>
      {items.map((item, index) => (
        <div className="trend-col" key={item.key || index} title={item.tooltip}>
          <div className="trend-track">
            {item.up > 0 ? (
              <span
                className="trend-up"
                style={{ height: `${Math.max(4, (item.up / max) * 46)}%` }}
              />
            ) : null}
            {item.down > 0 ? (
              <span
                className="trend-down"
                style={{ height: `${Math.max(4, (item.down / max) * 46)}%` }}
              />
            ) : null}
          </div>
          <span className="trend-label">{item.showLabel ? item.label : ""}</span>
        </div>
      ))}
    </div>
  );
}

export function BarChart({ items, tone = "good", ariaLabel }) {
  const max = Math.max(1, ...items.map((item) => item.value || 0));
  return (
    <div className="bars" role="img" aria-label={ariaLabel}>
      {items.map((item, index) => (
        <div className="bars-col" key={item.key || index} title={item.tooltip}>
          <div className="bars-track">
            {item.value > 0 ? (
              <span
                className={`bars-fill ${tone}`}
                style={{ height: `${Math.max(3, (item.value / max) * 100)}%` }}
              />
            ) : null}
          </div>
          <span className="bars-label">{item.showLabel ? item.label : ""}</span>
        </div>
      ))}
    </div>
  );
}

export function Heatmap({ activities, endDate = new Date() }) {
  const today = startOfDay(endDate);
  const todayKey = dayKey(today);
  const weekdayMon = (today.getDay() + 6) % 7;
  const start = addDays(today, -weekdayMon - 77); // Montag vor 11 Wochen
  const counts = {};
  for (const activity of activities) {
    const key = dayKey(activity.createdAt);
    if (key) counts[key] = (counts[key] || 0) + 1;
  }
  const cells = [];
  for (let index = 0; index < 84; index += 1) {
    const date = addDays(start, index);
    const key = dayKey(date);
    const count = counts[key] || 0;
    const future = key > todayKey;
    const level = future || count === 0 ? 0 : count === 1 ? 1 : count === 2 ? 2 : count <= 4 ? 3 : 4;
    cells.push({ key, count, future, level, isToday: key === todayKey, date });
  }
  const formatDay = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });
  const total = activities.length;
  return (
    <div className="heatmap-wrap">
      <div className="hm-labels" aria-hidden="true">
        <span>Mo</span>
        <span />
        <span>Mi</span>
        <span />
        <span>Fr</span>
        <span />
        <span>So</span>
      </div>
      <div
        className="hm-grid"
        role="img"
        aria-label={`Aktivitäts-Heatmap der letzten 12 Wochen, insgesamt ${total} Einträge`}
      >
        {cells.map((cell) => (
          <span
            key={cell.key}
            className={`hm-cell l${cell.level}${cell.future ? " future" : ""}${cell.isToday ? " today" : ""}`}
            title={
              cell.future
                ? ""
                : `${formatDay.format(cell.date)}: ${cell.count} ${cell.count === 1 ? "Eintrag" : "Einträge"}`
            }
          />
        ))}
      </div>
    </div>
  );
}

export function DistributionList({ items }) {
  const max = Math.max(1, ...items.map((item) => item.count));
  if (!items.length) return <p className="empty-hint">Noch keine Daten vorhanden.</p>;
  return (
    <ul className="dist-list">
      {items.map((item) => (
        <li className="dist-row" key={item.id}>
          <span className="dist-emoji" aria-hidden="true">
            {item.emoji}
          </span>
          <div className="dist-info">
            <div className="dist-top">
              <span className="dist-name">{item.name}</span>
              <span className="dist-count">{item.count}×</span>
            </div>
            <div className="dist-bar">
              <i style={{ width: `${(item.count / max) * 100}%`, background: item.color || "var(--accent)" }} />
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
