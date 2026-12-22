import React, { useEffect } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  BarChart3,
  History,
  Home,
  ListChecks,
  Moon,
  RefreshCw,
  Sun,
  User,
  WifiOff,
} from "lucide-react";
import Brand from "./Brand.jsx";
import { useApp } from "../store.jsx";

const NAV = [
  { to: "/", label: "Heute", icon: Home, end: true },
  { to: "/verlauf", label: "Verlauf", icon: History },
  { to: "/gewohnheiten", label: "Gewohnheiten", icon: ListChecks },
  { to: "/statistik", label: "Statistik", icon: BarChart3 },
  { to: "/profil", label: "Profil", icon: User },
];

function initials(name) {
  const parts = String(name || "?").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return (parts[0].slice(0, 1) + parts[1].slice(0, 1)).toUpperCase();
}

export default function Layout() {
  const { profile, resolvedTheme, setTheme, offline, refresh, notify } = useApp();
  const location = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);

  async function toggleTheme() {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  }

  async function retry() {
    const fresh = await refresh();
    if (fresh) notify("Verbindung wiederhergestellt");
    else notify("Noch keine Verbindung zum Server.", "error");
  }

  return (
    <div className="app-shell">
      <a className="skip-link" href="#inhalt">
        Zum Inhalt springen
      </a>

      <aside className="sidebar" aria-label="Seitenleiste">
        <NavLink to="/" className="brand-link" aria-label="Habitus – Startseite">
          <Brand subtitle />
        </NavLink>
        <nav className="side-nav" aria-label="Hauptnavigation">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `side-link ${isActive ? "active" : ""}`}
              >
                <Icon size={19} aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
        <div className="side-foot">
          <NavLink to="/profil" className="profile-chip" aria-label="Profil und Daten">
            <span className="avatar" aria-hidden="true">
              {initials(profile?.name)}
            </span>
            <span className="profile-chip-text">
              <strong>{profile?.name || "Gast"}</strong>
              <small>Profil &amp; Daten</small>
            </span>
          </NavLink>
          <button
            type="button"
            className="btn btn-ghost btn-sm theme-toggle"
            onClick={toggleTheme}
            aria-label={`Design wechseln (aktuell ${resolvedTheme === "dark" ? "dunkel" : "hell"})`}
          >
            {resolvedTheme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            <span>{resolvedTheme === "dark" ? "Hell" : "Dunkel"}</span>
          </button>
        </div>
      </aside>

      <div className="main-wrap">
        <header className="mobile-topbar">
          <NavLink to="/" className="brand-link" aria-label="Habitus – Startseite">
            <Brand small />
          </NavLink>
          <div className="mobile-actions">
            <button
              type="button"
              className="icon-btn"
              onClick={toggleTheme}
              aria-label={`Design wechseln (aktuell ${resolvedTheme === "dark" ? "dunkel" : "hell"})`}
            >
              {resolvedTheme === "dark" ? <Sun size={19} /> : <Moon size={19} />}
            </button>
            <NavLink to="/profil" className="avatar" aria-label="Profil und Daten">
              {initials(profile?.name)}
            </NavLink>
          </div>
        </header>

        <main className="content" id="inhalt">
          {offline ? (
            <div className="offline-banner" role="status">
              <WifiOff size={17} aria-hidden="true" />
              <span>Offline – du siehst den zuletzt geladenen Stand.</span>
              <button type="button" className="link-btn" onClick={retry}>
                <RefreshCw size={14} aria-hidden="true" /> Erneut versuchen
              </button>
            </div>
          ) : null}
          <Outlet />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Hauptnavigation mobil">
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) => `bnav-item ${isActive ? "active" : ""}`}
            >
              <Icon size={21} aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
