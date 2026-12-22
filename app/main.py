"""Habitus – moderner, selbstgehosteter Life-Tracker.

FastAPI-Backend mit SQLite, anonymen Profilen (kein Login), Export/Import und
Auslieferung des gebauten React/Vite-Frontends inkl. PWA-Assets.
"""
from __future__ import annotations

import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

APP_VERSION = "1.0.0"
APP_NAME = "habitus"
BASE_DIR = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("HABITUS_DB", BASE_DIR / "data" / "habitus.db"))
STATIC_DIR = Path(os.environ.get("HABITUS_STATIC", BASE_DIR / "web" / "dist"))

DEFAULT_EMOTIONS: list[tuple[str, str, str]] = [
    ("🤩", "Inspiriert", "#d99a2b"),
    ("😊", "Glücklich", "#e0a93a"),
    ("😌", "Ruhig", "#2f8f6b"),
    ("🙏", "Dankbar", "#7b63b0"),
    ("😮", "Überrascht", "#d9794a"),
    ("😴", "Müde", "#7c8fa8"),
    ("😣", "Gestresst", "#cc7a4f"),
    ("😢", "Traurig", "#5c82c2"),
    ("😠", "Wütend", "#c24a63"),
    ("😰", "Ängstlich", "#9669b8"),
]

DEFAULT_HABITS: list[tuple[str, str, bool, int]] = [
    ("💧", "Wasser trinken", True, 1),
    ("🏃", "Bewegung", True, 2),
    ("📚", "Lesen", True, 1),
    ("🧘", "Meditation", True, 1),
    ("🥗", "Gesund gegessen", True, 2),
    ("📱", "Zu viel gescrollt", False, 1),
    ("🍬", "Zucker", False, 1),
]

TAG_COLORS = ["#2f8f6b", "#5c82c2", "#7b63b0", "#d99a2b", "#c24a63", "#3d8f9e"]

SCHEMA = """
CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS emotions (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#2f8f6b',
    sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS habits (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    emoji TEXT NOT NULL DEFAULT '✨',
    is_good INTEGER NOT NULL DEFAULT 1,
    impact INTEGER NOT NULL DEFAULT 1 CHECK (impact BETWEEN 1 AND 3),
    amount_type TEXT NOT NULL DEFAULT 'check',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    habit_id TEXT REFERENCES habits(id) ON DELETE CASCADE,
    emotion_id TEXT REFERENCES emotions(id) ON DELETE CASCADE,
    note_id TEXT REFERENCES notes(id) ON DELETE CASCADE,
    amount REAL NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tags (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#2f8f6b',
    created_at TEXT NOT NULL,
    UNIQUE (profile_id, name)
);
CREATE TABLE IF NOT EXISTS activity_tags (
    activity_id TEXT NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (activity_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_activities_profile_date ON activities(profile_id, created_at);
CREATE INDEX IF NOT EXISTS idx_activities_habit ON activities(habit_id);
CREATE INDEX IF NOT EXISTS idx_activities_emotion ON activities(emotion_id);
CREATE INDEX IF NOT EXISTS idx_activities_note ON activities(note_id);
CREATE INDEX IF NOT EXISTS idx_notes_profile ON notes(profile_id);
"""


# ── Datenbank-Helfer ─────────────────────────────────────────────────────────
def utcnow() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def new_id() -> str:
    return secrets.token_hex(6)


@contextmanager
def opened_db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with opened_db() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA)


def normalize_dt(value: Optional[str]) -> str:
    """Akzeptiert ISO-8601 (Z oder Offset) und liefert UTC-ISO zurück."""
    if not value:
        return utcnow()
    try:
        raw = value.strip().replace("Z", "+00:00")
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        dt = dt.astimezone(timezone.utc)
    except (ValueError, AttributeError):
        raise HTTPException(status_code=422, detail="Ungültiges Datum (ISO-8601 erwartet).")
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


# ── Pydantic-Modelle ─────────────────────────────────────────────────────────
def _clean_text(value: str, label: str, max_len: int = 80) -> str:
    value = " ".join(str(value).split()).strip()
    if not value:
        raise ValueError(f"{label} darf nicht leer sein.")
    if len(value) > max_len:
        raise ValueError(f"{label} ist zu lang (max. {max_len} Zeichen).")
    return value


class ProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return _clean_text(v, "Profilname", 60)


class ProfileUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=60)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return _clean_text(v, "Profilname", 60)


class HabitCreate(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    emoji: str = Field(default="✨", max_length=16)
    isGood: bool = True
    impact: int = Field(default=1, ge=1, le=3)
    amountType: str = "check"

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        return _clean_text(v, "Name", 60)

    @field_validator("emoji")
    @classmethod
    def clean_emoji(cls, v: str) -> str:
        v = (v or "✨").strip()[:16]
        return v or "✨"


class HabitUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=60)
    emoji: Optional[str] = Field(default=None, max_length=16)
    isGood: Optional[bool] = None
    impact: Optional[int] = Field(default=None, ge=1, le=3)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_text(v, "Name", 60)

    @field_validator("emoji")
    @classmethod
    def clean_emoji(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return v.strip()[:16] or "✨"


class ActivityCreate(BaseModel):
    habitId: Optional[str] = None
    emotionId: Optional[str] = None
    amount: float = Field(default=1, gt=0, le=100)
    createdAt: Optional[str] = None
    tagIds: list[str] = Field(default_factory=list)


class ActivityUpdate(BaseModel):
    amount: Optional[float] = Field(default=None, gt=0, le=100)
    createdAt: Optional[str] = None
    tagIds: Optional[list[str]] = None


class NoteCreate(BaseModel):
    content: str = Field(min_length=1, max_length=5000)
    createdAt: Optional[str] = None
    tagIds: list[str] = Field(default_factory=list)

    @field_validator("content")
    @classmethod
    def clean_content(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Notiz darf nicht leer sein.")
        return v


class NoteUpdate(BaseModel):
    content: str = Field(min_length=1, max_length=5000)
    tagIds: Optional[list[str]] = None

    @field_validator("content")
    @classmethod
    def clean_content(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Notiz darf nicht leer sein.")
        return v


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=30)

    @field_validator("name")
    @classmethod
    def clean_name(cls, v: str) -> str:
        v = _clean_text(v, "Tag", 30).lstrip("#")
        if not v:
            raise ValueError("Tag darf nicht leer sein.")
        return v


# ── Zustandsaufbau ───────────────────────────────────────────────────────────
def _profile_row(conn: sqlite3.Connection, profile_id: str) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM profiles WHERE id = ?", (profile_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Profil nicht gefunden.")
    return row


def _clean_tag_ids(conn: sqlite3.Connection, profile_id: str, tag_ids: list[str]) -> list[str]:
    unique: list[str] = []
    for tid in tag_ids or []:
        if tid not in unique:
            unique.append(tid)
    if not unique:
        return []
    placeholders = ",".join("?" for _ in unique)
    rows = conn.execute(
        f"SELECT id FROM tags WHERE profile_id = ? AND id IN ({placeholders})",
        [profile_id, *unique],
    ).fetchall()
    found = {r["id"] for r in rows}
    missing = [t for t in unique if t not in found]
    if missing:
        raise HTTPException(status_code=400, detail="Unbekannter Tag.")
    return unique


def build_state(conn: sqlite3.Connection, profile_id: str) -> dict[str, Any]:
    profile = _profile_row(conn, profile_id)
    emotions = [
        {
            "id": r["id"],
            "emoji": r["emoji"],
            "name": r["name"],
            "color": r["color"],
            "sortOrder": r["sort_order"],
        }
        for r in conn.execute(
            "SELECT * FROM emotions WHERE profile_id = ? ORDER BY sort_order, name",
            (profile_id,),
        ).fetchall()
    ]
    habits = [
        {
            "id": r["id"],
            "name": r["name"],
            "emoji": r["emoji"],
            "isGood": bool(r["is_good"]),
            "impact": r["impact"],
            "amountType": r["amount_type"],
            "createdAt": r["created_at"],
        }
        for r in conn.execute(
            "SELECT * FROM habits WHERE profile_id = ? ORDER BY is_good DESC, created_at",
            (profile_id,),
        ).fetchall()
    ]
    tags = [
        {
            "id": r["id"],
            "name": r["name"],
            "color": r["color"],
            "createdAt": r["created_at"],
        }
        for r in conn.execute(
            "SELECT * FROM tags WHERE profile_id = ? ORDER BY name COLLATE NOCASE",
            (profile_id,),
        ).fetchall()
    ]
    activity_rows = conn.execute(
        "SELECT * FROM activities WHERE profile_id = ? ORDER BY created_at DESC",
        (profile_id,),
    ).fetchall()
    tag_links: dict[str, list[str]] = {}
    for r in conn.execute(
        """SELECT at.activity_id AS aid, at.tag_id AS tid
           FROM activity_tags at JOIN activities a ON a.id = at.activity_id
           WHERE a.profile_id = ?""",
        (profile_id,),
    ).fetchall():
        tag_links.setdefault(r["aid"], []).append(r["tid"])

    activities = [
        {
            "id": r["id"],
            "habitId": r["habit_id"],
            "emotionId": r["emotion_id"],
            "noteId": r["note_id"],
            "amount": r["amount"],
            "createdAt": r["created_at"],
            "tagIds": tag_links.get(r["id"], []),
        }
        for r in activity_rows
    ]

    note_tag_map: dict[str, list[str]] = {}
    for a in activities:
        if a["noteId"]:
            note_tag_map[a["noteId"]] = a["tagIds"]

    notes = [
        {
            "id": r["id"],
            "content": r["content"],
            "createdAt": r["created_at"],
            "updatedAt": r["updated_at"],
            "tagIds": note_tag_map.get(r["id"], []),
        }
        for r in conn.execute(
            "SELECT * FROM notes WHERE profile_id = ? ORDER BY created_at DESC",
            (profile_id,),
        ).fetchall()
    ]

    return {
        "profile": {
            "id": profile["id"],
            "name": profile["name"],
            "createdAt": profile["created_at"],
        },
        "emotions": emotions,
        "habits": habits,
        "notes": notes,
        "activities": activities,
        "tags": tags,
    }


def _seed_profile(conn: sqlite3.Connection, profile_id: str) -> None:
    now = utcnow()
    for order, (emoji, name, color) in enumerate(DEFAULT_EMOTIONS):
        conn.execute(
            "INSERT INTO emotions (id, profile_id, emoji, name, color, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
            (new_id(), profile_id, emoji, name, color, order),
        )
    for emoji, name, is_good, impact in DEFAULT_HABITS:
        conn.execute(
            "INSERT INTO habits (id, profile_id, name, emoji, is_good, impact, amount_type, created_at) VALUES (?, ?, ?, ?, ?, ?, 'check', ?)",
            (new_id(), profile_id, name, emoji, 1 if is_good else 0, impact, now),
        )


def create_profile(conn: sqlite3.Connection, name: str) -> str:
    profile_id = new_id()
    now = utcnow()
    conn.execute(
        "INSERT INTO profiles (id, name, created_at) VALUES (?, ?, ?)",
        (profile_id, name, now),
    )
    _seed_profile(conn, profile_id)
    return profile_id


# ── FastAPI-App ──────────────────────────────────────────────────────────────
app = FastAPI(title="Habitus", version=APP_VERSION, docs_url="/api/docs", redoc_url=None)


@app.on_event("startup")
def _startup() -> None:
    init_db()


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return response


@app.api_route("/health", methods=["GET", "HEAD"])
def health() -> dict[str, Any]:
    return {"status": "ok", "app": APP_NAME, "version": APP_VERSION, "time": utcnow()}


@app.get("/api/profiles")
def list_profiles() -> dict[str, Any]:
    with opened_db() as conn:
        rows = conn.execute(
            """SELECT p.id, p.name, p.created_at,
                      (SELECT COUNT(*) FROM activities a WHERE a.profile_id = p.id) AS activity_count,
                      (SELECT MAX(created_at) FROM activities a WHERE a.profile_id = p.id) AS last_activity
               FROM profiles p ORDER BY p.created_at"""
        ).fetchall()
    return {
        "profiles": [
            {
                "id": r["id"],
                "name": r["name"],
                "createdAt": r["created_at"],
                "activityCount": r["activity_count"],
                "lastActivityAt": r["last_activity"],
            }
            for r in rows
        ]
    }


@app.post("/api/profiles", status_code=201)
def post_profile(payload: ProfileCreate) -> dict[str, Any]:
    with opened_db() as conn:
        profile_id = create_profile(conn, payload.name)
        return build_state(conn, profile_id)


@app.patch("/api/profiles/{profile_id}")
def patch_profile(profile_id: str, payload: ProfileUpdate) -> dict[str, Any]:
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        conn.execute("UPDATE profiles SET name = ? WHERE id = ?", (payload.name, profile_id))
        return build_state(conn, profile_id)["profile"]


@app.delete("/api/profiles/{profile_id}")
def delete_profile(profile_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        conn.execute("DELETE FROM profiles WHERE id = ?", (profile_id,))
    return {"ok": True}


@app.get("/api/profiles/{profile_id}/state")
def get_state(profile_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        return build_state(conn, profile_id)


# ── Aktivitäten ──────────────────────────────────────────────────────────────
@app.post("/api/profiles/{profile_id}/activities", status_code=201)
def post_activity(profile_id: str, payload: ActivityCreate) -> dict[str, Any]:
    if not payload.habitId and not payload.emotionId:
        raise HTTPException(status_code=422, detail="habitId oder emotionId ist erforderlich.")
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        if payload.habitId:
            row = conn.execute(
                "SELECT id FROM habits WHERE id = ? AND profile_id = ?",
                (payload.habitId, profile_id),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=400, detail="Gewohnheit nicht gefunden.")
        if payload.emotionId:
            row = conn.execute(
                "SELECT id FROM emotions WHERE id = ? AND profile_id = ?",
                (payload.emotionId, profile_id),
            ).fetchone()
            if not row:
                raise HTTPException(status_code=400, detail="Emotion nicht gefunden.")
        tag_ids = _clean_tag_ids(conn, profile_id, payload.tagIds)
        activity_id = new_id()
        created_at = normalize_dt(payload.createdAt)
        conn.execute(
            "INSERT INTO activities (id, profile_id, habit_id, emotion_id, note_id, amount, created_at) VALUES (?, ?, ?, ?, NULL, ?, ?)",
            (activity_id, profile_id, payload.habitId, payload.emotionId, payload.amount, created_at),
        )
        for tid in tag_ids:
            conn.execute(
                "INSERT INTO activity_tags (activity_id, tag_id) VALUES (?, ?)",
                (activity_id, tid),
            )
        return {
            "id": activity_id,
            "habitId": payload.habitId,
            "emotionId": payload.emotionId,
            "noteId": None,
            "amount": payload.amount,
            "createdAt": created_at,
            "tagIds": tag_ids,
        }


@app.patch("/api/activities/{activity_id}")
def patch_activity(activity_id: str, payload: ActivityUpdate) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Aktivität nicht gefunden.")
        profile_id = row["profile_id"]
        updates: dict[str, Any] = {}
        if payload.amount is not None:
            updates["amount"] = payload.amount
        if payload.createdAt is not None:
            updates["created_at"] = normalize_dt(payload.createdAt)
        if updates:
            sets = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(
                f"UPDATE activities SET {sets} WHERE id = ?",
                [*updates.values(), activity_id],
            )
        if payload.tagIds is not None:
            tag_ids = _clean_tag_ids(conn, profile_id, payload.tagIds)
            conn.execute("DELETE FROM activity_tags WHERE activity_id = ?", (activity_id,))
            for tid in tag_ids:
                conn.execute(
                    "INSERT INTO activity_tags (activity_id, tag_id) VALUES (?, ?)",
                    (activity_id, tid),
                )
        state = build_state(conn, profile_id)
        return next(a for a in state["activities"] if a["id"] == activity_id)


@app.delete("/api/activities/{activity_id}")
def delete_activity(activity_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT * FROM activities WHERE id = ?", (activity_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Aktivität nicht gefunden.")
        note_id = row["note_id"]
        conn.execute("DELETE FROM activities WHERE id = ?", (activity_id,))
        if note_id:
            still = conn.execute(
                "SELECT 1 FROM activities WHERE note_id = ?", (note_id,)
            ).fetchone()
            if not still:
                conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
    return {"ok": True}


# ── Notizen (Journal) ────────────────────────────────────────────────────────
@app.post("/api/profiles/{profile_id}/notes", status_code=201)
def post_note(profile_id: str, payload: NoteCreate) -> dict[str, Any]:
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        tag_ids = _clean_tag_ids(conn, profile_id, payload.tagIds)
        now = normalize_dt(payload.createdAt)
        note_id = new_id()
        activity_id = new_id()
        conn.execute(
            "INSERT INTO notes (id, profile_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
            (note_id, profile_id, payload.content, now, now),
        )
        conn.execute(
            "INSERT INTO activities (id, profile_id, habit_id, emotion_id, note_id, amount, created_at) VALUES (?, ?, NULL, NULL, ?, 1, ?)",
            (activity_id, profile_id, note_id, now),
        )
        for tid in tag_ids:
            conn.execute(
                "INSERT INTO activity_tags (activity_id, tag_id) VALUES (?, ?)",
                (activity_id, tid),
            )
        return {
            "id": note_id,
            "content": payload.content,
            "createdAt": now,
            "updatedAt": now,
            "tagIds": tag_ids,
            "activityId": activity_id,
        }


@app.patch("/api/notes/{note_id}")
def patch_note(note_id: str, payload: NoteUpdate) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT * FROM notes WHERE id = ?", (note_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Notiz nicht gefunden.")
        now = utcnow()
        conn.execute(
            "UPDATE notes SET content = ?, updated_at = ? WHERE id = ?",
            (payload.content, now, note_id),
        )
        if payload.tagIds is not None:
            tag_ids = _clean_tag_ids(conn, row["profile_id"], payload.tagIds)
            act = conn.execute(
                "SELECT id FROM activities WHERE note_id = ?", (note_id,)
            ).fetchone()
            if act:
                conn.execute(
                    "DELETE FROM activity_tags WHERE activity_id = ?", (act["id"],)
                )
                for tid in tag_ids:
                    conn.execute(
                        "INSERT INTO activity_tags (activity_id, tag_id) VALUES (?, ?)",
                        (act["id"], tid),
                    )
        return {
            "id": note_id,
            "content": payload.content,
            "createdAt": row["created_at"],
            "updatedAt": now,
        }


@app.delete("/api/notes/{note_id}")
def delete_note(note_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT id FROM notes WHERE id = ?", (note_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Notiz nicht gefunden.")
        conn.execute("DELETE FROM notes WHERE id = ?", (note_id,))
    return {"ok": True}


# ── Tags ─────────────────────────────────────────────────────────────────────
@app.post("/api/profiles/{profile_id}/tags", status_code=201)
def post_tag(profile_id: str, payload: TagCreate) -> dict[str, Any]:
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        existing = conn.execute(
            "SELECT * FROM tags WHERE profile_id = ? AND name = ? COLLATE NOCASE",
            (profile_id, payload.name),
        ).fetchone()
        if existing:
            return {
                "id": existing["id"],
                "name": existing["name"],
                "color": existing["color"],
                "createdAt": existing["created_at"],
            }
        count = conn.execute(
            "SELECT COUNT(*) AS c FROM tags WHERE profile_id = ?", (profile_id,)
        ).fetchone()["c"]
        tag_id = new_id()
        now = utcnow()
        color = TAG_COLORS[count % len(TAG_COLORS)]
        conn.execute(
            "INSERT INTO tags (id, profile_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
            (tag_id, profile_id, payload.name, color, now),
        )
        return {"id": tag_id, "name": payload.name, "color": color, "createdAt": now}


@app.delete("/api/tags/{tag_id}")
def delete_tag(tag_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT id FROM tags WHERE id = ?", (tag_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Tag nicht gefunden.")
        conn.execute("DELETE FROM tags WHERE id = ?", (tag_id,))
    return {"ok": True}


# ── Gewohnheiten ─────────────────────────────────────────────────────────────
@app.post("/api/profiles/{profile_id}/habits", status_code=201)
def post_habit(profile_id: str, payload: HabitCreate) -> dict[str, Any]:
    with opened_db() as conn:
        _profile_row(conn, profile_id)
        habit_id = new_id()
        now = utcnow()
        conn.execute(
            "INSERT INTO habits (id, profile_id, name, emoji, is_good, impact, amount_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (
                habit_id,
                profile_id,
                payload.name,
                payload.emoji,
                1 if payload.isGood else 0,
                payload.impact,
                payload.amountType if payload.amountType in {"check", "amount", "timer"} else "check",
                now,
            ),
        )
        return {
            "id": habit_id,
            "name": payload.name,
            "emoji": payload.emoji,
            "isGood": payload.isGood,
            "impact": payload.impact,
            "amountType": payload.amountType,
            "createdAt": now,
        }


@app.patch("/api/habits/{habit_id}")
def patch_habit(habit_id: str, payload: HabitUpdate) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT * FROM habits WHERE id = ?", (habit_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Gewohnheit nicht gefunden.")
        updates: dict[str, Any] = {}
        if payload.name is not None:
            updates["name"] = payload.name
        if payload.emoji is not None:
            updates["emoji"] = payload.emoji
        if payload.isGood is not None:
            updates["is_good"] = 1 if payload.isGood else 0
        if payload.impact is not None:
            updates["impact"] = payload.impact
        if updates:
            sets = ", ".join(f"{k} = ?" for k in updates)
            conn.execute(f"UPDATE habits SET {sets} WHERE id = ?", [*updates.values(), habit_id])
        state = build_state(conn, row["profile_id"])
        return next(h for h in state["habits"] if h["id"] == habit_id)


@app.delete("/api/habits/{habit_id}")
def delete_habit(habit_id: str) -> dict[str, Any]:
    with opened_db() as conn:
        row = conn.execute("SELECT id FROM habits WHERE id = ?", (habit_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Gewohnheit nicht gefunden.")
        conn.execute("DELETE FROM habits WHERE id = ?", (habit_id,))
    return {"ok": True}


# ── Export / Import ──────────────────────────────────────────────────────────
@app.get("/api/profiles/{profile_id}/export")
def export_profile(profile_id: str) -> JSONResponse:
    with opened_db() as conn:
        state = build_state(conn, profile_id)
    payload = {
        "app": APP_NAME,
        "version": 1,
        "exportedAt": utcnow(),
        "profile": {"name": state["profile"]["name"]},
        "emotions": state["emotions"],
        "habits": state["habits"],
        "notes": [n for n in state["notes"]],
        "activities": state["activities"],
        "tags": state["tags"],
    }
    return JSONResponse(
        payload,
        headers={
            "Content-Disposition": f'attachment; filename="habitus-{profile_id}.json"'
        },
    )


def _as_list(payload: dict[str, Any], key: str) -> list[dict[str, Any]]:
    value = payload.get(key, [])
    if not isinstance(value, list):
        raise HTTPException(status_code=400, detail=f"Importdaten: '{key}' muss eine Liste sein.")
    return [item for item in value if isinstance(item, dict)]


@app.post("/api/profiles/{profile_id}/import")
async def import_profile(profile_id: str, request: Request) -> dict[str, Any]:
    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Importdaten sind kein gültiges JSON.")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Importdaten müssen ein JSON-Objekt sein.")

    emotions_in = _as_list(payload, "emotions")
    habits_in = _as_list(payload, "habits")
    notes_in = _as_list(payload, "notes")
    activities_in = _as_list(payload, "activities")
    tags_in = _as_list(payload, "tags")
    profile_in = payload.get("profile") if isinstance(payload.get("profile"), dict) else {}

    def text(value: Any, default: str = "", max_len: int = 5000) -> str:
        return str(value if value is not None else default)[:max_len]

    with opened_db() as conn:
        _profile_row(conn, profile_id)
        try:
            conn.execute("DELETE FROM activity_tags WHERE activity_id IN (SELECT id FROM activities WHERE profile_id = ?)", (profile_id,))
            conn.execute("DELETE FROM activities WHERE profile_id = ?", (profile_id,))
            conn.execute("DELETE FROM notes WHERE profile_id = ?", (profile_id,))
            conn.execute("DELETE FROM habits WHERE profile_id = ?", (profile_id,))
            conn.execute("DELETE FROM emotions WHERE profile_id = ?", (profile_id,))
            conn.execute("DELETE FROM tags WHERE profile_id = ?", (profile_id,))

            for idx, tag in enumerate(tags_in):
                tid = text(tag.get("id"), new_id(), 64) or new_id()
                name = text(tag.get("name"), f"tag{idx + 1}", 30).strip() or f"tag{idx + 1}"
                conn.execute(
                    "INSERT OR IGNORE INTO tags (id, profile_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)",
                    (tid, profile_id, name, text(tag.get("color"), TAG_COLORS[idx % len(TAG_COLORS)], 16), normalize_dt(tag.get("createdAt"))),
                )
            for idx, emo in enumerate(emotions_in):
                eid = text(emo.get("id"), new_id(), 64) or new_id()
                conn.execute(
                    "INSERT OR IGNORE INTO emotions (id, profile_id, emoji, name, color, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
                    (
                        eid,
                        profile_id,
                        text(emo.get("emoji"), "🙂", 16) or "🙂",
                        text(emo.get("name"), "Emotion", 60) or "Emotion",
                        text(emo.get("color"), "#2f8f6b", 16),
                        int(emo.get("sortOrder") or idx),
                    ),
                )
            for habit in habits_in:
                hid = text(habit.get("id"), new_id(), 64) or new_id()
                impact = habit.get("impact", 1)
                try:
                    impact = max(1, min(3, int(impact)))
                except (TypeError, ValueError):
                    impact = 1
                conn.execute(
                    "INSERT OR IGNORE INTO habits (id, profile_id, name, emoji, is_good, impact, amount_type, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (
                        hid,
                        profile_id,
                        text(habit.get("name"), "Gewohnheit", 60) or "Gewohnheit",
                        text(habit.get("emoji"), "✨", 16) or "✨",
                        1 if habit.get("isGood", True) else 0,
                        impact,
                        "check",
                        normalize_dt(habit.get("createdAt")),
                    ),
                )
            for note in notes_in:
                nid = text(note.get("id"), new_id(), 64) or new_id()
                created = normalize_dt(note.get("createdAt"))
                conn.execute(
                    "INSERT OR IGNORE INTO notes (id, profile_id, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                    (nid, profile_id, text(note.get("content"), "", 5000), created, normalize_dt(note.get("updatedAt"))),
                )
            emotion_ids = {r["id"] for r in conn.execute("SELECT id FROM emotions WHERE profile_id = ?", (profile_id,)).fetchall()}
            habit_ids = {r["id"] for r in conn.execute("SELECT id FROM habits WHERE profile_id = ?", (profile_id,)).fetchall()}
            note_ids = {r["id"] for r in conn.execute("SELECT id FROM notes WHERE profile_id = ?", (profile_id,)).fetchall()}
            tag_ids = {r["id"] for r in conn.execute("SELECT id FROM tags WHERE profile_id = ?", (profile_id,)).fetchall()}
            for act in activities_in:
                aid = text(act.get("id"), new_id(), 64) or new_id()
                habit_id = act.get("habitId") if act.get("habitId") in habit_ids else None
                emotion_id = act.get("emotionId") if act.get("emotionId") in emotion_ids else None
                note_id = act.get("noteId") if act.get("noteId") in note_ids else None
                if not any((habit_id, emotion_id, note_id)):
                    continue
                try:
                    amount = max(0.01, min(100.0, float(act.get("amount") or 1)))
                except (TypeError, ValueError):
                    amount = 1.0
                conn.execute(
                    "INSERT OR IGNORE INTO activities (id, profile_id, habit_id, emotion_id, note_id, amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (aid, profile_id, habit_id, emotion_id, note_id, amount, normalize_dt(act.get("createdAt"))),
                )
                for tid in act.get("tagIds") or []:
                    if tid in tag_ids:
                        conn.execute(
                            "INSERT OR IGNORE INTO activity_tags (activity_id, tag_id) VALUES (?, ?)",
                            (aid, tid),
                        )
            new_name = profile_in.get("name")
            if isinstance(new_name, str) and new_name.strip():
                conn.execute(
                    "UPDATE profiles SET name = ? WHERE id = ?",
                    (_clean_text(new_name, "Profilname", 60), profile_id),
                )
            return build_state(conn, profile_id)
        except HTTPException:
            raise
        except (sqlite3.Error, ValueError, TypeError) as exc:
            raise HTTPException(status_code=400, detail=f"Importdaten sind ungültig: {exc}") from exc


# ── Frontend (PWA) ausliefern ────────────────────────────────────────────────
if (STATIC_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")

NO_CACHE = {"Cache-Control": "no-cache, no-store, must-revalidate"}


def _static_file(rel: str, media_type: str | None = None, headers: dict[str, str] | None = None) -> FileResponse:
    target = (STATIC_DIR / rel).resolve()
    if not str(target).startswith(str(STATIC_DIR.resolve())) or not target.is_file():
        raise HTTPException(status_code=404, detail="Datei nicht gefunden.")
    return FileResponse(target, media_type=media_type, headers=headers or {})


@app.api_route("/manifest.webmanifest", methods=["GET", "HEAD"], include_in_schema=False)
def manifest_file() -> FileResponse:
    return _static_file("manifest.webmanifest", "application/manifest+json", NO_CACHE)


@app.api_route("/sw.js", methods=["GET", "HEAD"], include_in_schema=False)
def service_worker_file() -> FileResponse:
    return _static_file("sw.js", "application/javascript", NO_CACHE)


@app.api_route("/favicon.svg", methods=["GET", "HEAD"], include_in_schema=False)
def favicon_svg() -> FileResponse:
    return _static_file("favicon.svg", "image/svg+xml", {"Cache-Control": "public, max-age=86400"})


@app.api_route("/favicon.ico", methods=["GET", "HEAD"], include_in_schema=False)
def favicon_ico() -> FileResponse:
    ico = STATIC_DIR / "favicon.ico"
    if ico.is_file():
        return _static_file("favicon.ico", "image/x-icon", {"Cache-Control": "public, max-age=86400"})
    return _static_file("icons/favicon-32.png", "image/png")


@app.api_route("/icons/{name}", methods=["GET", "HEAD"], include_in_schema=False)
def icon_file(name: str) -> FileResponse:
    if not name or "/" in name or "\\" in name or ".." in name:
        raise HTTPException(status_code=404, detail="Datei nicht gefunden.")
    return _static_file(f"icons/{name}", headers={"Cache-Control": "public, max-age=86400"})


@app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
def spa_fallback(full_path: str) -> Any:
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="Nicht gefunden.")
    # Direkt vorhandene Dateien (z. B. robots.txt) ausliefern, sonst SPA-Index.
    if full_path:
        target = (STATIC_DIR / full_path).resolve()
        if str(target).startswith(str(STATIC_DIR.resolve())) and target.is_file():
            return FileResponse(target)
    index = STATIC_DIR / "index.html"
    if not index.is_file():
        return JSONResponse(
            {"detail": "Frontend noch nicht gebaut (web/dist fehlt).", "version": APP_VERSION},
            status_code=503,
        )
    return FileResponse(index, media_type="text/html", headers=NO_CACHE)
