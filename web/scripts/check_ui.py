#!/usr/bin/env python3
"""Playwright-Prüfung für Habitus: Layout, Bedienbarkeit, PWA, Offline.

Aufruf:
    python3 web/scripts/check_ui.py --base http://127.0.0.1:8080 --out /tmp/shots
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

MOBILE = [320, 360, 375, 390, 414, 430]
DESKTOP = [768, 1024, 1280, 1440, 1920]
ALL = MOBILE + DESKTOP
ROUTES = ["/", "/verlauf", "/gewohnheiten", "/statistik", "/profil"]

OVERFLOW_JS = """
() => {
  const vw = window.innerWidth;
  const sw = document.documentElement.scrollWidth;
  const bodySw = document.body.scrollWidth;
  const offenders = [];
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.position === 'fixed') continue;
    if (el.closest('.skip-link') || el.closest('.sr-only') || el.classList.contains('sr-only')) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && (r.right > vw + 1 || r.left < -1) && cs.visibility !== 'hidden' && cs.display !== 'none') {
      // Elemente in horizontal scrollbaren Containern (z. B. Emoji-Reihe) sind erlaubt
      let p = el.parentElement, scrollable = false;
      while (p && p !== document.body) {
        const ps = getComputedStyle(p);
        if (['auto', 'scroll', 'hidden', 'clip'].includes(ps.overflowX)) { scrollable = true; break; }
        p = p.parentElement;
      }
      if (!scrollable) offenders.push({tag: el.tagName, cls: (el.className || '').toString().slice(0, 60), left: Math.round(r.left), right: Math.round(r.right)});
      if (offenders.length > 8) break;
    }
  }
  return {vw, sw, bodySw, offenders};
}
"""

TARGETS_JS = """
() => {
  const bad = [];
  const sel = 'button, a[href], input:not([type="hidden"]), select, textarea';
  for (const el of document.querySelectorAll(sel)) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (el.closest('.sr-only')) continue;
    const inlineLink = el.tagName === 'A' && el.closest('p, .empty-hint, .field-hint, .tl-sub, .info-box');
    if (inlineLink) continue;
    if (r.height < 39.5 || r.width < 39.5) {
      bad.push({tag: el.tagName, cls: (el.className || '').toString().slice(0, 50), label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height)});
    }
  }
  return bad;
}
"""

FONTS_JS = """
() => {
  const bad = [];
  for (const el of document.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const fs = parseFloat(cs.fontSize);
    if (fs < 15.9) bad.push({tag: el.tagName, id: el.id, cls: (el.className || '').toString().slice(0, 40), fs});
  }
  return bad;
}
"""


def check_viewport(browser, base: str, out: Path, width: int, height: int, shots: bool) -> dict:
    ctx = browser.new_context(viewport={"width": width, "height": height}, device_scale_factor=1, locale="de-DE")
    page = ctx.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    result: dict = {"width": width, "routes": {}, "errors": errors}

    for route in ROUTES:
        page.goto(base + route, wait_until="networkidle")
        page.wait_for_selector(".page", timeout=15000)
        page.wait_for_timeout(250)
        ov = page.evaluate(OVERFLOW_JS)
        targets = page.evaluate(TARGETS_JS)
        fonts = page.evaluate(FONTS_JS)
        result["routes"][route] = {"overflow": ov, "smallTargets": targets, "smallFonts": fonts}
        if shots:
            name = "home" if route == "/" else route.strip("/")
            page.screenshot(path=str(out / f"{name}-{width}.png"), full_page=True)
    ctx.close()
    return result


def run_flows(browser, base: str, out: Path) -> dict:
    """Echte Bedienung im Mobil-Viewport (390×844)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, locale="de-DE")
    page = ctx.new_page()
    errors: list[str] = []
    page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    out_flows: dict = {"errors": errors}

    page.goto(base + "/", wait_until="networkidle")
    page.wait_for_selector(".page")
    profile_name = page.locator(".profile-chip-text strong").first.inner_text()

    # 1. Stimmung
    page.get_by_role("button", name="Glücklich festhalten").click()
    page.wait_for_selector(".toast")
    out_flows["emotionToast"] = page.locator(".toast").last.inner_text()

    # 2. Gute Gewohnheit
    page.get_by_role("button", name="Wasser trinken als erledigt eintragen").click()
    page.wait_for_timeout(500)
    out_flows["habitActive"] = page.locator(".habit-card.is-active").count()

    # 3. Notiz mit Tags
    page.locator("#quick-note").fill("Erster Testeintrag über die Oberfläche.")
    page.locator("#quick-note-tags").fill("test, ruhe")
    page.locator(".note-form").get_by_role("button", name="Festhalten").click()
    page.wait_for_timeout(900)
    out_flows["noteToast"] = page.locator(".toast").last.inner_text()

    # 4. Verlauf: Einträge da, Filter
    page.get_by_role("link", name="Verlauf", exact=True).first.click()
    page.wait_for_selector(".timeline")
    out_flows["historyEntries"] = page.locator(".tl-item").count()
    page.get_by_role("button", name="Notizen", exact=True).click()
    page.wait_for_timeout(250)
    out_flows["historyNotes"] = page.locator(".tl-item").count()

    # 5. Gewohnheiten: anlegen, Detail, bearbeiten, löschen
    page.get_by_role("link", name="Gewohnheiten", exact=True).first.click()
    page.wait_for_selector(".habit-list")
    page.get_by_role("button", name="Gewohnheit anlegen").click()
    page.wait_for_selector(".modal-card")
    page.locator("#habit-name").fill("Täglich 10 Minuten spazieren")
    page.locator(".modal-card").get_by_role("button", name="Mittel").click()
    page.locator(".modal-card").get_by_role("button", name="Gewohnheit anlegen").click()
    page.wait_for_selector(".modal-card", state="detached")
    out_flows["habitCreated"] = page.locator(".habit-row", has_text="Täglich 10 Minuten spazieren").count()
    page.locator(".habit-row", has_text="Täglich 10 Minuten spazieren").locator(".habit-row-main").click()
    page.wait_for_selector(".detail-hero")
    out_flows["detailTitle"] = page.locator(".detail-hero h1").inner_text()
    page.get_by_role("button", name="Jetzt eintragen").click()
    page.wait_for_timeout(700)
    out_flows["detailToday"] = page.locator(".section-head .serif").first.inner_text()
    page.get_by_role("button", name="Bearbeiten").first.click()
    page.wait_for_selector(".modal-card")
    page.locator("#habit-name").fill("Täglich 15 Minuten spazieren")
    page.locator(".modal-card").get_by_role("button", name="Speichern", exact=True).click()
    page.wait_for_selector(".modal-card", state="detached")
    out_flows["detailRenamed"] = page.locator(".detail-hero h1").inner_text()
    page.get_by_role("link", name="Alle Gewohnheiten").click()
    page.wait_for_selector(".habit-list")
    page.locator(".habit-row", has_text="Täglich 15 Minuten spazieren").get_by_role("button", name=re.compile(r"löschen$")).click()
    page.wait_for_selector(".modal-card")
    page.locator(".modal-card").get_by_role("button", name="Gewohnheit löschen").click()
    page.wait_for_selector(".modal-card", state="detached")
    out_flows["habitAfterDelete"] = page.locator(".habit-row", has_text="Täglich 15 Minuten spazieren").count()

    # 6. Statistik
    page.get_by_role("link", name="Statistik", exact=True).first.click()
    page.wait_for_selector(".stat-cards")
    out_flows["statsCards"] = page.locator(".stat-card").count()
    out_flows["heatmapCells"] = page.locator(".hm-grid .hm-cell").count()
    if out_flows["heatmapCells"] != 84:
        errors.append(f"Heatmap hat {out_flows['heatmapCells']} statt 84 Zellen")
    page.screenshot(path=str(out / "flow-statistik-390.png"), full_page=True)

    # 7. Profil: Theme, Export, Umbenennen, Anlegen
    page.get_by_role("link", name="Profil", exact=True).first.click()
    page.wait_for_selector(".profile-list")
    page.get_by_role("button", name="Dunkel").click()
    out_flows["themeDark"] = page.evaluate("document.documentElement.dataset.theme")
    page.wait_for_timeout(250)
    page.screenshot(path=str(out / "flow-profil-dark-390.png"), full_page=True)
    with page.expect_download() as dl:
        page.get_by_role("button", name="Export (JSON)").click()
    download = dl.value
    export_path = out / "export.json"
    download.save_as(str(export_path))
    data = json.loads(export_path.read_text())
    out_flows["export"] = {"file": download.suggested_filename, "habits": len(data.get("habits", [])), "activities": len(data.get("activities", [])), "notes": len(data.get("notes", [])), "tags": len(data.get("tags", []))}
    page.get_by_role("button", name="Hell").click()

    # Neues Profil + zurückwechseln
    page.get_by_role("button", name="Neues Profil").click()
    page.wait_for_selector(".modal-card")
    page.locator("#profile-new-name").fill("Testprofil")
    page.locator(".modal-card").get_by_role("button", name="Profil anlegen").click()
    page.wait_for_selector(".modal-card", state="detached")
    page.wait_for_timeout(400)
    out_flows["profiles"] = page.locator(".profile-row").count()
    out_flows["activeProfile"] = page.locator(".profile-row.active strong").inner_text()
    ctx.close()

    # Zurück auf das Ursprungsprofil wechseln (per API, damit Folge-Tests stabil sind)
    ctx2 = browser.new_context(viewport={"width": 390, "height": 844}, locale="de-DE")
    p2 = ctx2.new_page()
    p2.goto(base + "/profil", wait_until="networkidle")
    p2.wait_for_selector(".profile-list")
    p2.locator(".profile-row", has_text="Testprofil").locator(".profile-pick").click()
    p2.wait_for_timeout(600)
    p2.locator(".profile-row.active", has_text="Testprofil").locator(".profile-row-actions .icon-btn.danger").click()
    p2.wait_for_selector(".modal-card")
    p2.locator(".modal-card").get_by_role("button", name="Profil endgültig löschen").click()
    p2.wait_for_selector(".modal-card", state="detached")
    p2.wait_for_timeout(400)
    out_flows["profilesAfterCleanup"] = p2.locator(".profile-row").count()
    ctx2.close()
    return out_flows


def run_pwa(browser, base: str, out: Path) -> dict:
    """PWA: Manifest, Icons, Service Worker, Offline-Neustart (nur auf localhost/HTTPS sinnvoll)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="de-DE")
    page = ctx.new_page()
    res: dict = {}
    page.goto(base + "/", wait_until="networkidle")
    page.wait_for_selector(".page")

    manifest = page.evaluate("async () => { const r = await fetch('/manifest.webmanifest'); return {status: r.status, cache: r.headers.get('cache-control'), type: r.headers.get('content-type'), body: await r.json()}; }")
    res["manifest"] = {"status": manifest["status"], "cache": manifest["cache"], "type": manifest["type"], "name": manifest["body"].get("name"), "short_name": manifest["body"].get("short_name"), "display": manifest["body"].get("display"), "start_url": manifest["body"].get("start_url"), "theme_color": manifest["body"].get("theme_color"), "icons": manifest["body"].get("icons")}

    icons = {}
    for icon in manifest["body"].get("icons", []):
        info = page.evaluate("async (src) => { const r = await fetch(src); const b = await r.blob(); const bmp = await createImageBitmap(b); return {status: r.status, type: r.headers.get('content-type'), w: bmp.width, h: bmp.height}; }", icon["src"])
        icons[icon["src"]] = {**info, "declared": icon.get("sizes"), "purpose": icon.get("purpose")}
    res["icons"] = icons

    # SW-Registrierung + Cache-Inhalt
    sw = page.evaluate("""async () => {
      if (!('serviceWorker' in navigator)) return {supported: false};
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      const cache = keys.length ? await caches.open(keys[0]) : null;
      const urls = cache ? (await cache.keys()).map(r => new URL(r.url).pathname) : [];
      return {supported: true, controller: !!navigator.serviceWorker.controller, active: !!reg.active, script: reg.active && reg.active.scriptURL, caches: keys, cachedUrls: urls};
    }""")
    res["serviceWorker"] = sw

    # Offline: Seite neu laden, App muss aus dem Cache starten
    ctx.set_offline(True)
    try:
        page.reload(wait_until="domcontentloaded", timeout=15000)
        page.wait_for_selector(".page", timeout=10000)
        page.wait_for_timeout(600)
        res["offlineReload"] = {
            "ok": True,
            "heading": page.locator("h1").first.inner_text(),
            "banner": page.locator(".offline-banner").count(),
            "bannerText": page.locator(".offline-banner").first.inner_text() if page.locator(".offline-banner").count() else "",
            "noteVisible": page.locator(".mini-row", has_text="Erster Testeintrag").count(),
            "timelineRows": page.locator(".mini-row").count(),
        }
        page.screenshot(path=str(out / "pwa-offline-390.png"), full_page=True)
    except Exception as exc:  # noqa: BLE001
        res["offlineReload"] = {"ok": False, "error": str(exc)[:300]}
    ctx.set_offline(False)
    page.wait_for_timeout(300)
    ctx.close()
    return res


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8080")
    ap.add_argument("--out", default="/tmp/opencode/shots")
    ap.add_argument("--flows", action="store_true")
    ap.add_argument("--pwa", action="store_true")
    ap.add_argument("--widths", default="")
    ap.add_argument("--no-shots", action="store_true")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    widths = [int(w) for w in args.widths.split(",") if w] or ALL

    report: dict = {"base": args.base, "time": time.strftime("%Y-%m-%d %H:%M:%S"), "viewports": []}
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for w in widths:
            h = 844 if w <= 430 else 600 if w <= 430 else (1024 if w <= 1024 else 900)
            if w <= 430:
                h = 844 if w in (390, 414) else 740
            r = check_viewport(browser, args.base, out, w, h, shots=not args.no_shots)
            report["viewports"].append(r)
            status = "OK"
            for route, data in r["routes"].items():
                ov = data["overflow"]
                if ov["sw"] > ov["vw"] or ov["offenders"] or data["smallTargets"] or data["smallFonts"] or r["errors"]:
                    status = "CHECK"
            print(f"[{status}] {w}px: " + " | ".join(
                f"{route}: sw={d['overflow']['sw']}/vw={d['overflow']['vw']} off={len(d['overflow']['offenders'])} small={len(d['smallTargets'])} fonts={len(d['smallFonts'])}"
                for route, d in r["routes"].items()))
            if r["errors"]:
                print("   errors:", r["errors"][:3])
        if args.flows:
            report["flows"] = run_flows(browser, args.base, out)
            print("FLOWS:", json.dumps(report["flows"], ensure_ascii=False))
        if args.pwa:
            report["pwa"] = run_pwa(browser, args.base, out)
            print("PWA:", json.dumps(report["pwa"], ensure_ascii=False))
        browser.close()

    (out / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    bad = False
    for vp in report["viewports"]:
        for route, data in vp["routes"].items():
            ov = data["overflow"]
            if ov["sw"] > ov["vw"] or ov["offenders"] or data["smallTargets"] or data["smallFonts"]:
                bad = True
                print(f"  ! {vp['width']}px {route}: overflow={ov['offenders'][:3]} smallTargets={data['smallTargets'][:4]} smallFonts={data['smallFonts'][:3]}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
