import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AlertCircle, Check, RefreshCw, WifiOff } from "lucide-react";
import { useApp } from "./store.jsx";
import Brand from "./components/Brand.jsx";
import Layout from "./components/Layout.jsx";
import HomePage from "./pages/HomePage.jsx";
import HistoryPage from "./pages/HistoryPage.jsx";
import HabitsPage from "./pages/HabitsPage.jsx";
import HabitDetailPage from "./pages/HabitDetailPage.jsx";
import StatsPage from "./pages/StatsPage.jsx";
import ProfilePage from "./pages/ProfilePage.jsx";

function ToastRegion({ toasts }) {
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone === "error" ? "error" : ""}`}>
          {toast.tone === "error" ? (
            <AlertCircle size={16} aria-hidden="true" />
          ) : (
            <Check size={16} aria-hidden="true" />
          )}
          <span>{toast.message}</span>
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const { status, error, boot, toasts } = useApp();

  if (status === "loading") {
    return (
      <div className="screen">
        <Brand />
        <div className="spinner" aria-hidden="true" />
        <p role="status">Habitus wird geladen …</p>
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="screen">
        <Brand />
        <div className="screen-icon" aria-hidden="true">
          <WifiOff size={24} />
        </div>
        <h1>Gerade nicht erreichbar</h1>
        <p className="screen-text">{error || "Der Server antwortet nicht."}</p>
        <button type="button" className="btn" onClick={boot}>
          <RefreshCw size={17} aria-hidden="true" /> Erneut versuchen
        </button>
      </div>
    );
  }

  return (
    <>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/verlauf" element={<HistoryPage />} />
          <Route path="/gewohnheiten" element={<HabitsPage />} />
          <Route path="/gewohnheiten/:id" element={<HabitDetailPage />} />
          <Route path="/statistik" element={<StatsPage />} />
          <Route path="/profil" element={<ProfilePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
      <ToastRegion toasts={toasts} />
    </>
  );
}
