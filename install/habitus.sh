#!/usr/bin/env bash
# =============================================================================
#  Habitus – Proxmox VE One-Liner Installer (Community-Scripts-Stil)
#  https://github.com/HatchetMan111/HabitusProxmox
#
#  Erstellt einen unprivilegierten LXC-Container (Debian 13, Fallback 12) und
#  installiert Habitus darauf: FastAPI-Backend (Python-venv) + moderne
#  React/Vite-PWA (Heute, Verlauf, Gewohnheiten, Statistik, Profil) als
#  systemd-Service unter eigenem Systemuser. SQLite-Datenbank unter
#  /opt/habitus/data, Konfiguration unter /etc/habitus/habitus.env (0600).
#
#  Aufruf auf dem Proxmox-Host als root:
#    bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)"
#
#  Mit Optionen (direkt hinter dem schließenden Anführungszeichen):
#    bash -c "$(curl -fsSL .../install/habitus.sh)" -- --id 125 --ip 192.168.1.50/24 \
#      --gateway 192.168.1.1 --storage local --cores 2 --memory 2048 --disk 4
#
#  Update / Status / (nicht-interaktiv):
#    ... " -- --update        # erkennt den Container automatisch per Hostname
#    ... " -- --status
#    ... " -- --non-interactive
#
#  Das Skript ändert keine fremden Container/VMs und löscht nichts.
# =============================================================================

set -Eeuo pipefail

# ── Konstanten ──────────────────────────────────────────────────────────────
INSTALLER_VERSION="1.0.0"
APP_NAME="Habitus"
SERVICE_NAME="habitus"
APP_USER="habitus"
APP_PORT="8080"
HEALTH_PATH="/health"
DATA_DIR="/opt/habitus/data"
TEMPLATE_STORAGE="local"

DEFAULT_CPU=2
DEFAULT_RAM=2048            # MB
DEFAULT_DISK=4              # GB – Debian + Node-Build + venv + Daten
DEFAULT_BRIDGE="vmbr0"
DEFAULT_HOSTNAME="habitus"
DEFAULT_OS="debian"
DEFAULT_OS_VERSION="13"     # Fallback 12, falls 13 nicht verfügbar

ONE_LINER='bash -c "$(curl -fsSL https://raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh)"'

# ── Zustand (per Umgebungsvariable vorbelegbar) ─────────────────────────────
CTID="${CTID:-}"
CPU="${CPU:-${CORES:-$DEFAULT_CPU}}"
RAM="${RAM:-${MEMORY:-$DEFAULT_RAM}}"
DISK="${DISK:-$DEFAULT_DISK}"
BRIDGE="${BRIDGE:-$DEFAULT_BRIDGE}"
STATIC_IP="${STATIC_IP:-${IP:-}}"
GATEWAY="${GATEWAY:-}"
CT_HOSTNAME="${CT_HOSTNAME:-$DEFAULT_HOSTNAME}"
CT_PASSWORD="${CT_PASSWORD:-${ROOT_PW:-}}"
STORAGE="${STORAGE:-}"
UNPRIV=1

ACTION="install"
NON_INTERACTIVE=0
INTERACTIVE=1
DEBUG=0
CURRENT_STAGE="Initialisierung"
CT_IP=""
TEMPLATE_VOLID=""
STORAGE_CHOSEN=""
INNER_TMP=""
LOG_FILE="/tmp/habitus-installer-$(date +%Y%m%d-%H%M%S).log"

# ── Ausgabe & Logging ───────────────────────────────────────────────────────
if [[ -t 1 ]]; then
  GN=$'\033[1;32m'; YW=$'\033[1;33m'; RD=$'\033[1;31m'; BL=$'\033[1;34m'; CY=$'\033[36m'; CL=$'\033[0m'; BO=$'\033[1m'
else
  GN=""; YW=""; RD=""; BL=""; CY=""; CL=""; BO=""
fi
msg_info() { printf '%s[INFO]%s %s\n' "$BL" "$CL" "$*"; }
msg_ok()   { printf '%s[ OK ]%s %s\n' "$GN" "$CL" "$*"; }
msg_warn() { printf '%s[WARN]%s %s\n' "$YW" "$CL" "$*"; }
msg_err()  { printf '%s[FAIL]%s %s\n' "$RD" "$CL" "$*" >&2; }
die() { msg_err "$*"; exit 1; }
header() { printf '\n%s━━━ %s ━━━%s\n' "$CY$BO" "$*" "$CL"; }

# Vollständiges Install-Log mitschreiben (hilft bei der Fehlersuche).
mkdir -p "$(dirname "$LOG_FILE")" 2>/dev/null || true
exec > >(tee -a "$LOG_FILE") 2>&1

cleanup() {
  [[ -n "${INNER_TMP:-}" && -f "$INNER_TMP" ]] && rm -f "$INNER_TMP"
  return 0
}
trap cleanup EXIT

# Vollständige Fehlerkette statt nur der letzten Zeile.
on_error() {
  local exit_code=$1 line=$2 cmd=$3
  {
    printf '\n%s==================== FEHLER ====================%s\n' "$RD" "$CL"
    printf 'Exit-Code : %s\n' "$exit_code"
    printf 'Zeile     : %s\n' "$line"
    printf 'Befehl    : %s\n' "$cmd"
    printf 'Phase     : %s\n' "$CURRENT_STAGE"
    printf 'CTID      : %s\n' "${CTID:-<noch nicht gesetzt>}"
    printf 'Log-Datei  : %s\n' "$LOG_FILE"
    printf '%s================================================%s\n' "$RD" "$CL"
  } >&2
  if [[ -n "${CTID:-}" ]] && command -v pct >/dev/null 2>&1 && pct status "$CTID" &>/dev/null; then
    if [[ "$ACTION" == "update" || "$CURRENT_STAGE" == "App-Installation" || "$CURRENT_STAGE" == "Verifikation" || "$CURRENT_STAGE" == "systemd-Service" ]]; then
      msg_info "Letzte Container-Logs (Setup + ${SERVICE_NAME}):" >&2
      pct exec "$CTID" -- bash -c '
        tail -n 25 /var/log/habitus-setup.log 2>/dev/null
        echo "--- systemctl status habitus ---"
        systemctl status habitus --no-pager -l 2>/dev/null | tail -n 20
        echo "--- journalctl -u habitus (letzte 40 Zeilen) ---"
        journalctl -u habitus --no-pager -n 40 2>/dev/null
      ' 2>/dev/null | sed 's/^/    /' >&2 || true
    fi
    msg_info "Container ${CTID} wurde NICHT gelöscht – Inspektion: pct enter ${CTID}" >&2
    msg_info "Aufräumen (nur wenn gewünscht): pct stop ${CTID} && pct destroy ${CTID} --purge" >&2
  fi
  msg_info "Vollständiges Log: ${LOG_FILE}" >&2
  msg_info "Erneut mit Bash-Trace: bash habitus.sh --debug ..." >&2
  exit "$exit_code"
}
trap 'on_error "$?" "$LINENO" "$BASH_COMMAND"' ERR

# ── Hilfe ───────────────────────────────────────────────────────────────────
usage() {
  cat <<EOF
${APP_NAME} – Proxmox VE One-Liner Installer (v${INSTALLER_VERSION})

Erstellt einen unprivilegierten LXC-Container (Debian ${DEFAULT_OS_VERSION}, Fallback ${DEFAULT_OS_VERSION/13/12}),
baut die React/Vite-PWA und betreibt das FastAPI-Backend als systemd-Service
"${SERVICE_NAME}" (User ${APP_USER}, Port ${APP_PORT}, Daten unter ${DATA_DIR}).

Aufruf auf dem Proxmox-Host als root:
  ${ONE_LINER}
  ... " -- [Optionen]

Optionen:
  --id <CTID>          Container-ID (Standard: nächste freie ID laut nextid)
  --cores <N>          vCPU-Kerne (Standard: ${DEFAULT_CPU})
  --memory <MB>        RAM in MB (Standard: ${DEFAULT_RAM})
  --disk <GB>          Disk-Größe in GB (Standard: ${DEFAULT_DISK})
  --storage <NAME>     Storage für rootfs (Standard: automatisch – Thin-Pool nur mit Reserve)
  --bridge <BRIDGE>    Netzwerk-Bridge (Standard: ${DEFAULT_BRIDGE})
  --ip <CIDR>          Statische IP mit Präfix, z. B. 192.168.1.50/24 (Standard: DHCP)
  --gateway <IP>       Gateway (nur bei statischer IP)
  --hostname <NAME>    Container-Hostname (Standard: ${DEFAULT_HOSTNAME})
  --root-pw <PW>       Root-Passwort des Containers (Standard: automatisch generieren)
  --update             Bestehende Installation aktualisieren (CT per Hostname oder --id)
  --status             Status der Installation anzeigen (CT per Hostname oder --id)
  --non-interactive    Keine Rückfragen – Defaults, Optionen und Umgebungsvariablen nutzen
  --debug              Bash-Trace (set -x) für vollständige Fehlersuche
  -h, --help           Diese Hilfe

Umgebungsvariablen: CTID CPU RAM DISK STORAGE BRIDGE STATIC_IP GATEWAY
                    CT_HOSTNAME CT_PASSWORD

Beispiele:
  ${ONE_LINER}
  ... " -- --id 125 --ip 192.168.1.50/24 --gateway 192.168.1.1
  ... " -- --update                 # erkennt den Habitus-Container automatisch
  ... " -- --status
  ... " -- --non-interactive --id 125 --storage local

Hinweis: Das Skript ändert keine fremden Container/VMs und löscht nichts.
EOF
}

# ── Argumente ───────────────────────────────────────────────────────────────
set_action() {
  if [[ "$ACTION" != "install" && "$ACTION" != "$1" ]]; then
    die "Nur eine Aktion gleichzeitig möglich (--update / --status)."
  fi
  ACTION="$1"
}

parse_args() {
  local opt val
  while (($#)); do
    case "$1" in
      --update) set_action update; shift ;;
      --status) set_action status; shift ;;
      --non-interactive) NON_INTERACTIVE=1; shift ;;
      --debug|-x) DEBUG=1; shift ;;
      -h|--help) usage; exit 0 ;;
      --id|--id=*|--cores|--cores=*|--memory|--memory=*|--ram|--ram=*|--disk|--disk=*|--rootfs|--rootfs=*|--storage|--storage=*|--bridge|--bridge=*|--ip|--ip=*|--gateway|--gateway=*|--hostname|--hostname=*|--root-pw|--root-pw=*|--password|--password=*)
        opt="$1"
        if [[ "$opt" == *=* ]]; then
          val="${opt#*=}"
          opt="${opt%%=*}"
          shift
        else
          (($# >= 2)) || die "Option ${opt} benötigt einen Wert."
          val="$2"
          shift 2
        fi
        case "$opt" in
          --id) CTID="$val" ;;
          --cores) CPU="$val" ;;
          --memory|--ram) RAM="$val" ;;
          --disk|--rootfs) DISK="$val" ;;
          --storage) STORAGE="$val" ;;
          --bridge) BRIDGE="$val" ;;
          --ip) STATIC_IP="$val" ;;
          --gateway) GATEWAY="$val" ;;
          --hostname) CT_HOSTNAME="$val" ;;
          --root-pw|--password) CT_PASSWORD="$val" ;;
        esac
        ;;
      [0-9]*)
        [[ -z "$CTID" ]] || die "CTID wurde mehrfach angegeben."
        [[ "$1" =~ ^[0-9]+$ ]] || die "Ungültige Container-ID: $1"
        CTID="$1"
        shift
        ;;
      *)
        usage >&2
        die "Unbekannte Option: $1"
        ;;
    esac
  done
}

# ── Interaktion ─────────────────────────────────────────────────────────────
ask() { # <prompt> <default> <zielvariable>
  local prompt=$1 default=$2 __var=$3 answer=""
  if ((!INTERACTIVE)); then
    printf -v "$__var" '%s' "$default"
    return 0
  fi
  if [[ -n "$default" ]]; then
    read -erp "  ${prompt} [${default}]: " answer || answer=""
  else
    read -erp "  ${prompt}: " answer || answer=""
  fi
  printf -v "$__var" '%s' "${answer:-$default}"
}

ask_yes_no() { # <prompt> <default: y|n>
  local prompt=$1 default=${2:-n} hint="[j/N]" answer=""
  [[ "$default" == "y" ]] && hint="[J/n]"
  if ((!INTERACTIVE)); then
    [[ "$default" == "y" ]]
    return 0
  fi
  read -r -p "  ${prompt} ${hint}: " answer || answer=""
  answer=${answer:-$default}
  [[ "$answer" =~ ^([jJyY]|ja|Ja|yes|Yes)$ ]]
}

# ── Prüfung & Validierung ───────────────────────────────────────────────────
require_root() {
  [[ ${EUID:-$(id -u)} -eq 0 ]] || die "Bitte als root auf dem Proxmox-Host ausführen (Proxmox-Shell oder sudo -i)."
  command -v pct >/dev/null || die "pct nicht gefunden – läuft das auf einem Proxmox-VE-Host?"
  command -v pvesm >/dev/null || die "pvesm nicht gefunden – läuft das auf einem Proxmox-VE-Host?"
  command -v pveam >/dev/null || die "pveam nicht gefunden – läuft das auf einem Proxmox-VE-Host?"
  command -v curl >/dev/null || die "curl wird benötigt (apt-get install -y curl)."
  command -v openssl >/dev/null || die "openssl wird benötigt (apt-get install -y openssl)."
}

is_uint() { [[ "$1" =~ ^[0-9]+$ ]]; }

validate_settings() {
  if [[ -n "$CTID" ]]; then
    is_uint "$CTID" || die "CTID muss numerisch sein (erhalten: '${CTID}')."
    ((CTID >= 100 && CTID <= 999999999)) || die "CTID muss zwischen 100 und 999999999 liegen."
  fi
  is_uint "$CPU" && ((CPU >= 1 && CPU <= 64)) || die "CPU-Kerne müssen zwischen 1 und 64 liegen (erhalten: '${CPU}')."
  is_uint "$RAM" && ((RAM >= 256 && RAM <= 1048576)) || die "RAM muss eine MB-Zahl zwischen 256 und 1048576 sein (erhalten: '${RAM}')."
  DISK="${DISK%GB}"; DISK="${DISK%GiB}"; DISK="${DISK%gb}"; DISK="${DISK%g}"; DISK="${DISK%G}"
  is_uint "$DISK" && ((DISK >= 2 && DISK <= 2048)) || die "Disk muss eine GB-Zahl zwischen 2 und 2048 sein (erhalten: '${DISK}')."
  [[ "$BRIDGE" =~ ^[A-Za-z0-9_.-]+$ ]] || die "Ungültiger Bridge-Name: '${BRIDGE}'."
  [[ "$CT_HOSTNAME" =~ ^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$ ]] || die "Ungültiger Hostname: '${CT_HOSTNAME}' (nur Kleinbuchstaben, Ziffern, Bindestriche)."
  if [[ -n "$STATIC_IP" ]]; then
    [[ "$STATIC_IP" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}/([0-9]|[12][0-9]|3[0-2])$ ]] || die "Statische IP bitte als CIDR angeben, z. B. 192.168.1.50/24 (erhalten: '${STATIC_IP}')."
    if [[ -z "$GATEWAY" ]]; then
      die "Bei statischer IP (${STATIC_IP}) wird --gateway benötigt, z. B. --gateway 192.168.1.1."
    fi
    [[ "$GATEWAY" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || die "Ungültiges Gateway: '${GATEWAY}'."
  elif [[ -n "$GATEWAY" ]]; then
    msg_warn "Gateway '${GATEWAY}' angegeben, aber keine statische IP – DHCP wird genutzt, Gateway wird ignoriert."
    GATEWAY=""
  fi
  if [[ -n "$STORAGE" && ! "$STORAGE" =~ ^[A-Za-z0-9_.-]+$ ]]; then
    die "Ungültiger Storage-Name: '${STORAGE}'."
  fi
  if [[ -n "$CT_PASSWORD" && ${#CT_PASSWORD} -lt 5 ]]; then
    die "Das Root-Passwort muss mindestens 5 Zeichen lang sein."
  fi
  return 0
}

gen_password() {
  local pw=""
  pw=$(openssl rand -base64 24 2>/dev/null | tr -dc 'A-Za-z0-9' | cut -c1-16 || true)
  [[ ${#pw} -ge 12 ]] || pw=$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | cut -c1-16)
  printf '%s\n' "$pw"
}

next_free_id() {
  local id
  id=$(pvesh get /cluster/nextid --output-format json 2>/dev/null | tr -d '"' || true)
  is_uint "$id" || id=100
  while pct status "$id" &>/dev/null || qm status "$id" &>/dev/null; do
    ((id++))
  done
  printf '%s\n' "$id"
}

validate_ctid_free() {
  local id=$1
  if pct status "$id" &>/dev/null || qm status "$id" &>/dev/null; then
    return 1
  fi
  return 0
}

find_ct_by_hostname() {
  local want=$1 id
  while read -r id; do
    is_uint "$id" || continue
    if pct config "$id" 2>/dev/null | awk -F': ' '/^hostname:/ {print $2}' | grep -qx "$want"; then
      printf '%s\n' "$id"
      return 0
    fi
  done < <(pct list 2>/dev/null | awk 'NR>1 {print $1}')
  return 1
}

get_ct_ip() {
  pct exec "$CTID" -- bash -c 'ip -4 -o addr show dev eth0 2>/dev/null | awk "{print \$4}" | cut -d/ -f1 | head -n1' 2>/dev/null || true
}

# ── Interaktive Abfragen ────────────────────────────────────────────────────
prompt_settings() {
  header "Einstellungen"
  local input suggested
  suggested="${CTID:-$(next_free_id)}"
  ask "Container-ID" "$suggested" input
  while ! is_uint "$input" || ((input < 100)) || ! validate_ctid_free "$input"; do
    if is_uint "$input" && ((input >= 100)); then
      msg_warn "ID ${input} ist bereits belegt (CT oder VM)."
    else
      msg_warn "Bitte eine Zahl ab 100 eingeben."
    fi
    ask "Container-ID" "$suggested" input
  done
  CTID="$input"

  ask "Hostname" "$CT_HOSTNAME" CT_HOSTNAME
  ask "CPU-Kerne" "$CPU" CPU
  ask "RAM in MB" "$RAM" RAM
  ask "Disk in GB" "$DISK" DISK

  ask "Storage (Name oder leer = automatisch)" "$STORAGE" STORAGE

  ask "Statische IP in CIDR (leer = DHCP)" "$STATIC_IP" STATIC_IP
  if [[ -n "$STATIC_IP" ]]; then
    ask "Gateway" "$GATEWAY" GATEWAY
  fi

  ask "Root-Passwort des Containers (leer = automatisch generieren)" "" CT_PASSWORD
  printf '\n'
}

# ── Storage: Thin-Pools zuerst, aber nur mit Reserve ────────────────────────
select_storage() {
  CURRENT_STAGE="Storage-Auswahl"
  local -a rows=()
  mapfile -t rows < <(pvesm status --content rootdir 2>/dev/null | LC_ALL=C awk '
    NR==1 { kib = ($0 ~ /KiB/) ? 1 : 0; next }
    $3 != "active" { next }
    {
      total = $4
      avail = $(NF-1)
      div = kib ? 1048576 : 1073741824
      printf "%s %s %.1f %.1f\n", $1, $2, total / div, avail / div
    }')

  if [[ -n "$STORAGE" ]]; then
    local found="" name type total_gb avail_gb
    for row in "${rows[@]}"; do
      read -r name type total_gb avail_gb <<< "$row"
      if [[ "$name" == "$STORAGE" ]]; then
        found="$type"
        if LC_ALL=C awk -v a="$avail_gb" -v d="$DISK" 'BEGIN { exit !(a + 0 >= d + 0) }'; then
          msg_info "Storage '${STORAGE}' explizit vorgegeben (${type}, ${avail_gb} GB frei, ${DISK} GB benötigt)."
        else
          msg_warn "Storage '${STORAGE}' explizit vorgegeben, aber nur ${avail_gb} GB frei (benötigt: ${DISK} GB) – pct create wird es versuchen."
        fi
        break
      fi
    done
    if [[ -z "$found" ]]; then
      msg_err "Storage '${STORAGE}' existiert nicht oder unterstützt kein rootdir. Verfügbar:"
      for row in "${rows[@]}"; do msg_info "  ${row}"; done
      exit 1
    fi
    STORAGE_CHOSEN="$STORAGE"
    return 0
  fi

  local thin_pick="" thin_pick_avail="" other_pick="" other_pick_avail=""
  local row name type total_gb avail_gb reserve_gb fits
  for row in "${rows[@]}"; do
    read -r name type total_gb avail_gb <<< "$row"
    case "$type" in
      lvmthin|zfspool|btrfs)
        # Thin-Pool nur wählen, wenn nach der Disk mind. 25 % (min. 5 GB) frei bleiben.
        reserve_gb=$(LC_ALL=C awk -v t="$total_gb" 'BEGIN { r = t + 0; r = r * 0.25; if (r < 5) r = 5; printf "%.1f", r }')
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$DISK" -v r="$reserve_gb" \
          'BEGIN { a += 0; d += 0; r += 0; print (a - d >= r) ? "1" : "0" }')
        if ((fits)) && [[ -z "$thin_pick" ]]; then
          thin_pick="$name"; thin_pick_avail="$avail_gb"
        fi
        ;;
      dir|lvm)
        # Andere Storages brauchen mindestens die Disk-Größe frei.
        fits=$(LC_ALL=C awk -v a="$avail_gb" -v d="$DISK" 'BEGIN { a += 0; d += 0; print (a >= d) ? "1" : "0" }')
        if ((fits)) && [[ -z "$other_pick" ]]; then
          other_pick="$name"; other_pick_avail="$avail_gb"
        fi
        ;;
    esac
  done

  if [[ -n "$thin_pick" ]]; then
    STORAGE_CHOSEN="$thin_pick"
    msg_info "Storage automatisch gewählt: ${STORAGE_CHOSEN} (Thin-Pool, ${thin_pick_avail} GB frei, Reserve nach Disk bleibt erhalten)"
  elif [[ -n "$other_pick" ]]; then
    STORAGE_CHOSEN="$other_pick"
    msg_info "Storage automatisch gewählt: ${STORAGE_CHOSEN} (${other_pick_avail} GB frei)"
    msg_info "Hinweis: Thin-Pool hatte nicht genug Platz/Reserve – daher ${STORAGE_CHOSEN}."
  else
    msg_err "Kein Storage hat genug freien Platz für ${DISK} GB (Thin-Pool zusätzlich mit 25 %/min. 5 GB Reserve)."
    msg_info "pvesm status --content rootdir prüfen, aufräumen, kleineres --disk wählen oder --storage explizit setzen."
    exit 1
  fi
}

# ── Template ────────────────────────────────────────────────────────────────
select_template() {
  CURRENT_STAGE="Template"
  msg_info "Aktualisiere Template-Liste (pveam update)"
  pveam update >/dev/null 2>&1 || msg_warn "pveam update fehlgeschlagen – nutze vorhandene Template-Liste."

  # Architektur des Hosts ermitteln – pveam listet amd64 und arm64, ein falsches
  # Template (z. B. arm64 auf x86_64) lässt den Container nicht starten.
  local ver tpl="" vol arch=""
  arch=$(dpkg --print-architecture 2>/dev/null || true)
  if [[ -z "$arch" ]]; then
    case "$(uname -m)" in
      x86_64) arch="amd64" ;;
      aarch64|arm64) arch="arm64" ;;
    esac
  fi
  [[ -n "$arch" ]] || die "Host-Architektur konnte nicht ermittelt werden (dpkg/uname)."
  msg_info "Host-Architektur: ${arch}"

  for ver in "$DEFAULT_OS_VERSION" 12 11; do
    tpl=$(pveam available --section system 2>/dev/null \
      | awk -v os="$DEFAULT_OS" -v ver="$ver" -v arch="$arch" \
          'index($2, os "-" ver "-standard_") == 1 && index($2, "_" arch ".tar") > 0 {print $2}' \
      | sort -V | tail -n1)
    [[ -n "$tpl" ]] && break
  done
  [[ -n "$tpl" ]] || {
    msg_err "Kein Template ${DEFAULT_OS}-standard (13/12/11) für Architektur ${arch} verfügbar. Bitte pveam available prüfen."
    exit 1
  }
  msg_info "Template: ${tpl}"

  vol=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null | awk '{print $1}' | grep -F "$tpl" | head -n1 || true)
  if [[ -z "$vol" ]]; then
    msg_info "Lade Template ${tpl} nach '${TEMPLATE_STORAGE}' (einmalig, kann etwas dauern)"
    if ! pveam download "$TEMPLATE_STORAGE" "$tpl" >/dev/null 2>&1; then
      msg_warn "Erster Download-Versuch fehlgeschlagen – versuche es erneut …"
      pveam download "$TEMPLATE_STORAGE" "$tpl" >/dev/null || die "Template ${tpl} konnte nicht geladen werden."
    fi
    vol=$(pveam list "$TEMPLATE_STORAGE" 2>/dev/null | awk '{print $1}' | grep -F "$tpl" | head -n1 || true)
  fi
  [[ -n "$vol" ]] || die "Template ${tpl} wurde in '${TEMPLATE_STORAGE}' nicht gefunden."
  TEMPLATE_VOLID="$vol"
  msg_ok "Template bereit: ${TEMPLATE_VOLID}"
}

# ── Container ───────────────────────────────────────────────────────────────
create_container() {
  CURRENT_STAGE="Container-Erstellung"
  local net="name=eth0,bridge=${BRIDGE}"
  if [[ -n "$STATIC_IP" ]]; then
    net+=",ip=${STATIC_IP}"
    [[ -n "$GATEWAY" ]] && net+=",gw=${GATEWAY}"
  else
    net+=",ip=dhcp"
  fi

  local -a args=(
    "$CTID" "$TEMPLATE_VOLID"
    --hostname "$CT_HOSTNAME"
    --cores "$CPU"
    --memory "$RAM"
    --swap "$RAM"
    --rootfs "${STORAGE_CHOSEN}:${DISK}"
    --net0 "$net"
    --unprivileged "$UNPRIV"
    --features "nesting=1,keyctl=1"
    --onboot 1
    --start 1
    --ostype debian
    --password "$CT_PASSWORD"
    --description "${APP_NAME} – Life Tracker (${APP_NAME}Server, Installer v${INSTALLER_VERSION})"
  )

  msg_info "Erstelle Container ${CTID} (${CT_HOSTNAME}): ${CPU} vCPU, ${RAM} MB RAM, ${DISK} GB Disk auf '${STORAGE_CHOSEN}'"
  if ! pct create "${args[@]}"; then
    msg_err "pct create fehlgeschlagen."
    msg_info "Häufige Ursachen: Storage voll/Reserve, Bridge '${BRIDGE}' existiert nicht, Template fehlt, ID vergeben."
    exit 1
  fi
  msg_ok "Container ${CTID} erstellt und gestartet"
}

wait_for_container() {
  CURRENT_STAGE="Container-Start"
  local i
  for ((i = 1; i <= 60; i++)); do
    pct status "$CTID" 2>/dev/null | grep -q running && break
    sleep 1
  done
  pct status "$CTID" 2>/dev/null | grep -q running || {
    msg_err "Container ${CTID} läuft nach 60 s nicht."
    exit 1
  }

  # Auf Netzwerk im Container warten (IP + DNS/Internet für apt/npm/pip).
  CT_IP=""
  for ((i = 1; i <= 90; i++)); do
    CT_IP=$(get_ct_ip)
    if [[ -n "$CT_IP" ]] && pct exec "$CTID" -- bash -c 'getent hosts deb.debian.org >/dev/null 2>&1 && getent hosts registry.npmjs.org >/dev/null 2>&1' 2>/dev/null; then
      break
    fi
    sleep 1
  done
  if [[ -z "$CT_IP" ]]; then
    msg_err "Container ${CTID} hat keine IPv4-Adresse auf eth0 erhalten."
    pct exec "$CTID" -- ip addr || true
    exit 1
  fi
  if ! pct exec "$CTID" -- bash -c 'getent hosts deb.debian.org >/dev/null 2>&1' 2>/dev/null; then
    msg_warn "DNS/Internet im Container noch nicht bestätigt – Setup versucht es trotzdem (ggf. Bridge/DHCP prüfen)."
  fi
  msg_ok "Container-IP: ${CT_IP}"
}

# ── App-Installation im Container ───────────────────────────────────────────
install_app() {
  CURRENT_STAGE="App-Installation"
  INNER_TMP=$(mktemp /tmp/habitus-inner.XXXXXX.sh)

  # Hinweis: gequotetes Heredoc – das Skript läuft 1:1 im Container und nutzt
  # ausschließlich dort vorhandene Pfade/Konstanten.
  cat > "$INNER_TMP" <<'INNER'
#!/usr/bin/env bash
set -Eeuo pipefail
export DEBIAN_FRONTEND=noninteractive

APP_USER="habitus"
APP_DIR="/opt/habitus"
DATA_DIR="/opt/habitus/data"
ENV_DIR="/etc/habitus"
ENV_FILE="/etc/habitus/habitus.env"
REPO_URL="https://github.com/HatchetMan111/HabitusProxmox.git"
BRANCH="main"

log() { printf '[setup] %s\n' "$*"; }
on_err() { printf '[setup] FEHLER in Zeile %s (Exit %s): %s\n' "$2" "$1" "$3" >&2; }
trap 'on_err "$?" "$LINENO" "$BASH_COMMAND"' ERR

log "Paketlisten aktualisieren"
apt-get update -qq
log "Basis-Pakete installieren (Python 3 + venv, Git, curl, CA-Zertifikate)"
apt-get install -y -qq ca-certificates curl git python3 python3-venv python3-pip

# Node.js nur für den Frontend-Build (bleibt für --update installiert).
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v 2>/dev/null || true)" != v22.* ]]; then
  log "Node.js 22 einrichten (NodeSource; Fallback: Debian-Paket)"
  if { curl -fsSL --retry 3 --max-time 120 https://deb.nodesource.com/setup_22.x -o /tmp/nodesource_setup.sh \
        && bash /tmp/nodesource_setup.sh >/dev/null 2>&1 \
        && apt-get install -y -qq nodejs; }; then
    rm -f /tmp/nodesource_setup.sh
  else
    log "NodeSource nicht erreichbar – nutze Debian-Node.js"
    rm -f /tmp/nodesource_setup.sh
    apt-get install -y -qq nodejs npm
  fi
fi
log "Node $(node -v), npm $(npm -v)"

if [[ -d "$APP_DIR/.git" ]]; then
  log "Code aktualisieren (${BRANCH})"
  git -c safe.directory="$APP_DIR" -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -c safe.directory="$APP_DIR" -C "$APP_DIR" reset --hard "origin/${BRANCH}"
else
  log "Repository klonen (${BRANCH})"
  rm -rf "$APP_DIR"
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

log "Web-UI bauen (npm ci + vite build)"
cd "$APP_DIR/web"
npm ci --no-audit --no-fund --loglevel=error
npm run build
rm -rf node_modules /root/.npm
for f in dist/index.html dist/manifest.webmanifest dist/sw.js dist/icons/icon-192.png dist/icons/icon-512.png dist/icons/icon-maskable-512.png dist/icons/apple-touch-icon.png; do
  if [[ ! -f "$f" ]]; then
    log "Build unvollständig – ${f} fehlt"
    exit 1
  fi
done

log "Python-Umgebung einrichten (venv + requirements.txt)"
python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/python" -m pip install --no-cache-dir --quiet --upgrade pip
"$APP_DIR/.venv/bin/python" -m pip install --no-cache-dir --quiet -r "$APP_DIR/app/requirements.txt"

log "Dienstbenutzer, Verzeichnisse und Rechte"
if ! id -u "$APP_USER" >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"
fi
mkdir -p "$DATA_DIR" "$ENV_DIR"
# Code gehört root (vom Dienst nicht beschreibbar), nur die Daten gehören dem Dienstuser.
chown -R root:root "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"
chmod 755 "$ENV_DIR" "$APP_DIR"
chmod 750 "$DATA_DIR"
chmod -R go-w "$APP_DIR"

cat > "$ENV_FILE" <<EOF
HABITUS_DB=${DATA_DIR}/habitus.db
HABITUS_STATIC=${APP_DIR}/web/dist
PYTHONUNBUFFERED=1
PYTHONDONTWRITEBYTECODE=1
EOF
chown root:root "$ENV_FILE"
chmod 600 "$ENV_FILE"

install -m 644 "$APP_DIR/deploy/habitus.service" /etc/systemd/system/habitus.service
systemctl daemon-reload
systemctl enable habitus >/dev/null 2>&1 || true
systemctl restart habitus
log "Setup abgeschlossen – Service habitus neu gestartet"
INNER

  msg_info "Starte Setup im Container ${CTID} (Pakete, Node-Build, venv, systemd) – das dauert einige Minuten"
  pct push "$CTID" "$INNER_TMP" /root/habitus-setup.sh --perms 700 >/dev/null
  rm -f "$INNER_TMP"; INNER_TMP=""
  pct exec "$CTID" -- bash -o pipefail -c 'bash /root/habitus-setup.sh 2>&1 | tee -a /var/log/habitus-setup.log'
  msg_ok "Setup-Skript erfolgreich abgeschlossen"
}

# ── Verifikation ────────────────────────────────────────────────────────────
http_code() { curl -sS -o /dev/null --max-time 10 -w '%{http_code}' "$1" 2>/dev/null || echo "000"; }
http_type() { curl -sS -o /dev/null --max-time 10 -w '%{content_type}' "$1" 2>/dev/null || true; }
http_header() { curl -fsSI --max-time 10 "$1" 2>/dev/null | tr -d '\r' | awk -F': ' -v h="$2" 'tolower($1)==tolower(h) {print $2}' | head -n1 || true; }
http_body() { curl -fsS --max-time 10 "$1" 2>/dev/null || true; }

verify() {
  CURRENT_STAGE="Verifikation"
  local ok=1 i base="http://${CT_IP}:${APP_PORT}" active=0 body="" cache="" manifest=""
  [[ -n "$CT_IP" ]] || CT_IP=$(get_ct_ip)

  for ((i = 1; i <= 30; i++)); do
    if pct exec "$CTID" -- systemctl is-active --quiet "$SERVICE_NAME" 2>/dev/null \
      && curl -fsS --max-time 5 "${base}${HEALTH_PATH}" >/dev/null 2>&1; then
      active=1
      break
    fi
    sleep 1
  done

  if ((active)); then
    msg_ok "Service ${SERVICE_NAME} ist aktiv"
  else
    msg_err "Service ${SERVICE_NAME} ist NICHT aktiv oder antwortet nicht auf Port ${APP_PORT}"
    ok=0
  fi

  body=$(http_body "${base}${HEALTH_PATH}")
  if [[ "$body" == *'"status":"ok"'* && "$body" == *'"app":"habitus"'* ]]; then
    msg_ok "Health-Check ${HEALTH_PATH}: ${body}"
  else
    msg_err "Health-Check ${HEALTH_PATH} fehlgeschlagen: ${body:-<keine Antwort>}"
    ok=0
  fi

  check_asset() { # <pfad> <erwarteter content-type-präfix>
    local path=$1 want=$2 code type
    code=$(http_code "${base}${path}")
    type=$(http_type "${base}${path}")
    if [[ "$code" == "200" && "$type" == "$want"* ]]; then
      printf '  %s[ OK ]%s %-30s %s (%s)\n' "$GN" "$CL" "$path" "$code" "$type"
    else
      printf '  %s[FAIL]%s %-30s %s (%s) – erwartet %s*\n' "$RD" "$CL" "$path" "$code" "${type:-?}" "$want"
      ok=0
    fi
  }

  msg_info "Prüfe Web-UI, SPA-Routen und PWA-Assets über http://${CT_IP}:${APP_PORT}"
  check_asset "/" "text/html"
  check_asset "/verlauf" "text/html"
  check_asset "/manifest.webmanifest" "application/manifest+json"
  check_asset "/sw.js" "application/javascript"
  check_asset "/icons/icon-192.png" "image/png"
  check_asset "/icons/icon-512.png" "image/png"
  check_asset "/icons/icon-maskable-512.png" "image/png"
  check_asset "/icons/apple-touch-icon.png" "image/png"
  check_asset "/favicon.svg" "image/svg+xml"
  check_asset "/api/profiles" "application/json"

  manifest=$(http_body "${base}/manifest.webmanifest")
  if [[ "$manifest" == *'"display": "standalone"'* && "$manifest" == *'"start_url": "/"'* && "$manifest" == *'"purpose": "maskable"'* ]]; then
    msg_ok "Manifest enthält display=standalone, start_url=/, maskable Icon"
  else
    msg_err "Manifest wirkt unvollständig (display/start_url/maskable fehlen)."
    ok=0
  fi

  cache=$(http_header "${base}/sw.js" "cache-control")
  if [[ "$cache" == *no-cache* || "$cache" == *no-store* ]]; then
    msg_ok "Cache-Control sw.js: ${cache}"
  else
    msg_err "sw.js wird ohne no-cache ausgeliefert (Cache-Control: '${cache:-<leer>}')"
    ok=0
  fi
  cache=$(http_header "${base}/manifest.webmanifest" "cache-control")
  if [[ "$cache" == *no-cache* || "$cache" == *no-store* ]]; then
    msg_ok "Cache-Control manifest.webmanifest: ${cache}"
  else
    msg_err "manifest.webmanifest wird ohne no-cache ausgeliefert (Cache-Control: '${cache:-<leer>}')"
    ok=0
  fi

  if [[ "$ok" != "1" ]]; then
    msg_info "---- Diagnose ----"
    pct exec "$CTID" -- systemctl status "$SERVICE_NAME" --no-pager -l 2>&1 | tail -n 25 || true
    pct exec "$CTID" -- journalctl -u "$SERVICE_NAME" -n 60 --no-pager 2>&1 | tail -n 60 || true
    pct exec "$CTID" -- bash -c 'echo "--- Setupskript (letzte 25 Zeilen) ---"; tail -n 25 /var/log/habitus-setup.log 2>/dev/null || true' 2>&1 || true
    msg_err "Installation unvollständig – Container ${CTID} bleibt zur Inspektion bestehen (pct enter ${CTID})."
    exit 1
  fi
  msg_ok "Verifikation bestanden"
}

# ── Zusammenfassung ─────────────────────────────────────────────────────────
summary() {
  CURRENT_STAGE="Zusammenfassung"
  local storage_info="" iplink
  storage_info=$(pct config "$CTID" 2>/dev/null \
    | awk -F': ' '/^rootfs/ {split($2, a, ":"); print a[1]; exit}' || true)
  iplink="http://${CT_IP}:${APP_PORT}"

  printf '\n'
  msg_ok "${APP_NAME} ist eingerichtet und erreichbar."
  printf '\n'
  printf '  %sWeb-UI%s        : %s\n' "$BO" "$CL" "$iplink"
  printf '  Health       : %s%s%s\n' "$iplink" "$HEALTH_PATH" ""
  printf '  Hostname     : %s\n' "$CT_HOSTNAME"
  printf '  Container-ID : %s\n' "$CTID"
  printf '  Container-IP : %s\n' "$CT_IP"
  printf '  Ressourcen   : %s vCPU, %s MB RAM, %s GB Disk%s\n' "$CPU" "$RAM" "$DISK" "${storage_info:+ (Storage: $storage_info)}"
  printf '  Dienst       : systemd-Unit %s.service, User %s, Port %s\n' "$SERVICE_NAME" "$APP_USER" "$APP_PORT"
  printf '  Daten        : %s/habitus.db (Backups nach Updates unter %s/backups)\n' "$DATA_DIR" "$DATA_DIR"
  printf '\n'
  if [[ -n "$CT_PASSWORD" ]]; then
    printf '  %sRoot-Passwort des Containers%s: %s%s%s\n' "$YW" "$CL" "$BO" "$CT_PASSWORD" "$CL"
    printf '    (wird nur hier angezeigt – bitte jetzt notieren; Tipp: danach mit "pct enter %s" → "passwd" ändern)\n' "$CTID"
    printf '\n'
  fi
  printf '  Update       : %s -- --update\n' "$ONE_LINER"
  printf '  Status       : %s -- --status\n' "$ONE_LINER"
  printf '  Konsole      : pct enter %s\n' "$CTID"
  printf '\n'
  printf '  Erster Start  : Web-UI öffnen – ein Profil „Gast“ wird automatisch angelegt.\n'
  printf '  PWA/Install   : Manifest, Icons und Service Worker sind aktiv. Chrome/Edge bieten die\n'
  printf '                  Installation nur im Secure Context an (HTTPS oder localhost). Über\n'
  printf '                  http://%s:%s im LAN ist die App nutzbar, aber ohne Service-Worker;\n' "$CT_IP" "$APP_PORT"
  printf '                  iOS: „Zum Home-Bildschirm“ funktioniert auch über http.\n'
  printf '  Backup        : In der App unter Profil → Export (JSON) oder Container-Snapshot.\n'
  printf '\n'
  printf '  Install-Log   : %s (enthält ggf. das Root-Passwort – danach löschen)\n' "$LOG_FILE"
  printf '\n'
}

# ── Update ──────────────────────────────────────────────────────────────────
backup_db() {
  CURRENT_STAGE="Datenbank-Backup"
  local has_db
  has_db=$(pct exec "$CTID" -- bash -c '[[ -f /opt/habitus/data/habitus.db ]] && echo yes || echo no' 2>/dev/null || echo no)
  if [[ "$has_db" != "yes" ]]; then
    msg_info "Noch keine Datenbank vorhanden – kein Backup nötig."
    return 0
  fi
  pct exec "$CTID" -- python3 - <<'PY'
import glob, os, sqlite3, time
db = "/opt/habitus/data/habitus.db"
backup_dir = "/opt/habitus/data/backups"
os.makedirs(backup_dir, exist_ok=True)
dst = os.path.join(backup_dir, "habitus-" + time.strftime("%Y%m%d-%H%M%S") + ".db")
src = sqlite3.connect(db)
out = sqlite3.connect(dst)
src.backup(out)
out.close()
src.close()
for old in sorted(glob.glob(os.path.join(backup_dir, "habitus-*.db")))[:-5]:
    os.remove(old)
print("DB-Backup:", dst)
PY
  pct exec "$CTID" -- bash -c 'chown -R habitus:habitus /opt/habitus/data/backups && chmod 750 /opt/habitus/data/backups' 2>/dev/null || true
  msg_ok "Datenbank gesichert (max. 5 Backups unter ${DATA_DIR}/backups)"
}

do_update() {
  CURRENT_STAGE="Update"
  if [[ -z "$CTID" ]]; then
    if CTID=$(find_ct_by_hostname "$CT_HOSTNAME"); then
      msg_info "Container automatisch erkannt: CT ${CTID} (Hostname ${CT_HOSTNAME})"
    else
      die "Kein Container mit Hostname '${CT_HOSTNAME}' gefunden. Bitte --id <CTID> angeben."
    fi
  fi
  pct status "$CTID" &>/dev/null || die "Container ${CTID} existiert nicht."
  local running
  running=$(pct exec "$CTID" -- bash -c '[[ -d /opt/habitus ]] && echo yes || echo no' 2>/dev/null || echo no)
  if [[ "$running" != "yes" ]]; then
    die "In Container ${CTID} liegt keine Habitus-Installation unter /opt/habitus."
  fi
  pct status "$CTID" | grep -q running || {
    msg_info "Starte gestoppten Container ${CTID}"
    pct start "$CTID"
  }
  wait_for_container
  backup_db
  install_app
  verify
  CT_PASSWORD=""
  summary
  msg_ok "Update abgeschlossen – Daten und Einstellungen sind erhalten."
}

# ── Status ──────────────────────────────────────────────────────────────────
do_status() {
  CURRENT_STAGE="Status"
  if [[ -z "$CTID" ]]; then
    if CTID=$(find_ct_by_hostname "$CT_HOSTNAME"); then
      msg_info "Container automatisch erkannt: CT ${CTID} (Hostname ${CT_HOSTNAME})"
    else
      die "Kein Container mit Hostname '${CT_HOSTNAME}' gefunden. Bitte --id <CTID> angeben."
    fi
  fi
  pct status "$CTID" &>/dev/null || die "Container ${CTID} existiert nicht."

  header "${APP_NAME} – Status (CT ${CTID})"
  pct status "$CTID" || true
  pct config "$CTID" 2>/dev/null | grep -E '^(hostname|onboot|unprivileged|cores|memory|rootfs|net0|features):' || true

  printf '\n'
  if ! pct status "$CTID" | grep -q running; then
    msg_warn "Container ${CTID} ist gestoppt – Service/HTTP nicht abfragbar."
    printf '  Start     : pct start %s\n' "$CTID"
    return 0
  fi

  printf '  Service    : '
  pct exec "$CTID" -- systemctl is-active "$SERVICE_NAME" 2>/dev/null || true
  printf '  Autostart  : '
  pct exec "$CTID" -- systemctl is-enabled "$SERVICE_NAME" 2>/dev/null || true
  printf '  Version    : %s\n' "$(pct exec "$CTID" -- bash -c 'cd /opt/habitus 2>/dev/null && git rev-parse --short HEAD 2>/dev/null || echo unbekannt' || true)"
  printf '  Datenbank  : %s\n' "$(pct exec "$CTID" -- bash -c 'if [[ -f /opt/habitus/data/habitus.db ]]; then du -h /opt/habitus/data/habitus.db | cut -f1; else echo "keine"; fi' || true)"
  printf '  Backups    : %s\n' "$(pct exec "$CTID" -- bash -c 'ls -1 /opt/habitus/data/backups 2>/dev/null | wc -l' || true)"

  CT_IP=$(get_ct_ip)
  if [[ -n "$CT_IP" ]]; then
    printf '  IP         : %s\n' "$CT_IP"
    printf '  Web-UI     : http://%s:%s → HTTP %s\n' "$CT_IP" "$APP_PORT" "$(http_code "http://${CT_IP}:${APP_PORT}/")"
    printf '  Health     : %s\n' "$(http_body "http://${CT_IP}:${APP_PORT}${HEALTH_PATH}")"
  else
    msg_warn "Keine IPv4-Adresse auf eth0 ermittelbar."
  fi
  printf '\n'
  printf '  Update     : %s -- --update\n' "$ONE_LINER"
}

# ── Hauptablauf ─────────────────────────────────────────────────────────────
main() {
  parse_args "$@"
  require_root

  if ((DEBUG)); then set -x; fi
  ((NON_INTERACTIVE)) && INTERACTIVE=0
  if [[ ! -t 0 || ! -t 1 ]]; then
    INTERACTIVE=0
  fi

  printf '\n%s╭──────────────────────────────────────────────────────────╮%s\n' "$CY" "$CL"
  printf '%s│%s  %sHabitus%s – Proxmox VE Installer v%s                     %s│%s\n' "$CY" "$CL" "$BO" "$CL" "$INSTALLER_VERSION" "$CY" "$CL"
  printf '%s╰──────────────────────────────────────────────────────────╯%s\n' "$CY" "$CL"

  case "$ACTION" in
    update)
      validate_settings
      do_update
      return 0
      ;;
    status)
      validate_settings
      do_status
      return 0
      ;;
  esac

  if ((INTERACTIVE)); then
    prompt_settings
  fi
  validate_settings

  if [[ -z "$CTID" ]]; then
    CTID=$(next_free_id)
    msg_info "Nächste freie Container-ID: ${CTID}"
  fi
  if ! validate_ctid_free "$CTID"; then
    die "ID ${CTID} ist bereits belegt (CT oder VM). Andere --id wählen oder mit --update aktualisieren."
  fi
  if ! ip link show "$BRIDGE" &>/dev/null 2>&1; then
    msg_warn "Bridge '${BRIDGE}' ist (noch) nicht sichtbar – pct create wird es prüfen."
  fi

  if [[ -z "$CT_PASSWORD" ]]; then
    CT_PASSWORD=$(gen_password)
    msg_info "Root-Passwort des Containers automatisch generiert (wird in der Zusammenfassung angezeigt)."
  fi

  header "Storage & Template"
  select_storage
  select_template

  header "Container"
  create_container
  wait_for_container

  header "Installation"
  install_app

  header "Verifikation"
  verify

  summary
}

main "$@"
