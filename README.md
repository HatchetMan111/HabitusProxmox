# Habitus – Proxmox VE One-Liner Installer

Ein-Klick-Installer für **Habitus**, einen selbstgehosteten Life-Tracker mit moderner
Web-UI: Stimmungen, gute und schlechte Gewohnheiten, kurze Tagebuch-Notizen mit Tags,
Verlauf, Statistik (Tagesbalance, Streaks, 14-Tage-Trend, 12-Wochen-Heatmap) und
mehrere anonyme Profile – deutschsprachig, ohne Cloud, ohne Login, offline-fähig.

> Inspiriert vom Open-Source-Projekt
> [AndromedaTechnology/habitus](https://github.com/AndromedaTechnology/habitus)
> (Vue 2/Vuetify, MIT). Dieses Repo liefert dazu einen Proxmox-Installer **und eine neu
> gebaute, moderne React/Vite-PWA** statt der in die Jahre gekommenen Upstream-Oberfläche.

## Architektur

| Teil | Technik |
|---|---|
| Backend | Python 3 + FastAPI 0.115 + Uvicorn 0.34, SQLite (stdlib `sqlite3`) |
| Frontend | React 18 + Vite 5 + React Router + `lucide-react`, eigene SVG-Charts |
| UI | Deutsche Oberfläche, warmes Editorial-Design (Waldgrün/Amber/Pergament), Serif-Überschriften, Hell/Dunkel/System-Umschalter |
| Layout | Mobile 320–430 px (Bottom-Nav + Sticky-Topbar) und Desktop 1024–1920 px (Sidebar + mehrspaltige Grids) |
| PWA | Manifest, Icons 192/512/maskable + Apple-Touch 180, eigener Service Worker (App-Shell offline, `/api/*` nie gecacht) |
| Daten | `/opt/habitus/data/habitus.db`, JSON-Export/Import pro Profil |

**Routen:** `/` (Heute), `/verlauf`, `/gewohnheiten`, `/gewohnheiten/:id`,
`/statistik`, `/profil`. **API:** `/health`, `/api/profiles*`, `/api/activities/*`,
`/api/notes/*`, `/api/habits/*`, `/api/tags/*`, `/api/docs`.

## Voraussetzungen

1. **Proxmox VE** (getestet auf PVE 9.1; Debian-13-Template wird bevorzugt, Debian 12 als Fallback).
2. Internetzugang des Hosts und des Containers (Template, GitHub, PyPI, npm).
3. Port 8080 im LAN. Keine Portfreigabe ins Internet – für Fernzugriff HTTPS-Reverse-Proxy davorsetzen.

## Installation (Einzeiler, auf dem Proxmox-Host als root)

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)"
```

Quelle: `install/habitus.sh` in diesem Repo (Raw-Link auf `main`). Kein blindes `curl | bash`:
das Script legt einen unprivilegierten LXC-Container an, installiert Node 22 (nur zum Bauen),
baut die React-PWA, richtet eine Python-venv ein, installiert die systemd-Unit `habitus.service`
unter dem Systemuser `habitus` und prüft die Web-UI per HTTP.

Optionen werden hinter dem schließenden Anführungszeichen mit `--` übergeben:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)" -- \
  --id 125 --ip 192.168.1.50/24 --gateway 192.168.1.1
```

### Was das Script tut

1. Prüft Root-Rechte und Proxmox-Werkzeuge (`pct`, `pvesm`, `pveam`, `pvesh`, `qm`).
2. Fragt im Interaktiven Modus ID, Hostname, CPU, RAM, Disk, Storage, optionale statische IP und Root-Passwort ab (leer = automatisch generieren).
3. Wählt den Storage automatisch: **Thin-Pools (`lvmthin`, `zfspool`, `btrfs`) nur mit Reserve** (mindestens 25 % bzw. 5 GB müssen nach der Disk frei bleiben), sonst `dir`/`lvm` mit genug Platz; sonst Abbruch vor `pct create`.
4. Lädt bei Bedarf das Debian-13-Template (`local`), Fallback Debian 12.
5. Erstellt einen **unprivilegierten** Container (`nesting=1,keyctl=1`, `onboot=1`, `--start 1`, `--ostype debian`, Bridge `vmbr0`, DHCP oder statische IP) mit der nächsten freien ID (`pvesh get /cluster/nextid`).
6. Im Container: `apt-get`, Node 22 (NodeSource, Fallback Debian-Paket), `git clone` dieses Repos, `npm ci && npm run build`, Python-venv + `requirements.txt`, Systemuser `habitus`.
7. Rechte: Code unter `/opt/habitus` gehört `root` (Dienst kann ihn nicht schreiben), nur `/opt/habitus/data` gehört `habitus:habitus`; `/etc/habitus/habitus.env` hat Modus `600`.
8. Installiert und startet `habitus.service` (Uvicorn auf `0.0.0.0:8080`, gehärtete Unit).
9. Verifiziert `systemctl is-active habitus`, `GET /health`, SPA-Routen, Manifest, Service Worker, alle Icons und `/api/profiles` vom Host aus, inklusive `Cache-Control` für `sw.js`/Manifest.
10. Gibt Zusammenfassung mit URL, Ressourcen, Root-Passwort (falls generiert) und Update-Kommando aus.

### Optionen

| Option | Standard | Bedeutung |
|---|---|---|
| `--id <CTID>` | nächste freie ID | Container-ID |
| `--cores <N>` | `2` | vCPU-Kerne |
| `--memory <MB>` | `2048` | RAM in MB (Swap = RAM) |
| `--disk <GB>` | `4` | Disk in GB |
| `--storage <NAME>` | automatisch | Storage für rootfs (Thin-Pool nur mit Reserve) |
| `--bridge <BRIDGE>` | `vmbr0` | Netzwerk-Bridge |
| `--ip <CIDR>` | DHCP | statische IP, z. B. `192.168.1.50/24` (braucht `--gateway`) |
| `--gateway <IP>` | – | Gateway bei statischer IP |
| `--hostname <NAME>` | `habitus` | Container-Hostname (auch für Auto-Erkennung bei `--update`/`--status`) |
| `--root-pw <PW>` | automatisch generiert | Root-Passwort des Containers (mind. 5 Zeichen) |
| `--update` | – | bestehende Installation aktualisieren (CT per Hostname `habitus` oder `--id`; DB-Backup, Code, Rebuild, Verifikation; Daten bleiben erhalten) |
| `--status` | – | Status, Service, Version, DB-Größe, Backups, IP und HTTP-Checks anzeigen |
| `--non-interactive` | – | keine Rückfragen; Defaults, Optionen und Umgebungsvariablen (`CTID`, `CPU`, `RAM`, `DISK`, `STORAGE`, `BRIDGE`, `STATIC_IP`, `GATEWAY`, `CT_HOSTNAME`, `CT_PASSWORD`) nutzen |
| `--debug` | – | `set -x` (vollständiger Bash-Trace) |
| `-h`, `--help` | – | Hilfe |

### Ressourcen

| Lastprofil | vCPU | RAM | Disk |
|---|---|---|---|
| leicht (statisch/Go, wenig Traffic) | 1 | 512–1024 MB | 4 GB |
| **mittel (Python/FastAPI + React-UI) – Standard hier** | **2** | **2048 MB** | **4 GB** (Build + venv + Daten) |
| daten-/buildintensiv | 2–4 | 4096 MB+ | 8–16 GB |

## Update, Status, Deinstallation

```bash
# Update über denselben veröffentlichten Einzeiler (erkennt den Container per Hostname habitus)
bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)" -- --update
# falls der Hostname geändert wurde:
bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)" -- --update --id 125

# Status
bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)" -- --status
```

Beim Update wird zuerst die SQLite-DB konsistent nach `/opt/habitus/data/backups/`
gesichert (max. 5 Backups), danach Code aktualisiert, Frontend neu gebaut, die venv
aktualisiert und der Dienst neu gestartet – `/etc/habitus/habitus.env` und die Daten
bleiben unangetastet.

```bash
# Deinstallation (nur den eigenen Container, nichts anderes anfassen)
pct stop <CTID> && pct destroy <CTID> --purge
# Storage freigeben/prüfen
pvesm status --content rootdir
```

## UI & PWA

- **Mobile** (320/360/375/390/414/430 px): kein horizontales Scrollen, Bottom-Nav mit
  `safe-area-inset-bottom`, alle Touch-Ziele ≥ 40 px, Eingabefelder mit 16 px Schrift
  (kein iOS-Safari-Auto-Zoom), gewollte Scroller (Wochenstreifen, Filter-Chips) gekapselt.
- **Desktop/Tablet** (768/1024/1280/1440/1920 px): Sidebar ab 1024 px, mehrspaltige
  Grids, `:focus-visible`, Hover nur auf hover-fähigen Geräten.
- **PWA-Bausteine**: `/manifest.webmanifest` (`display: standalone`, `start_url: /`,
  `theme_color`, `background_color`, Icons 192/512/maskable), `apple-touch-icon` 180,
  Favicon, Viewport `viewport-fit=cover`, Apple-Metas, Service Worker `/sw.js`
  (versionierter Cache `habitus-v1`, App-Shell + Bundles + Icons, SPA-Navigation auf
  `/index.html`, `/api/*` und `/health` nie gecacht, Manifest/sw.js mit
  `no-cache, no-store, must-revalidate`).
- **Wichtig – Secure Context:** Service Worker und Chrome-Install-Prompt funktionieren nur
  über **HTTPS oder `localhost`**. `http://<CT-IP>:8080` im LAN ist kein Secure Context:
  App, Manifest und Icons funktionieren normal, auf iOS/Android lässt sich die Seite per
  „Zum Home-Bildschirm hinzufügen“ ablegen, aber **vollständige PWA-Installierbarkeit**
  (Offline-Cache, Install-Prompt) braucht einen HTTPS-Reverse-Proxy (Caddy/nginx, interne
  CA oder Tailscale) bzw. einen Test über SSH-Tunnel auf `localhost`:

  ```bash
  ssh -L 8080:<CT-IP>:8080 root@10.120.1.11
  # dann im Browser: http://localhost:8080  (Secure Context → Service Worker aktiv)
  ```

  Die Profilseite zeigt den Service-Worker-Status an und weist im LAN-HTTP-Modus auf diese
  Einschränkung hin.

## Sicherheit & Backup

- Unprivilegierter LXC, App als Systemuser `habitus`, gehärtete systemd-Unit
  (`ProtectSystem=strict`, `NoNewPrivileges`, `PrivateTmp`, `CapabilityBoundingSet=`),
  Code root-owned (vom Dienst nicht beschreibbar).
- Keine Secrets im Repo; `/etc/habitus/habitus.env` ist `root:root` mit Modus `600`.
- Generiertes Root-Passwort wird nur einmal in der Zusammenfassung angezeigt und im
  Installer-Log (`/tmp/habitus-installer-*.log`) gespeichert – danach löschen und im
  Container mit `passwd` ändern.
- **Vorher** Snapshot/Backup der PVE-Konfiguration bzw. der vorhandenen CTs/VMs anlegen.
  Das Script legt nur einen neuen Container an und ändert keine fremden CTs/VMs.
- Daten-Backup: In der App unter **Profil → Export** (JSON) oder Container-Snapshot;
  `--update` sichert die DB automatisch.
- Keine Portfreigabe ins Internet; für Fernzugriff HTTPS-Reverse-Proxy mit Auth.

## Stolpersteine auf LXC

| Thema | Lösung hier |
|---|---|
| systemd | Debian-13/12-Template bringt systemd mit |
| Rechte/User | eigener Systemuser `habitus`, root-owned Code, nur Datenverzeichnis beschreibbar |
| Port 8080 | unprivilegiert bindbar (kein Port < 1024) |
| Zeitzone | Template ggf. UTC – bei Bedarf `pct exec <ID> -- timedatectl set-timezone Europe/Berlin` |
| Firewall | Port 8080 im LAN erlauben (PVE-Firewall/ufw im CT) |
| PWA im LAN | `http://<CT-IP>:8080` ist kein Secure Context → HTTPS-Proxy oder SSH-Tunnel auf `localhost` |
| Manifest/Icons 404 | Backend liefert `/manifest.webmanifest`, `/sw.js`, `/icons/*`, `/favicon.svg` vor dem SPA-Fallback mit korrektem Content-Type aus (vom Installer geprüft) |
| Node-Build | Node 22 via NodeSource; falls nicht erreichbar, Debian-`nodejs` als Fallback; Node bleibt für `--update` installiert |

## Tests & Verifikation

- **Community-Script-Check** (2026-12-22): kein offizielles Script vorhanden –
  `https://raw.githubusercontent.com/community-scripts/ProxmoxVE/main/ct/habitus.sh` → HTTP 404.
- **Mock-Harness** (`bash harness/run.sh`, 195 Prüfungen): alle grün – u. a. Storage-Wahl
  (Thin-Pool-Reserve), Template-Wahl (Debian 13/12, Download), `pct create`-Argumente
  (unprivileged, `nesting=1,keyctl=1`, `onboot=1`), Verifikationsfehler, Fehlerkette,
  `--update` (Backup + Auto-Erkennung), `--status`, Validierung.
- **UI-Check** (`python3 web/scripts/check_ui.py --base http://127.0.0.1:8080 --flows --pwa`):
  320/360/375/390/414/430/768/1024/1280/1440/1920 px × 5 Routen ohne Überläufe,
  alle Touch-Ziele ≥ 40 px, Inputs ≥ 16 px, Flows (Stimmung, Gewohnheit, Notiz mit Tags,
  Verlauf, Gewohnheit anlegen/bearbeiten/löschen, Statistik 84 Heatmap-Zellen, Themes,
  Export, Profil anlegen/wechseln/löschen) und PWA (Manifest, Icons, Service Worker,
  Offline-Reload mit gecachtem Stand) grün.
- **Live-Test auf Proxmox VE** (siehe unten).

### Live-Test

> ⏳ Wird nach dem Live-Test über den veröffentlichten Raw-One-Liner auf ProxSmartHome
> (PVE 9.1) mit Datum, Commit, CT-ID, IP, Exit-Codes, Reboot-/Update-Ergebnis, UI-Check
> und PWA-Status ergänzt.

## Projektstruktur

```
install/habitus.sh          # Proxmox-One-Liner-Installer
deploy/habitus.service      # systemd-Unit (Quelle der Wahrheit)
app/main.py                 # FastAPI-Backend + SPA/PWA-Auslieferung
app/requirements.txt        # Python-Abhängigkeiten (gepinnt)
web/                        # React/Vite-PWA
  src/                      # App, Store, Seiten, Komponenten, Styles
  public/                   # Manifest, sw.js, Icons, Favicon
  scripts/generate_icons.py # PWA-Icons (Pillow)
  scripts/check_ui.py       # Playwright: Viewports, Touch, Flows, PWA, Offline
harness/run.sh              # Mock-Harness für den Installer
```

## Lizenz

MIT – siehe [LICENSE](LICENSE). Upstream-Idee:
[AndromedaTechnology/habitus](https://github.com/AndromedaTechnology/habitus) (MIT).
