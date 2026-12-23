#!/usr/bin/env bash
# =============================================================================
#  HabitusProxmox – Mock-Harness
#  Testet install/habitus.sh End-to-End gegen gemockte Proxmox-Werkzeuge:
#   - `unshare -rm` mappt den Harness-User auf root (EUID-Prüfung des Scripts)
#   - pct/qm/pvesm/pveam/pvesh/ip/curl/openssl sind Mocks (Fake-BIN)
#   - Der Host-Teil des Installers läuft ECHT (Argumente, Storage-/Template-
#     Wahl, pct create, Verifikation, Update, Status, Fehlerkette)
#   - Das In-Container-Setup wird gepusht und statisch geprüft
#
#  Usage: bash harness/run.sh [-v]   (Exit 0 = alle Cases grün)
# =============================================================================
set -uo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/install/habitus.sh"
[[ -f "$SCRIPT" ]] || { echo "✘ Installer nicht gefunden: $SCRIPT"; exit 1; }

if [[ "${HABITUS_HARNESS_INNER:-}" != "1" ]]; then
  if command -v unshare >/dev/null 2>&1 && unshare -rm true 2>/dev/null; then
    exec unshare -rm env HABITUS_HARNESS_INNER=1 bash "$0" "$@"
  fi
  echo "✘ unshare -rm nicht verfügbar – Harness braucht User-Namespaces." >&2
  exit 1
fi

MK=$(mktemp -d /tmp/habitus-harness.XXXXXX)
KEEP="${HARNESS_KEEP:-0}"
trap 'if [[ "$KEEP" == "1" ]]; then echo "(Behalten: $MK)"; else rm -rf "$MK"; fi' EXIT
HS="$MK/state"
BIN="$MK/bin"
CASES="$MK/cases"
HTTP="$HS/http"
mkdir -p "$HS" "$BIN" "$CASES" "$HTTP"
export HARNESS_STATE="$HS"

CT_IP="10.120.5.42"
PASSED=0; FAILED=0; CUR_NAME=""; CUR_DIR=""; OUT=""; RC=0
VERBOSE=0
[[ "${1:-}" == "-v" ]] && VERBOSE=1

pass() { PASSED=$((PASSED + 1)); echo "  ✔ $CUR_NAME – $1"; }
fail() { FAILED=$((FAILED + 1)); echo "  ✘ $CUR_NAME – $1"; [[ -n "${2:-}" ]] && echo "      ↳ $2"; }
t() { CUR_NAME="$1"; CUR_DIR=$(mktemp -d "$CASES/case.XXXXXX"); }
assert_rc() {
  if [[ "$RC" == "$1" ]]; then pass "exit=$1"; else fail "exit=$RC, erwartet $1"; [[ "$VERBOSE" == 1 ]] && tail -n 30 "$CUR_DIR/out.log"; fi
}
assert_out() {
  if grep -qF -- "$1" "$CUR_DIR/out.log" 2>/dev/null; then pass "Ausgabe enthält: $1"; else fail "Ausgabe enthält NICHT: $1"; fi
}
assert_no_out() {
  if grep -qF -- "$1" "$CUR_DIR/out.log" 2>/dev/null; then fail "Ausgabe enthält (sollte nicht): $1"; else pass "Ausgabe enthält nicht (korrekt): $1"; fi
}
assert_fcontains() {
  if [[ -f "$1" ]] && grep -qF -- "$2" "$1"; then pass "$(basename "$1") enthält: $2"; else fail "$(basename "$1") enthält NICHT: $2"; fi
}
assert_fno_contains() {
  if [[ -f "$1" ]] && grep -qF -- "$2" "$1"; then fail "$(basename "$1") enthält (sollte nicht): $2"; else pass "$(basename "$1") enthält nicht (korrekt): $2"; fi
}
assert_calls() {
  if grep -qF -- "$1" "$HS/calls.log" 2>/dev/null; then pass "Call geloggt: $1"; else fail "Call fehlt: $1"; fi
}
assert_no_calls() {
  if grep -qF -- "$1" "$HS/calls.log" 2>/dev/null; then fail "Call unerwartet: $1"; else pass "Call nicht vorhanden (korrekt): $1"; fi
}

run_installer() {
  OUT=$(HARNESS_STATE="$HS" PATH="$BIN:$PATH" bash "$SCRIPT" "$@" </dev/null 2>&1)
  RC=$?
  printf '%s\n' "$OUT" > "$CUR_DIR/out.log"
  return 0
}

# ── Mocks ───────────────────────────────────────────────────────────────────
cat > "$BIN/_common.sh" <<'EOF'
state_get() { cat "$HARNESS_STATE/$1" 2>/dev/null; }
log_call() { echo "$(basename "$0") $*" >> "$HARNESS_STATE/calls.log"; }
ct_has() { awk -v id="$1" '$1==id {f=1} END {exit !f}' "$HARNESS_STATE/ct_list" 2>/dev/null; }
EOF

cat > "$BIN/pct" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
cmd="${1:-}"
case "$cmd" in
  list)
    echo "VMID       Status     Lock         Name"
    cat "$HARNESS_STATE/ct_list" 2>/dev/null || true
    exit 0
    ;;
  create)
    id="$2"; shift 2
    printf '%s\n' "$*" > "$HARNESS_STATE/pct-create.args"
    host=""; prev=""; cores=2; mem=2048; rootfs=""; net=""; features=""
    for a in "$@"; do
      case "$prev" in
        --hostname) host="$a" ;;
        --cores) cores="$a" ;;
        --memory) mem="$a" ;;
        --rootfs) rootfs="$a" ;;
        --net0) net="$a" ;;
        --features) features="$a" ;;
      esac
      prev="$a"
    done
    echo "$id running $host" >> "$HARNESS_STATE/ct_list"
    cat > "$HARNESS_STATE/ct.$id.conf" <<CONF
hostname: $host
onboot: 1
unprivileged: 1
cores: $cores
memory: $mem
rootfs: $rootfs
net0: $net
features: $features
CONF
    echo "Created container $id"
    exit 0
    ;;
  push)
    if [[ -f "${3:-}" ]]; then cp "$3" "$HARNESS_STATE/pushed-setup.sh"; fi
    exit 0
    ;;
esac
id="${2:-}"; shift 2 2>/dev/null || shift $#
[[ "${1:-}" == "--" ]] && shift
args="$*"
case "$cmd" in
  status)
    if ct_has "$id"; then
      st=$(awk -v id="$id" '$1==id {print $2; exit}' "$HARNESS_STATE/ct_list")
      echo "status: $st"; exit 0
    fi
    exit 1
    ;;
  config)
    if [[ -f "$HARNESS_STATE/ct.$id.conf" ]]; then cat "$HARNESS_STATE/ct.$id.conf"; exit 0; fi
    exit 1
    ;;
  start|stop)
    if ct_has "$id"; then
      new="running"; [[ "$cmd" == "stop" ]] && new="stopped"
      awk -v id="$id" -v st="$new" '$1==id {$2=st} {print}' "$HARNESS_STATE/ct_list" > "$HARNESS_STATE/ct_list.tmp"
      mv "$HARNESS_STATE/ct_list.tmp" "$HARNESS_STATE/ct_list"
      exit 0
    fi
    exit 1
    ;;
  exec)
    if [[ "$args" == *"bash /root/habitus-setup.sh"* ]]; then
      if [[ "$(state_get inner_fail)" == "1" ]]; then
        echo "[setup] FEHLER in Zeile 42 (Exit 1): npm run build – mock"
        exit 1
      fi
      echo "[setup] Setup abgeschlossen – Service habitus neu gestartet"
      exit 0
    fi
    if [[ "$args" == *"ip -4 -o addr show dev eth0"* ]]; then
      echo "${CT_IP:-10.120.5.42}"
      exit 0
    fi
    if [[ "$args" == *"systemctl is-active"* ]]; then
      [[ "$(state_get service_active)" == "1" ]] && { echo active; exit 0; } || { echo inactive; exit 3; }
    fi
    if [[ "$args" == *"systemctl is-enabled"* ]]; then
      echo enabled; exit 0
    fi
    if [[ "$args" == *"python3 -"* || "$args" == "python3 -" ]]; then
      cat >/dev/null
      echo "DB-Backup: /opt/habitus/data/backups/habitus-mock.db"
      exit 0
    fi
    if [[ "$args" == *"rev-parse --short HEAD"* ]]; then
      state_get ct_commit || echo "abc1234"; echo; exit 0
    fi
    if [[ "$args" == *"du -h /opt/habitus/data/habitus.db"* ]]; then
      echo "12K"; exit 0
    fi
    if [[ "$args" == *"ls -1 /opt/habitus/data/backups"* ]]; then
      echo "$(state_get backup_count || echo 1)"; exit 0
    fi
    if [[ "$args" == *"habitus.db"* && "$args" == *"echo yes"* ]]; then
      [[ "$(state_get db_exists || echo 1)" == "1" ]] && echo yes || echo no
      exit 0
    fi
    if [[ "$args" == *"[[ -d /opt/habitus ]]"* ]]; then
      [[ "$(state_get has_app || echo 1)" == "1" ]] && echo yes || echo no
      exit 0
    fi
    if [[ "$args" == *"hostname -I"* ]]; then
      echo "$CT_IP"
      exit 0
    fi
    exit 0
    ;;
esac
exit 0
EOF

cat > "$BIN/qm" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
case "${1:-}" in
  list) echo "VMID NAME STATUS"; cat "$HARNESS_STATE/qm_list" 2>/dev/null || true; exit 0 ;;
  status) grep -q "^${2:-} " "$HARNESS_STATE/qm_list" 2>/dev/null && exit 0 || exit 1 ;;
esac
exit 0
EOF

cat > "$BIN/pvesm" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
if [[ "${1:-}" == "status" ]]; then
  echo "Name             Type     Status     Total (KiB)      Used (KiB)      Available (KiB)      %"
  cat "$HARNESS_STATE/pvesm.txt" 2>/dev/null || true
fi
exit 0
EOF

cat > "$BIN/pveam" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
case "${1:-}" in
  list) cat "$HARNESS_STATE/templates.txt" 2>/dev/null || true ;;
  available) cat "$HARNESS_STATE/available_templates.txt" 2>/dev/null || true ;;
  update) : ;;
  download)
    name="${3:-}"
    echo "local:vztmpl/$name" >> "$HARNESS_STATE/templates.txt"
    ;;
esac
exit 0
EOF

cat > "$BIN/pvesh" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
echo "\"$(state_get nextid || echo 125)\""
exit 0
EOF

cat > "$BIN/ip" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
[[ "${1:-}" == "link" && "${2:-}" == "show" ]] && exit 0
exit 0
EOF

cat > "$BIN/openssl" <<'EOF'
#!/usr/bin/env bash
echo "MockCTPassw0rd12"
EOF

cat > "$BIN/curl" <<'EOF'
#!/usr/bin/env bash
source "$(dirname "$0")/_common.sh"
log_call "$@"
head=0; want=""; url=""
while (($#)); do
  case "$1" in
    -I|--head|-fsSI) head=1; shift ;;
    -w) want="$2"; shift 2 ;;
    -o|--max-time) shift 2 ;;
    http://*|https://*) url="$1"; shift ;;
    *) shift ;;
  esac
done
[[ -n "$url" ]] || exit 0
rest="${url#*://}"; path="/${rest#*/}"
key="root"
case "$path" in
  /) key="root" ;;
  /verlauf) key="verlauf" ;;
  /health) key="health" ;;
  /manifest.webmanifest) key="manifest" ;;
  /sw.js) key="sw" ;;
  /icons/icon-192.png) key="icon192" ;;
  /icons/icon-512.png) key="icon512" ;;
  /icons/icon-maskable-512.png) key="iconmask" ;;
  /icons/apple-touch-icon.png) key="apple" ;;
  /favicon.svg) key="favicon" ;;
  /api/profiles) key="api" ;;
  *) key="other" ;;
esac
code=$(cat "$HARNESS_STATE/http/$key.code" 2>/dev/null || echo 200)
type=$(cat "$HARNESS_STATE/http/$key.type" 2>/dev/null || echo text/plain)
cache=$(cat "$HARNESS_STATE/http/$key.cache" 2>/dev/null || echo "")
bodyfile="$HARNESS_STATE/http/$key.body"
if ((head)); then
  printf 'HTTP/1.1 %s OK\r\n' "$code"
  [[ -n "$cache" ]] && printf 'Cache-Control: %s\r\n' "$cache"
  exit 0
fi
if [[ -n "$want" ]]; then
  case "$want" in
    *content_type*) printf '%s' "$type" ;;
    *http_code*) printf '%s' "$code" ;;
  esac
  exit 0
fi
if [[ "$code" == "200" ]]; then
  [[ -f "$bodyfile" ]] && cat "$bodyfile"
  exit 0
fi
exit 22
EOF

chmod +x "$BIN"/pct "$BIN"/qm "$BIN"/pvesm "$BIN"/pveam "$BIN"/pvesh "$BIN"/ip "$BIN"/openssl "$BIN"/curl

# ── State-Helfer ────────────────────────────────────────────────────────────
http_set() { # key code type cache body
  local k=$1
  printf '%s' "$2" > "$HTTP/$k.code"
  printf '%s' "$3" > "$HTTP/$k.type"
  printf '%s' "$4" > "$HTTP/$k.cache"
  printf '%s' "$5" > "$HTTP/$k.body"
}

http_ok() {
  rm -f "$HTTP"/*
  http_set root 200 "text/html; charset=utf-8" "no-cache, no-store, must-revalidate" "<!doctype html><title>Habitus</title>"
  http_set verlauf 200 "text/html; charset=utf-8" "no-cache, no-store, must-revalidate" "<!doctype html><title>Verlauf</title>"
  http_set health 200 "application/json" "no-store" '{"status":"ok","app":"habitus","version":"1.0.0"}'
  http_set manifest 200 "application/manifest+json" "no-cache, no-store, must-revalidate" '{"name":"Habitus","display": "standalone","start_url": "/","icons":[{"purpose": "maskable"}]}'
  http_set sw 200 "application/javascript" "no-cache, no-store, must-revalidate" "self.addEventListener('fetch',()=>{});"
  http_set icon192 200 "image/png" "public, max-age=86400" "PNG192"
  http_set icon512 200 "image/png" "public, max-age=86400" "PNG512"
  http_set iconmask 200 "image/png" "public, max-age=86400" "PNGMASK"
  http_set apple 200 "image/png" "public, max-age=86400" "PNGAPPLE"
  http_set favicon 200 "image/svg+xml" "public, max-age=86400" "<svg/>"
  http_set api 200 "application/json" "no-store" "[]"
}

reset_state() {
  : > "$HS/calls.log"
  : > "$HS/ct_list"
  : > "$HS/qm_list"
  : > "$HS/templates.txt"
  rm -f "$HS/pct-create.args" "$HS/pushed-setup.sh" "$HS"/ct.*.conf
  echo "$CT_IP" > "$HS/ct_ip"
  echo "1" > "$HS/service_active"
  echo "1" > "$HS/db_exists"
  echo "1" > "$HS/has_app"
  echo "0" > "$HS/inner_fail"
  echo "125" > "$HS/nextid"
  echo "abc1234" > "$HS/ct_commit"
  echo "1" > "$HS/backup_count"
  cat > "$HS/pvesm.txt" <<'T'
local             dir     active        98497780        48266420        50231360   48.99%
local-lvm     lvmthin     active       104857600        89400000        15457600   85.26%
T
  # (nur Datenzeilen – der Header kommt aus dem Mock)
  cat > "$HS/available_templates.txt" <<'T'
system          debian-13-standard_13.6-1_arm64.tar.zst
system          debian-13-standard_13.6-1_amd64.tar.zst
system          debian-12-standard_12.12-1_arm64.tar.zst
system          debian-12-standard_12.12-1_amd64.tar.zst
T
  echo "local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst" >> "$HS/templates.txt"
  # Fremde bestehende CTs (dürfen nie angefasst werden)
  cat > "$HS/ct_list" <<'T'
100 running bulletjournal
119 stopped hermes-life-os
121 running hermes-life-os
T
  for id in 100 119 121; do
    printf 'hostname: fremd-%s\nonboot: 1\nunprivileged: 1\n' "$id" > "$HS/ct.$id.conf"
  done
  http_ok
}

# ── Statische Prüfungen ────────────────────────────────────────────────────
t "Syntax & statische Pflichtmuster"
assert_cmd() { if bash -n "$SCRIPT" 2>/dev/null; then pass "bash -n"; else fail "bash -n"; fi; }
assert_cmd
if command -v shellcheck >/dev/null 2>&1; then
  if shellcheck -S warning "$SCRIPT"; then pass "shellcheck -S warning"; else fail "shellcheck"; fi
else
  echo "  ℹ shellcheck nicht installiert – übersprungen"
fi
for m in 'set -Eeuo pipefail' 'pct create' '--unprivileged' '--features "nesting=1,keyctl=1"' '--onboot 1' 'no-cache' 'pveam available --section system' 'lvmthin' 'FEHLER ====' 'journalctl -u' 'systemctl is-active' '--update' '--status' '--non-interactive' '--debug'; do
  if grep -qF -- "$m" "$SCRIPT"; then pass "Skript enthält: $m"; else fail "Skript enthält NICHT: $m"; fi
done

# ── Hilfe & Validierung ────────────────────────────────────────────────────
reset_state; t "--help"
run_installer --help
assert_rc 0
assert_out "Proxmox VE One-Liner Installer"
assert_out "--non-interactive"
assert_out "raw.githubusercontent.com/HatchetMan111/HabitusProxmox/main/install/habitus.sh"
assert_no_calls "pct create"

reset_state; t "Ungültige Option"
run_installer --gibtsnicht
assert_rc 1
assert_out "Unbekannte Option"

reset_state; t "Statische IP ohne Gateway"
run_installer --non-interactive --id 130 --ip 192.168.1.50/24
assert_rc 1
assert_out "wird --gateway benötigt"

reset_state; t "Ungültiger Hostname"
run_installer --non-interactive --id 130 --hostname "Bad_Host!"
assert_rc 1
assert_out "Ungültiger Hostname"

reset_state; t "Ungültige Disk"
run_installer --non-interactive --id 130 --disk 1
assert_rc 1
assert_out "Disk muss"

reset_state; t "Bereits belegte CT-ID (pct)"
run_installer --non-interactive --id 100
assert_rc 1
assert_out "bereits belegt"
assert_no_calls "pct create"

reset_state; echo "130 running fremde-vm" > "$HS/qm_list"; t "Bereits belegte VM-ID (qm)"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "bereits belegt"
assert_no_calls "pct create"

reset_state; t "Unbekannter Storage"
run_installer --non-interactive --id 130 --storage gibtEsNicht
assert_rc 1
assert_out "existiert nicht oder unterstützt kein rootdir"
assert_no_calls "pct create"

# ── Storage-Wahl ───────────────────────────────────────────────────────────
reset_state; t "Storage: Thin-Pool mit zu wenig Reserve → dir/local"
run_installer --non-interactive --id 130
assert_rc 0
assert_out "Storage automatisch gewählt: local"
assert_out "Thin-Pool"
assert_calls "pct create"
if grep -q -- '--rootfs local:4' "$HS/pct-create.args"; then pass "rootfs local:4"; else fail "rootfs nicht local:4"; fi
if grep -q -- '--rootfs local-lvm' "$HS/pct-create.args"; then fail "Thin-Pool trotz fehlender Reserve gewählt"; else pass "Thin-Pool nicht gewählt"; fi

reset_state; t "Storage: Thin-Pool mit genug Reserve → lvmthin zuerst"
cat > "$HS/pvesm.txt" <<'T'
local             dir     active        98497780        18266420        80231360   18.55%
local-lvm     lvmthin     active       104857600        39400000        65457600   37.57%
T
run_installer --non-interactive --id 130
assert_rc 0
assert_out "Storage automatisch gewählt: local-lvm"
if grep -q -- '--rootfs local-lvm:4' "$HS/pct-create.args"; then pass "rootfs local-lvm:4"; else fail "rootfs nicht local-lvm:4"; fi

reset_state; t "Storage: nirgends genug Platz → Abbruch vor pct create"
cat > "$HS/pvesm.txt" <<'T'
local             dir     active        98497780        95497780         3000000   96.95%
local-lvm     lvmthin     active       104857600        100000000         4857600   95.37%
T
run_installer --non-interactive --id 130
assert_rc 1
assert_out "Kein Storage hat genug freien Platz"
assert_no_calls "pct create"

reset_state; t "Storage: explizit vorgegeben"
run_installer --non-interactive --id 130 --storage local-lvm
assert_rc 0
assert_out "explizit vorgegeben"
if grep -q -- '--rootfs local-lvm:4' "$HS/pct-create.args"; then pass "rootfs local-lvm:4 (explizit)"; else fail "rootfs nicht local-lvm:4"; fi

# ── Template-Wahl ──────────────────────────────────────────────────────────
reset_state; t "Template: vorhandenes Debian 13 bevorzugt"
run_installer --non-interactive --id 130
assert_rc 0
assert_no_calls "pveam download"
if grep -q 'debian-13-standard' "$HS/pct-create.args"; then pass "nutzt Debian-13-Template"; else fail "Debian-13-Template nicht genutzt"; fi

reset_state; : > "$HS/templates.txt"; t "Template: Download wenn nicht vorhanden"
run_installer --non-interactive --id 130
assert_rc 0
assert_calls "pveam download local debian-13-standard_13.6-1_amd64.tar.zst"
assert_out "Template bereit: local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst"
assert_no_out "arm64"

reset_state; : > "$HS/templates.txt"; t "Template: fremde Architektur (arm64) wird ignoriert"
run_installer --non-interactive --id 130
assert_rc 0
assert_out "Host-Architektur: amd64"
assert_out "Template: debian-13-standard_13.6-1_amd64.tar.zst"
assert_no_calls "arm64"
if grep -q 'arm64' "$CUR_DIR/out.log"; then fail "arm64 in Ausgabe/Calls aufgetaucht"; else pass "kein arm64 verwendet"; fi

reset_state; : > "$HS/templates.txt"; cat > "$HS/available_templates.txt" <<'T'
system          debian-13-standard_13.6-1_arm64.tar.zst
T
t "Template: nur fremde Architektur verfügbar → Abbruch"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "für Architektur amd64 verfügbar"
assert_no_calls "pct create"

reset_state; : > "$HS/templates.txt"; cat > "$HS/available_templates.txt" <<'T'
system          debian-12-standard_12.12-1_amd64.tar.zst
T
t "Template: Fallback auf Debian 12"
run_installer --non-interactive --id 130
assert_rc 0
assert_out "Template: debian-12-standard_12.12-1_amd64.tar.zst"
assert_no_calls "debian-13-standard"

# ── Vollständiger Install ──────────────────────────────────────────────────
reset_state; t "Install happy path (explizite ID)"
run_installer --non-interactive --id 130
assert_rc 0
A="$HS/pct-create.args"
for a in '--hostname habitus' '--cores 2' '--memory 2048' '--swap 2048' '--unprivileged 1' '--onboot 1' '--start 1' '--ostype debian' '--features nesting=1,keyctl=1' '--net0 name=eth0,bridge=vmbr0,ip=dhcp' '--password MockCTPassw0rd12'; do
  if grep -qF -- "$a" "$A"; then pass "pct create: $a"; else fail "pct create fehlt: $a"; fi
done
assert_out "http://10.120.5.42:8080"
assert_out "MockCTPassw0rd12"
assert_out "Ressourcen   : 2 vCPU, 2048 MB RAM, 4 GB Disk (Storage: local)"
assert_out "Verifikation bestanden"
assert_out "Service habitus ist aktiv"
assert_out "Health-Check /health: {\"status\":\"ok\",\"app\":\"habitus\""
assert_out "Cache-Control sw.js: no-cache, no-store, must-revalidate"
assert_out "Cache-Control manifest.webmanifest: no-cache, no-store, must-revalidate"
assert_out "Manifest enthält display=standalone, start_url=/, maskable Icon"
assert_calls "pct push 130"
for c in 'pct status 130' 'pct exec 130' 'pveam update' 'pveam available --section system'; do assert_calls "$c"; done
for other in 100 119 121; do assert_no_calls "pct stop $other"; assert_no_calls "pct destroy $other"; done
P="$HS/pushed-setup.sh"
for m in 'python3 -m venv' 'requirements.txt' 'npm ci --no-audit' 'npm run build' 'useradd --system' 'chmod 600 "$ENV_FILE"' 'systemctl enable' 'deploy/habitus.service' 'HABITUS_DB=' 'HABITUS_STATIC=' 'https://github.com/HatchetMan111/HabitusProxmox.git' 'dist/sw.js' 'dist/manifest.webmanifest' 'dist/icons/apple-touch-icon.png'; do
  assert_fcontains "$P" "$m"
done
assert_fno_contains "$P" 'systemctl enable --now habitus'
assert_fcontains "$P" 'chown root:root "$ENV_FILE"'
assert_fcontains "$P" 'systemctl restart habitus'
assert_fcontains "$P" 'useradd --system --home-dir "$DATA_DIR" --no-create-home --shell /usr/sbin/nologin "$APP_USER"'
assert_fcontains "$P" 'git -c safe.directory="$APP_DIR" -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"'
assert_fcontains "$P" 'git -c safe.directory="$APP_DIR" -C "$APP_DIR" reset --hard "origin/${BRANCH}"'
assert_fcontains "$P" 'rm -rf node_modules /root/.npm'
assert_fcontains "$P" 'chmod 750 "$DATA_DIR"'

reset_state; t "Install: Auto-CTID via pvesh nextid"
run_installer --non-interactive
assert_rc 0
assert_out "Nächste freie Container-ID: 125"
assert_calls "pct create 125"
assert_out "Container-ID : 125"

reset_state; t "Install: Umgebungsvariablen (CTID/CPU/RAM/DISK)"
CTID=131 CPU=4 RAM=4096 DISK=8 run_installer --non-interactive
assert_rc 0
assert_calls "pct create 131"
assert_out "Ressourcen   : 4 vCPU, 4096 MB RAM, 8 GB Disk"
assert_no_calls "pct create 125"

reset_state; t "Install: statische IP + Gateway + Root-Passwort"
run_installer --non-interactive --id 130 --ip 192.168.1.50/24 --gateway 192.168.1.1 --root-pw "MeinPasswort123" --cores=3 --memory=3072 --disk=6 --hostname habitus-test
assert_rc 0
if grep -qF -- '--net0 name=eth0,bridge=vmbr0,ip=192.168.1.50/24,gw=192.168.1.1' "$HS/pct-create.args"; then pass "net0 statisch"; else fail "net0 statisch fehlt"; fi
assert_out "MeinPasswort123"
assert_out "Hostname     : habitus-test"
assert_out "3 vCPU, 3072 MB RAM, 6 GB Disk"
assert_calls "pct create 130"

# ── Verifikations-Fehler ───────────────────────────────────────────────────
reset_state; echo "0" > "$HS/service_active"; t "Verify: Service inaktiv → Exit 1 + Diagnose"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "Service habitus ist NICHT aktiv"
assert_out "Installation unvollständig"
assert_out "Diagnose"
assert_calls "systemctl status habitus --no-pager -l"
assert_calls "journalctl -u habitus -n 60 --no-pager"

reset_state; http_set health 503 "application/json" "no-store" '{"status":"down"}'; t "Verify: Health falsch"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "Health-Check /health fehlgeschlagen"
assert_out "Health-Check /health fehlgeschlagen: <keine Antwort>"

reset_state; http_set manifest 200 "application/manifest+json" "no-store" '{"name":"Habitus","display":"standalone","start_url":"/","icons":[{"purpose":"any"}]}'; t "Verify: Maskable-Icon fehlt im Manifest"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "Manifest wirkt unvollständig"

reset_state; http_set sw 200 "application/javascript" "public, max-age=3600" "x"; t "Verify: sw.js ohne no-cache"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "sw.js wird ohne no-cache ausgeliefert"

reset_state; http_set manifest 200 "application/manifest+json" "public, max-age=3600" '{"display": "standalone","start_url": "/","purpose": "maskable"}'; t "Verify: Manifest ohne no-cache"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "manifest.webmanifest wird ohne no-cache ausgeliefert"

reset_state; http_set icon512 404 "text/html" "" "not found"; t "Verify: Icon 404"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "/icons/icon-512.png"

reset_state; echo "1" > "$HS/inner_fail"; t "Setup-Fehler im Container → FEHLER-Block"
run_installer --non-interactive --id 130
assert_rc 1
assert_out "FEHLER ===================="
assert_out "Phase     : App-Installation"
assert_out "Exit-Code : 1"
assert_out "Container 130 wurde NICHT gelöscht"
assert_out "npm run build – mock"

reset_state; t "Setup-Fehler mit --debug (Trace)"
run_installer --non-interactive --id 130 --debug
assert_rc 0
assert_out "+ msg_ok"
assert_out "Verifikation bestanden"

# ── Update ─────────────────────────────────────────────────────────────────
reset_state; cat >> "$HS/ct_list" <<'T'
130 stopped habitus
T
cat > "$HS/ct.130.conf" <<'T'
hostname: habitus
onboot: 1
unprivileged: 1
cores: 2
memory: 2048
rootfs: local:subvol-130-disk-0,size=4G
net0: name=eth0,bridge=vmbr0,ip=dhcp
features: nesting=1,keyctl=1
T
t "Update: per --id, startet gestoppten CT, Backup, Setup, Verify"
run_installer --non-interactive --update --id 130
assert_rc 0
assert_out "Starte gestoppten Container 130"
assert_calls "pct start 130"
assert_out "DB-Backup: /opt/habitus/data/backups/habitus-mock.db"
assert_out "Datenbank gesichert"
assert_out "Setup-Skript erfolgreich abgeschlossen"
assert_out "Verifikation bestanden"
assert_no_calls "pct create"
if [[ -f "$HS/pushed-setup.sh" ]]; then pass "Setup erneut gepusht"; else fail "Setup nicht gepusht"; fi

reset_state; cat >> "$HS/ct_list" <<'T'
130 running habitus
T
cat > "$HS/ct.130.conf" <<'T'
hostname: habitus
onboot: 1
unprivileged: 1
T
t "Update: Auto-Erkennung per Hostname"
run_installer --non-interactive --update
assert_rc 0
assert_out "Container automatisch erkannt: CT 130 (Hostname habitus)"
assert_no_calls "pct start"
assert_no_calls "pct create"
if grep -q 'DB-Backup:' "$CUR_DIR/out.log"; then pass "Backup lief"; else fail "Backup fehlt"; fi

reset_state; t "Update: kein Container mit Hostname habitus → Fehler"
run_installer --non-interactive --update
assert_rc 1
assert_out "Kein Container mit Hostname 'habitus' gefunden"

reset_state; cat >> "$HS/ct_list" <<'T'
130 running fremd
T
printf 'hostname: fremd\n' > "$HS/ct.130.conf"
echo "0" > "$HS/has_app"
t "Update: CT existiert, aber keine Habitus-Installation"
run_installer --non-interactive --update --id 130
assert_rc 1
assert_out "keine Habitus-Installation unter /opt/habitus"

reset_state; cat >> "$HS/ct_list" <<'T'
130 running habitus
T
printf 'hostname: habitus\n' > "$HS/ct.130.conf"
echo "0" > "$HS/db_exists"
t "Update: ohne vorhandene DB kein Backup nötig"
run_installer --non-interactive --update --id 130
assert_rc 0
assert_out "Noch keine Datenbank vorhanden"
assert_no_calls "python3 -"

# ── Status ─────────────────────────────────────────────────────────────────
reset_state; cat >> "$HS/ct_list" <<'T'
130 running habitus
T
cat > "$HS/ct.130.conf" <<'T'
hostname: habitus
onboot: 1
unprivileged: 1
cores: 2
memory: 2048
rootfs: local:subvol-130-disk-0,size=4G
net0: name=eth0,bridge=vmbr0,ip=dhcp
features: nesting=1,keyctl=1
T
echo "2" > "$HS/backup_count"
t "Status: laufender CT"
run_installer --non-interactive --status --id 130
assert_rc 0
assert_out "Habitus – Status (CT 130)"
assert_out "hostname: habitus"
assert_out "onboot: 1"
assert_out "unprivileged: 1"
assert_out "Service    : active"
assert_out "Autostart  : enabled"
assert_out "Version    : abc1234"
assert_out "Datenbank  : 12K"
assert_out "Backups    : 2"
assert_out "Web-UI     : http://10.120.5.42:8080"
assert_out "Health     : {\"status\":\"ok\",\"app\":\"habitus\""
assert_no_calls "pct create"

reset_state; cat >> "$HS/ct_list" <<'T'
130 stopped habitus
T
printf 'hostname: habitus\n' > "$HS/ct.130.conf"
t "Status: gestoppter CT (Hinweis, kein Fehler)"
run_installer --non-interactive --status --id 130
assert_rc 0
assert_out "Container 130 ist gestoppt"

reset_state; t "Status: unbekannter CT"
run_installer --non-interactive --status --id 130
assert_rc 1
assert_out "Container 130 existiert nicht"

# ── Aufräumen: Installer-Logs aus /tmp entfernen ───────────────────────────
rm -f /tmp/habitus-installer-*.log 2>/dev/null || true

echo
echo "════════════════════════════════════════════"
echo "  ERGEBNIS: ${PASSED} bestanden, ${FAILED} fehlgeschlagen"
echo "════════════════════════════════════════════"
((FAILED == 0))
