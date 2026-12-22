async function request(path, { method = "GET", body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  let response;
  try {
    response = await fetch(path, {
      method,
      signal: controller.signal,
      headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err?.name === "AbortError") throw new Error("Der Server antwortet nicht.");
    throw new Error("Server nicht erreichbar. Bitte Verbindung prüfen.");
  }
  clearTimeout(timer);

  if (!response.ok) {
    let detail = `Fehler ${response.status}`;
    try {
      const data = await response.json();
      if (typeof data?.detail === "string") detail = data.detail;
      else if (Array.isArray(data?.detail))
        detail = data.detail.map((d) => d.msg || "Ungültige Eingabe").join(", ");
    } catch {
      /* Antwort war kein JSON */
    }
    if (response.status === 404) detail = detail || "Nicht gefunden.";
    throw new Error(detail);
  }
  if (response.status === 204) return null;
  return response.json();
}

export const api = {
  health: () => request("/health"),
  listProfiles: () => request("/api/profiles"),
  createProfile: (name) => request("/api/profiles", { method: "POST", body: { name } }),
  renameProfile: (id, name) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, { method: "PATCH", body: { name } }),
  deleteProfile: (id) =>
    request(`/api/profiles/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getState: (id) => request(`/api/profiles/${encodeURIComponent(id)}/state`),
  addActivity: (profileId, data) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/activities`, {
      method: "POST",
      body: data,
    }),
  updateActivity: (id, data) =>
    request(`/api/activities/${encodeURIComponent(id)}`, { method: "PATCH", body: data }),
  deleteActivity: (id) =>
    request(`/api/activities/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addNote: (profileId, data) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/notes`, { method: "POST", body: data }),
  updateNote: (id, data) =>
    request(`/api/notes/${encodeURIComponent(id)}`, { method: "PATCH", body: data }),
  deleteNote: (id) => request(`/api/notes/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addHabit: (profileId, data) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/habits`, { method: "POST", body: data }),
  updateHabit: (id, data) =>
    request(`/api/habits/${encodeURIComponent(id)}`, { method: "PATCH", body: data }),
  deleteHabit: (id) => request(`/api/habits/${encodeURIComponent(id)}`, { method: "DELETE" }),
  addTag: (profileId, name) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/tags`, {
      method: "POST",
      body: { name },
    }),
  deleteTag: (id) => request(`/api/tags/${encodeURIComponent(id)}`, { method: "DELETE" }),
  exportProfile: (profileId) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/export`),
  importProfile: (profileId, payload) =>
    request(`/api/profiles/${encodeURIComponent(profileId)}/import`, {
      method: "POST",
      body: payload,
    }),
};
