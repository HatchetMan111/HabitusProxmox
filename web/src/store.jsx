import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { api } from "./api.js";

const STORAGE = {
  profile: "habitus.profileId",
  theme: "habitus.theme",
  cache: "habitus.cache.current",
};

function readCache() {
  try {
    const raw = localStorage.getItem(STORAGE.cache);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.profile?.id ? parsed : null;
  } catch {
    return null;
  }
}

function saveCache(state) {
  try {
    if (state) localStorage.setItem(STORAGE.cache, JSON.stringify(state));
  } catch {
    /* Speicher voll oder privater Modus – App funktioniert weiter online. */
  }
}

function readTheme() {
  try {
    const value = localStorage.getItem(STORAGE.theme);
    return ["light", "dark", "system"].includes(value) ? value : "system";
  } catch {
    return "system";
  }
}

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [profiles, setProfiles] = useState([]);
  const [state, setState] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [themePref, setThemePref] = useState(readTheme);
  const [resolvedTheme, setResolvedTheme] = useState("light");
  const toastSeq = useRef(0);
  const stateRef = useRef(null);
  stateRef.current = state;

  const notify = useCallback((message, tone = "ok") => {
    const id = ++toastSeq.current;
    setToasts((items) => [...items.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((items) => items.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  const applyState = useCallback((next) => {
    setState(next);
    saveCache(next);
  }, []);

  const reloadProfiles = useCallback(async () => {
    const list = await api.listProfiles();
    setProfiles(list.profiles || []);
    return list.profiles || [];
  }, []);

  const boot = useCallback(async () => {
    setStatus("loading");
    setError("");
    try {
      let list = await reloadProfiles();
      let wanted = null;
      try {
        wanted = localStorage.getItem(STORAGE.profile);
      } catch {
        wanted = null;
      }
      let activeId = list.find((p) => p.id === wanted)?.id || list[0]?.id;
      let nextState;
      if (!activeId) {
        nextState = await api.createProfile("Gast");
        activeId = nextState.profile.id;
        list = await reloadProfiles();
      } else {
        nextState = await api.getState(activeId);
      }
      try {
        localStorage.setItem(STORAGE.profile, activeId);
      } catch {
        /* ignorieren */
      }
      applyState(nextState);
      setOffline(false);
      setStatus("ready");
    } catch (err) {
      const cached = readCache();
      if (cached) {
        setState(cached);
        setProfiles([{ id: cached.profile.id, name: cached.profile.name }]);
        setOffline(true);
        setStatus("ready");
      } else {
        setError(err.message || "Die App konnte nicht geladen werden.");
        setStatus("error");
      }
    }
  }, [applyState, reloadProfiles]);

  useEffect(() => {
    boot();
  }, [boot]);

  // Theme anwenden (System / Hell / Dunkel)
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = themePref === "system" ? (media.matches ? "dark" : "light") : themePref;
      setResolvedTheme(resolved);
      document.documentElement.dataset.theme = resolved;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", resolved === "dark" ? "#0e1310" : "#1e6b52");
    };
    apply();
    if (themePref === "system") {
      media.addEventListener("change", apply);
      return () => media.removeEventListener("change", apply);
    }
    return undefined;
  }, [themePref]);

  const setTheme = useCallback((pref) => {
    setThemePref(pref);
    try {
      localStorage.setItem(STORAGE.theme, pref);
    } catch {
      /* ignorieren */
    }
  }, []);

  const refresh = useCallback(async () => {
    const pid = stateRef.current?.profile?.id;
    if (!pid) return null;
    try {
      const fresh = await api.getState(pid);
      applyState(fresh);
      setOffline(false);
      return fresh;
    } catch {
      return null;
    }
  }, [applyState]);

  const run = useCallback(
    async (operation, successMessage) => {
      const pid = stateRef.current?.profile?.id;
      if (!pid) return null;
      try {
        const result = await operation(pid);
        const fresh = await api.getState(pid);
        applyState(fresh);
        setOffline(false);
        if (successMessage) notify(successMessage, "ok");
        return result ?? true;
      } catch (err) {
        notify(err.message || "Etwas ist schiefgelaufen.", "error");
        return null;
      }
    },
    [applyState, notify]
  );

  // ── Aktionen ──────────────────────────────────────────────────────────────
  const addHabitActivity = useCallback(
    (habit) =>
      run(
        (pid) => api.addActivity(pid, { habitId: habit.id }),
        `${habit.emoji} ${habit.name} geloggt`
      ),
    [run]
  );

  const addEmotion = useCallback(
    (emotion) =>
      run(
        (pid) => api.addActivity(pid, { emotionId: emotion.id }),
        `${emotion.emoji} ${emotion.name} gespeichert`
      ),
    [run]
  );

  const saveNote = useCallback(
    (content, tagIds) =>
      run((pid) => api.addNote(pid, { content, tagIds }), "Notiz gespeichert"),
    [run]
  );

  const deleteActivity = useCallback(
    (activityId) => run(() => api.deleteActivity(activityId), "Eintrag gelöscht"),
    [run]
  );

  const updateActivity = useCallback(
    (activityId, data) => run(() => api.updateActivity(activityId, data), "Eintrag aktualisiert"),
    [run]
  );

  const saveHabit = useCallback(
    (data, habitId) =>
      run(
        (pid) => (habitId ? api.updateHabit(habitId, data) : api.addHabit(pid, data)),
        habitId ? "Gewohnheit aktualisiert" : "Gewohnheit angelegt"
      ),
    [run]
  );

  const deleteHabit = useCallback(
    (habitId) => run(() => api.deleteHabit(habitId), "Gewohnheit gelöscht"),
    [run]
  );

  const ensureTag = useCallback(
    async (name) => {
      const pid = stateRef.current?.profile?.id;
      if (!pid) return null;
      try {
        const tag = await api.addTag(pid, name);
        try {
          const fresh = await api.getState(pid);
          applyState(fresh);
        } catch {
          /* Tag wurde angelegt; Zustand wird beim nächsten Sync nachgezogen. */
        }
        return tag;
      } catch (err) {
        notify(err.message || "Tag konnte nicht angelegt werden.", "error");
        return null;
      }
    },
    [applyState, notify]
  );

  const deleteTag = useCallback(
    (tagId) => run(() => api.deleteTag(tagId), "Tag gelöscht"),
    [run]
  );

  const switchProfile = useCallback(
    async (profileId) => {
      if (!profileId || profileId === stateRef.current?.profile?.id) return true;
      setStatus("loading");
      try {
        const next = await api.getState(profileId);
        try {
          localStorage.setItem(STORAGE.profile, profileId);
        } catch {
          /* ignorieren */
        }
        applyState(next);
        setOffline(false);
        setStatus("ready");
        return true;
      } catch (err) {
        notify(err.message || "Profil konnte nicht geladen werden.", "error");
        setStatus(stateRef.current ? "ready" : "error");
        return false;
      }
    },
    [applyState, notify]
  );

  const createProfile = useCallback(
    async (name) => {
      try {
        const next = await api.createProfile(name);
        try {
          localStorage.setItem(STORAGE.profile, next.profile.id);
        } catch {
          /* ignorieren */
        }
        applyState(next);
        await reloadProfiles();
        setOffline(false);
        notify(`Profil „${next.profile.name}“ angelegt`);
        return next;
      } catch (err) {
        notify(err.message || "Profil konnte nicht angelegt werden.", "error");
        return null;
      }
    },
    [applyState, notify, reloadProfiles]
  );

  const renameProfile = useCallback(
    async (name) => {
      const pid = stateRef.current?.profile?.id;
      if (!pid) return false;
      try {
        await api.renameProfile(pid, name);
        const fresh = await api.getState(pid);
        applyState(fresh);
        await reloadProfiles();
        notify("Profilname gespeichert");
        return true;
      } catch (err) {
        notify(err.message || "Umbenennen fehlgeschlagen.", "error");
        return false;
      }
    },
    [applyState, notify, reloadProfiles]
  );

  const deleteProfile = useCallback(async () => {
    const current = stateRef.current?.profile;
    if (!current) return false;
    try {
      await api.deleteProfile(current.id);
      let list = await reloadProfiles();
      if (!list.length) {
        const created = await api.createProfile("Gast");
        list = await reloadProfiles();
        try {
          localStorage.setItem(STORAGE.profile, created.profile.id);
        } catch {
          /* ignorieren */
        }
        applyState(created);
      } else {
        const next = await api.getState(list[0].id);
        try {
          localStorage.setItem(STORAGE.profile, list[0].id);
        } catch {
          /* ignorieren */
        }
        applyState(next);
      }
      notify("Profil gelöscht");
      return true;
    } catch (err) {
      notify(err.message || "Profil konnte nicht gelöscht werden.", "error");
      return false;
    }
  }, [applyState, notify, reloadProfiles]);

  const exportData = useCallback(async () => {
    const pid = stateRef.current?.profile?.id;
    if (!pid) return;
    try {
      const data = await api.exportProfile(pid);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `habitus-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
      notify("Export heruntergeladen");
    } catch (err) {
      notify(err.message || "Export fehlgeschlagen.", "error");
    }
  }, [notify]);

  const importData = useCallback(
    async (payload) => {
      const pid = stateRef.current?.profile?.id;
      if (!pid) return false;
      try {
        const fresh = await api.importProfile(pid, payload);
        applyState(fresh);
        notify("Daten importiert");
        return true;
      } catch (err) {
        notify(err.message || "Import fehlgeschlagen.", "error");
        return false;
      }
    },
    [applyState, notify]
  );

  const value = useMemo(
    () => ({
      status,
      error,
      offline,
      profiles,
      state,
      profile: state?.profile || null,
      emotions: state?.emotions || [],
      habits: state?.habits || [],
      notes: state?.notes || [],
      activities: state?.activities || [],
      tags: state?.tags || [],
      toasts,
      themePref,
      resolvedTheme,
      notify,
      setTheme,
      boot,
      refresh,
      addHabitActivity,
      addEmotion,
      saveNote,
      deleteActivity,
      updateActivity,
      saveHabit,
      deleteHabit,
      ensureTag,
      deleteTag,
      switchProfile,
      createProfile,
      renameProfile,
      deleteProfile,
      exportData,
      importData,
      reloadProfiles,
    }),
    [
      status,
      error,
      offline,
      profiles,
      state,
      toasts,
      themePref,
      resolvedTheme,
      notify,
      setTheme,
      boot,
      refresh,
      addHabitActivity,
      addEmotion,
      saveNote,
      deleteActivity,
      updateActivity,
      saveHabit,
      deleteHabit,
      ensureTag,
      deleteTag,
      switchProfile,
      createProfile,
      renameProfile,
      deleteProfile,
      exportData,
      importData,
      reloadProfiles,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp muss innerhalb von AppProvider verwendet werden.");
  return ctx;
}
