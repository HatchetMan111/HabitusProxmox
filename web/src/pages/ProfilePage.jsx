import React, { useEffect, useRef, useState } from "react";
import { Download, Info, Monitor, Moon, Pencil, Plus, RefreshCw, ShieldCheck, Sun, Tag, Trash2, Upload, User } from "lucide-react";
import { useApp } from "../store.jsx";
import { api } from "../api.js";
import { formatDateShort } from "../lib.js";
import { ConfirmDialog, Modal } from "../components/Modal.jsx";

const THEMES = [
  { id: "light", label: "Hell", icon: Sun },
  { id: "system", label: "System", icon: Monitor },
  { id: "dark", label: "Dunkel", icon: Moon },
];

export default function ProfilePage() {
  const {
    profile,
    profiles,
    tags,
    themePref,
    setTheme,
    switchProfile,
    createProfile,
    renameProfile,
    deleteProfile,
    exportData,
    importData,
    deleteTag,
    ensureTag,
    notify,
    reloadProfiles,
  } = useApp();

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState(profile?.name || "");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [tagDelete, setTagDelete] = useState(null);
  const [importPayload, setImportPayload] = useState(null);
  const [importError, setImportError] = useState("");
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState(null);
  const [newTag, setNewTag] = useState("");
  const [swStatus, setSwStatus] = useState("Prüfe …");
  const fileRef = useRef(null);

  useEffect(() => {
    reloadProfiles().catch(() => {});
  }, [reloadProfiles]);

  useEffect(() => {
    let alive = true;
    api
      .health()
      .then((data) => alive && setHealth(data))
      .catch(() => alive && setHealth(null));
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (!alive) return;
          if (reg?.active) setSwStatus("aktiv – App ist offline-fähig");
          else if (!window.isSecureContext) setSwStatus("nicht verfügbar (HTTP im LAN – HTTPS oder localhost nötig)");
          else setSwStatus("nicht registriert");
        })
        .catch(() => alive && setSwStatus("nicht verfügbar"));
    } else {
      setSwStatus("vom Browser nicht unterstützt");
    }
    return () => {
      alive = false;
    };
  }, []);

  async function submitCreate(event) {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    const created = await createProfile(name);
    setBusy(false);
    if (created) {
      setCreateOpen(false);
      setNewName("");
    }
  }

  async function submitRename(event) {
    event.preventDefault();
    const name = renameValue.trim();
    if (!name) return;
    setBusy(true);
    const ok = await renameProfile(name);
    setBusy(false);
    if (ok) setRenameOpen(false);
  }

  async function confirmDeleteProfile() {
    setBusy(true);
    const ok = await deleteProfile();
    setBusy(false);
    setDeleteOpen(false);
    if (ok) setRenameValue("Gast");
  }

  async function handleFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportError("");
    if (file.size > 5 * 1024 * 1024) {
      setImportError("Die Datei ist zu groß (maximal 5 MB).");
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Kein Habitus-Export.");
      const known = ["emotions", "habits", "notes", "activities", "tags"].some((key) => Array.isArray(parsed[key]));
      if (!known) throw new Error("Die Datei enthält keine Habitus-Daten.");
      setImportPayload(parsed);
    } catch (err) {
      setImportError(err.message || "Datei konnte nicht gelesen werden.");
    }
  }

  async function confirmImport() {
    if (!importPayload) return;
    setBusy(true);
    const ok = await importData(importPayload);
    setBusy(false);
    if (ok) setImportPayload(null);
  }

  async function addTagSubmit(event) {
    event.preventDefault();
    const name = newTag.trim();
    if (!name) return;
    const created = await ensureTag(name);
    if (created) setNewTag("");
  }

  async function confirmTagDelete() {
    if (!tagDelete) return;
    setBusy(true);
    await deleteTag(tagDelete.id);
    setBusy(false);
    setTagDelete(null);
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <User size={14} aria-hidden="true" /> Profil &amp; Daten
          </p>
          <h1 className="display">{profile?.name || "Profil"}</h1>
          <p className="lead">Alles bleibt bei dir: lokal auf deinem Server, ohne Konto und ohne Cloud.</p>
        </div>
      </header>

      <div className="stats-grid">
        <section className="panel">
          <div className="section-head">
            <div>
              <p className="eyebrow">Profile</p>
              <h2 className="serif">Wer ist gerade da?</h2>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" /> Neues Profil
            </button>
          </div>
          <ul className="profile-list">
            {profiles.map((item) => {
              const active = item.id === profile?.id;
              return (
                <li key={item.id} className={`profile-row ${active ? "active" : ""}`}>
                  <button type="button" className="profile-pick" onClick={() => !active && switchProfile(item.id)} aria-pressed={active} aria-label={`Profil ${item.name} ${active ? "ist aktiv" : "wechseln"}`}>
                    <span className="avatar" aria-hidden="true">
                      {(item.name || "?").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="profile-row-text">
                      <strong>{item.name}</strong>
                      <small>
                        {active ? "aktiv" : "wechseln"}
                        {typeof item.activityCount === "number" ? ` · ${item.activityCount} Einträge` : ""}
                      </small>
                    </span>
                  </button>
                  {active ? (
                    <div className="profile-row-actions">
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Profil umbenennen"
                        onClick={() => {
                          setRenameValue(profile.name);
                          setRenameOpen(true);
                        }}
                      >
                        <Pencil size={17} />
                      </button>
                      <button type="button" className="icon-btn danger" aria-label="Profil löschen" onClick={() => setDeleteOpen(true)}>
                        <Trash2 size={17} />
                      </button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <p className="field-hint">Profile sind anonym: Sie leben nur auf diesem Server und in diesem Browser. Kein Login, keine E-Mail.</p>
        </section>

        <section className="panel">
          <div className="section-head">
            <div>
              <p className="eyebrow">Darstellung</p>
              <h2 className="serif">Dein Design</h2>
            </div>
          </div>
          <div className="segmented theme-seg" role="group" aria-label="Design auswählen">
            {THEMES.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.id} type="button" aria-pressed={themePref === item.id} onClick={() => setTheme(item.id)}>
                  <Icon size={16} aria-hidden="true" /> {item.label}
                </button>
              );
            })}
          </div>
          <p className="field-hint">„System“ folgt der Einstellung deines Geräts.</p>

          <h3 className="minor-title">Installation &amp; Offline</h3>
          <div className="info-box">
            <Info size={17} aria-hidden="true" />
            <div>
              <strong>Als App installieren</strong>
              <p>
                In Chrome/Edge erscheint in der Adressleiste ein Installations-Symbol, sobald die Seite über <strong>HTTPS</strong> oder <code>localhost</code> geöffnet ist. Auf iOS: <em>Teilen → Zum Home-Bildschirm</em>.
              </p>
              <p className="muted small">Service Worker: {swStatus}</p>
            </div>
          </div>
        </section>
      </div>

      <div className="stats-grid">
        <section className="panel">
          <div className="section-head">
            <div>
              <p className="eyebrow">Daten</p>
              <h2 className="serif">Export &amp; Import</h2>
            </div>
          </div>
          <p className="muted">Sichere dein Profil als JSON-Datei oder spiele ein Backup wieder ein. Beim Import wird der aktuelle Stand dieses Profils ersetzt.</p>
          <div className="btn-row">
            <button type="button" className="btn" onClick={exportData}>
              <Download size={17} aria-hidden="true" /> Export (JSON)
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => fileRef.current?.click()}>
              <Upload size={17} aria-hidden="true" /> Import…
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={handleFile} aria-label="JSON-Datei zum Importieren" />
          </div>
          {importError ? (
            <p className="form-error" role="alert">
              {importError}
            </p>
          ) : null}
        </section>

        <section className="panel">
          <div className="section-head">
            <div>
              <p className="eyebrow">Tags</p>
              <h2 className="serif">Ordnung für deine Einträge</h2>
            </div>
          </div>
          {tags.length ? (
            <ul className="tag-manage">
              {tags.map((tag) => (
                <li key={tag.id}>
                  <span className="mini-tag">
                    <i style={{ background: tag.color }} />
                    {tag.name}
                  </span>
                  <button type="button" className="icon-btn danger" aria-label={`Tag ${tag.name} löschen`} onClick={() => setTagDelete(tag)}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty-hint">Noch keine Tags. Lege z. B. „arbeit“ oder „ruhe“ an.</p>
          )}
          <form className="tag-add" onSubmit={addTagSubmit}>
            <label className="sr-only" htmlFor="new-tag">
              Neuer Tag
            </label>
            <input id="new-tag" className="input" placeholder="Neuer Tag" value={newTag} onChange={(event) => setNewTag(event.target.value)} maxLength={30} autoComplete="off" />
            <button type="submit" className="btn btn-secondary" disabled={!newTag.trim()}>
              <Tag size={16} aria-hidden="true" /> Hinzufügen
            </button>
          </form>
        </section>
      </div>

      <section className="panel info-panel">
        <div className="info-col">
          <ShieldCheck size={20} aria-hidden="true" />
          <div>
            <strong>Privat by Design</strong>
            <p className="muted small">Keine Konten, keine Tracker, keine externen Skripte. Deine Daten liegen in einer SQLite-Datei auf deinem Proxmox-Host. Mache regelmäßig ein Backup (Export oder Container-Snapshot).</p>
          </div>
        </div>
        <div className="info-col">
          <RefreshCw size={20} aria-hidden="true" />
          <div>
            <strong>System</strong>
            <p className="muted small">
              {health ? `Habitus v${health.version} · Status ${health.status} · Stand ${formatDateShort(health.time)}` : "Serverstatus gerade nicht abrufbar."}
              <br />
              Profil angelegt: {profile?.createdAt ? formatDateShort(profile.createdAt) : "–"}
            </p>
          </div>
        </div>
      </section>

      {/* Neues Profil */}
      <Modal open={createOpen} onClose={() => !busy && setCreateOpen(false)} title="Neues Profil" size="sm">
        <form onSubmit={submitCreate} className="stack-form">
          <div className="field">
            <label className="field-label" htmlFor="profile-new-name">
              Name
            </label>
            <input id="profile-new-name" className="input" value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="z. B. Phil" maxLength={60} autoComplete="off" data-autofocus />
          </div>
          <p className="field-hint">Startet mit 10 Stimmungen und 7 Beispiel-Gewohnheiten, die du anpassen kannst.</p>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)} disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn" disabled={!newName.trim() || busy}>
              {busy ? "Anlegen…" : "Profil anlegen"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Profil umbenennen */}
      <Modal open={renameOpen} onClose={() => !busy && setRenameOpen(false)} title="Profil umbenennen" size="sm">
        <form onSubmit={submitRename} className="stack-form">
          <div className="field">
            <label className="field-label" htmlFor="profile-rename">
              Name
            </label>
            <input id="profile-rename" className="input" value={renameValue} onChange={(event) => setRenameValue(event.target.value)} maxLength={60} autoComplete="off" data-autofocus />
          </div>
          <div className="form-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setRenameOpen(false)} disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn" disabled={!renameValue.trim() || busy}>
              {busy ? "Speichern…" : "Speichern"}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteOpen}
        title="Profil löschen?"
        onClose={() => !busy && setDeleteOpen(false)}
        onConfirm={confirmDeleteProfile}
        busy={busy}
        confirmLabel="Profil endgültig löschen"
      >
        <p>
          Alle Einträge, Stimmungen, Gewohnheiten und Notizen von „{profile?.name}“ werden dauerhaft gelöscht. Exportiere vorher, wenn du sie behalten möchtest.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(importPayload)}
        title="Backup importieren?"
        onClose={() => !busy && setImportPayload(null)}
        onConfirm={confirmImport}
        busy={busy}
        danger={false}
        confirmLabel="Importieren"
      >
        <p>
          Der aktuelle Stand von „{profile?.name}“ wird durch die Datei ersetzt. Gefunden: {importPayload?.habits?.length || 0} Gewohnheiten, {importPayload?.activities?.length || 0} Aktivitäten, {importPayload?.notes?.length || 0} Notizen.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(tagDelete)}
        title="Tag löschen?"
        onClose={() => !busy && setTagDelete(null)}
        onConfirm={confirmTagDelete}
        busy={busy}
        confirmLabel="Tag löschen"
      >
        <p>„{tagDelete?.name}“ wird von allen Einträgen entfernt. Die Einträge selbst bleiben bestehen.</p>
      </ConfirmDialog>
    </div>
  );
}
