// Datums- und Auswertungshelfer für Habitus

export const pad = (n) => String(n).padStart(2, "0");

export function dayKey(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDayKey(key) {
  const [y, m, d] = String(key).split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(date, amount) {
  const d = new Date(date);
  d.setDate(d.getDate() + amount);
  return d;
}

export function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

export function dateInputValue(value) {
  return dayKey(value);
}

const fmtLong = new Intl.DateTimeFormat("de-DE", {
  weekday: "long",
  day: "numeric",
  month: "long",
});
const fmtMedium = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const fmtShort = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit" });
const fmtTime = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const fmtFull = new Intl.DateTimeFormat("de-DE", {
  weekday: "short",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

export const formatDateLong = (value) => fmtLong.format(value instanceof Date ? value : new Date(value));
export const formatDateMedium = (value) => fmtMedium.format(value instanceof Date ? value : new Date(value));
export const formatDateShort = (value) => fmtShort.format(value instanceof Date ? value : new Date(value));
export const formatTime = (value) => fmtTime.format(value instanceof Date ? value : new Date(value));
export const formatDateTime = (value) => fmtFull.format(value instanceof Date ? value : new Date(value));

export function dayLabel(key, todayKeyValue = dayKey(new Date())) {
  if (key === todayKeyValue) return "Heute";
  if (key === dayKey(addDays(parseDayKey(todayKeyValue), -1))) return "Gestern";
  if (key === dayKey(addDays(parseDayKey(todayKeyValue), 1))) return "Morgen";
  return formatDateMedium(parseDayKey(key));
}

export function greetingForHour(hour = new Date().getHours()) {
  if (hour < 11) return "Guten Morgen.";
  if (hour < 18) return "Schönen Tag.";
  return "Guten Abend.";
}

export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function lastNDays(count, endDate = new Date()) {
  const end = startOfDay(endDate);
  const days = [];
  for (let i = count - 1; i >= 0; i--) {
    const date = addDays(end, -i);
    days.push({
      key: dayKey(date),
      date,
      label: formatDateShort(date),
      weekday: new Intl.DateTimeFormat("de-DE", { weekday: "short" }).format(date),
      isToday: i === 0,
    });
  }
  return days;
}

// ── Auswertung ───────────────────────────────────────────────────────────────
export function summarizeActivities(activities, habitMap) {
  let goodScore = 0;
  let badScore = 0;
  let goodCount = 0;
  let badCount = 0;
  let emotionCount = 0;
  let noteCount = 0;
  for (const a of activities) {
    if (a.habitId) {
      const habit = habitMap[a.habitId];
      if (!habit) continue;
      const impact = Math.max(1, Number(habit.impact) || 1);
      if (habit.isGood) {
        goodCount += 1;
        goodScore += impact;
      } else {
        badCount += 1;
        badScore += impact;
      }
    } else if (a.emotionId) {
      emotionCount += 1;
    } else if (a.noteId) {
      noteCount += 1;
    }
  }
  const health = goodScore - badScore;
  return {
    goodScore,
    badScore,
    health,
    balance: clamp(50 + health * 8, 0, 100),
    goodCount,
    badCount,
    emotionCount,
    noteCount,
  };
}

export function balanceLabel(balance) {
  if (balance >= 70) return "Im Aufwind";
  if (balance >= 58) return "Ausgeglichen";
  if (balance >= 42) return "Stabil";
  if (balance >= 28) return "Unter Strom";
  return "Braucht Ruhe";
}

export function balanceNote(balance) {
  if (balance >= 70) return "Deine guten Gewohnheiten tragen dich heute.";
  if (balance >= 58) return "Schöne Balance – weiter so.";
  if (balance >= 42) return "Ein ruhiger, solider Tag.";
  if (balance >= 28) return "Ein paar gute Impulse würden dich heben.";
  return "Gönn dir etwas Gutes – kleine Schritte zählen.";
}

function consecutiveStreak(daysSet, startDate) {
  let count = 0;
  let cursor = startDate;
  while (daysSet.has(dayKey(cursor))) {
    count += 1;
    cursor = addDays(cursor, -1);
  }
  return count;
}

export function computeStreaks(activities, endDate = new Date()) {
  const daysSet = new Set(activities.map((a) => dayKey(a.createdAt)).filter(Boolean));
  if (!daysSet.size) return { current: 0, best: 0, activeDays: 0 };
  const today = startOfDay(endDate);
  const current = daysSet.has(dayKey(today))
    ? consecutiveStreak(daysSet, today)
    : consecutiveStreak(daysSet, addDays(today, -1));
  const sorted = [...daysSet].sort();
  let best = 0;
  let run = 0;
  let prev = null;
  for (const key of sorted) {
    const date = parseDayKey(key);
    run = prev && dayKey(addDays(prev, 1)) === key ? run + 1 : 1;
    best = Math.max(best, run);
    prev = date;
  }
  return { current, best, activeDays: daysSet.size };
}

export function habitStats(habit, activities, endDate = new Date()) {
  const today = startOfDay(endDate);
  const mine = activities.filter((a) => a.habitId === habit.id);
  const daysSet = new Set(mine.map((a) => dayKey(a.createdAt)));
  const todayKeyValue = dayKey(today);
  const current = daysSet.has(todayKeyValue)
    ? consecutiveStreak(daysSet, today)
    : consecutiveStreak(daysSet, addDays(today, -1));
  let best = 0;
  let run = 0;
  let prev = null;
  for (const key of [...daysSet].sort()) {
    const date = parseDayKey(key);
    run = prev && dayKey(addDays(prev, 1)) === key ? run + 1 : 1;
    best = Math.max(best, run);
    prev = date;
  }
  const counts = {};
  for (const a of mine) {
    const key = dayKey(a.createdAt);
    counts[key] = (counts[key] || 0) + 1;
  }
  const days14 = lastNDays(14, endDate).map((d) => ({ ...d, count: counts[d.key] || 0 }));
  const days30 = lastNDays(30, endDate).map((d) => ({ ...d, count: counts[d.key] || 0 }));
  const last30Total = days30.reduce((sum, d) => sum + d.count, 0);
  return {
    total: mine.length,
    current,
    best,
    today: counts[todayKeyValue] || 0,
    last30Total,
    days14,
    days30,
    activities: mine,
  };
}

export function topEntries(counts, limit = 5) {
  return Object.entries(counts)
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

export function countBy(activities, field) {
  const counts = {};
  for (const a of activities) {
    const value = a[field];
    if (!value) continue;
    counts[value] = (counts[value] || 0) + 1;
  }
  return counts;
}
