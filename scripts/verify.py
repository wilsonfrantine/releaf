#!/usr/bin/env python3
"""Zero-dependency verification suite for Releaf Reader."""

import argparse
import http.server
import json
import pathlib
import re
import shutil
import socketserver
import subprocess
import sys
import threading
import urllib.request
from collections import Counter

ROOT = pathlib.Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
TESTS_DIR = ROOT / "scripts" / "tests"


def check_service_worker() -> tuple[str, set[str], set[str], set[str]]:
    """Verify sw.js cache key, asset parity, and on-disk existence."""
    sw_text = (WEB / "sw.js").read_text(encoding="utf-8")
    match = re.search(r'SHELL_CACHE\s*=\s*"([^"]+)"', sw_text)
    if not match:
        raise AssertionError("Missing SHELL_CACHE declaration in web/sw.js")
    cache_name = match.group(1)

    sw_paths = set(re.findall(r'"(\./[^"]+)"', sw_text))
    css_files = {f"./{p.relative_to(WEB).as_posix()}" for p in (WEB / "css").rglob("*.css")}
    js_files = {f"./{p.relative_to(WEB).as_posix()}" for p in (WEB / "js").rglob("*.js")}
    vendor_dir = WEB / "vendor"
    opt_dir = vendor_dir / "optional"
    vendor_files = {
        f"./{p.relative_to(WEB).as_posix()}"
        for p in vendor_dir.rglob("*")
        if p.is_file() and opt_dir not in p.parents
    }
    opt_vendor_files = (
        {f"./{p.relative_to(WEB).as_posix()}" for p in opt_dir.rglob("*") if p.is_file()}
        if opt_dir.is_dir()
        else set()
    )

    missing_css = css_files - sw_paths
    if missing_css:
        raise AssertionError(f"Unlisted CSS modules in web/sw.js: {sorted(missing_css)}")

    index_html = (WEB / "index.html").read_text(encoding="utf-8")
    linked_css_list = re.findall(r'<link[^>]+rel="stylesheet"[^>]+href="(\./css/[^"]+\.css)"', index_html)
    duped_css = sorted(k for k, v in Counter(linked_css_list).items() if v > 1)
    if duped_css:
        raise AssertionError(f"Duplicate CSS links in web/index.html: {duped_css}")
    linked_css = set(linked_css_list)
    unlinked_css = css_files - linked_css
    if unlinked_css:
        raise AssertionError(f"CSS modules not linked in web/index.html: {sorted(unlinked_css)}")
    broken_css_links = linked_css - css_files
    if broken_css_links:
        raise AssertionError(f"Broken CSS links in web/index.html: {sorted(broken_css_links)}")

    missing_js = js_files - sw_paths
    if missing_js:
        raise AssertionError(f"Unlisted JS modules in web/sw.js: {sorted(missing_js)}")
    missing_vendor = vendor_files - sw_paths
    if missing_vendor:
        raise AssertionError(f"Unlisted vendor files in web/sw.js: {sorted(missing_vendor)}")
    missing_opt_vendor = opt_vendor_files - sw_paths
    if missing_opt_vendor:
        raise AssertionError(f"Unlisted optional vendor files in web/sw.js: {sorted(missing_opt_vendor)}")

    # Ensure optional vendor assets are NOT placed in VENDOR_ASSETS (must be lazy-cached).
    vendor_block = re.search(r"VENDOR_ASSETS\s*=\s*\[([^\]]*)\]", sw_text, re.S)
    if vendor_block and opt_vendor_files:
        eager_paths = set(re.findall(r'"(\./[^"]+)"', vendor_block.group(1)))
        leaked = opt_vendor_files & eager_paths
        if leaked:
            raise AssertionError(f"Optional vendor assets must not be in VENDOR_ASSETS: {sorted(leaked)}")

    missing_disk = []
    for rel in sorted(sw_paths):
        target = WEB / ("index.html" if rel == "./" else rel[2:])
        if not target.is_file():
            missing_disk.append(rel)
    if missing_disk:
        raise AssertionError(f"web/sw.js lists missing files: {missing_disk}")

    return cache_name, sw_paths, js_files, vendor_files


def check_es_modules() -> tuple[list[pathlib.Path], int]:
    """Verify all relative ES module imports resolve and named exports exist."""
    all_mods = [WEB / "app.js"] + sorted((WEB / "js").rglob("*.js"))
    exports_by_file: dict[pathlib.Path, set[str]] = {}

    for path in all_mods:
        txt = path.read_text(encoding="utf-8")
        exported = set(
            re.findall(
                r"export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)",
                txt,
            )
        )
        for group in re.findall(r"export\s*\{([^}]+)\}", txt):
            for item in group.split(","):
                part = item.strip()
                if part:
                    exported.add(part.split(" as ")[-1].strip())
        exports_by_file[path.resolve()] = exported

    import_pattern = re.compile(
        r'import\s+(?:(\*\s+as\s+[A-Za-z_$][\w$]*|\{([^}]+)\}|[A-Za-z_$][\w$]*)\s+from\s+)?["\'](\.[^"\']+)["\']'
    )
    import_count = 0
    for path in all_mods:
        txt = path.read_text(encoding="utf-8")
        for match in import_pattern.finditer(txt):
            spec = match.group(3)
            target = (path.parent / spec).resolve()
            if not target.is_file():
                raise AssertionError(f"Broken import '{spec}' in {path.relative_to(ROOT)}")
            import_count += 1
            named = match.group(2)
            if named and target in exports_by_file:
                for item in named.split(","):
                    name = item.strip().split(" as ")[0].strip()
                    if name and name not in exports_by_file[target]:
                        raise AssertionError(
                            f"Missing export '{name}' in {target.relative_to(ROOT)} imported by {path.relative_to(ROOT)}"
                        )
    return all_mods, import_count


def check_dom_ids(all_mods: list[pathlib.Path]) -> tuple[int, int]:
    """Verify unique HTML IDs and resolve static JS ID lookups."""
    html_text = (WEB / "index.html").read_text(encoding="utf-8")
    raw_ids = re.findall(r'\bid="([^"]+)"', html_text)
    dupes = sorted(k for k, v in Counter(raw_ids).items() if v > 1)
    if dupes:
        raise AssertionError(f"Duplicate HTML IDs in web/index.html: {dupes}")

    html_ids = set(raw_ids)
    js_refs: set[str] = set()
    for path in all_mods:
        txt = path.read_text(encoding="utf-8")
        for match in re.finditer(r'(?:\$\(|getElementById\()"([A-Za-z0-9_-]+)"\)', txt):
            js_refs.add(match.group(1))

    missing = js_refs - html_ids
    if missing:
        raise AssertionError(f"JS references missing HTML IDs: {sorted(missing)}")
    return len(html_ids), len(js_refs)


def check_css_and_manifest() -> tuple[int, int]:
    """Verify balanced CSS braces across web/css/ and valid manifest icon paths."""
    css_files = sorted((WEB / "css").rglob("*.css"))
    if not css_files:
        raise AssertionError("No CSS modules found in web/css/")
    total_opens = 0
    for css_path in css_files:
        css_text = css_path.read_text(encoding="utf-8")
        opens = css_text.count("{")
        closes = css_text.count("}")
        if opens != closes:
            raise AssertionError(
                f"Unbalanced CSS braces in {css_path.relative_to(ROOT)}: {opens} '{{' vs {closes} '}}'"
            )
        total_opens += opens

    manifest_path = WEB / "manifest.webmanifest"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    for icon in manifest.get("icons", []):
        src = (icon.get("src") or "").lstrip("./")
        if src and not (WEB / src).is_file():
            raise AssertionError(f"Missing manifest icon file: web/{src}")
    for handler in manifest.get("file_handlers", []):
        for icon in handler.get("icons", []):
            src = (icon.get("src") or "").lstrip("./")
            if src and not (WEB / src).is_file():
                raise AssertionError(f"Missing file_handler icon file: web/{src}")
    return len(css_files), total_opens


def check_forbidden(all_mods: list[pathlib.Path], symbols: list[str]) -> None:
    """Ensure deprecated symbols do not remain in HTML, CSS, or JS."""
    if not symbols:
        return
    files = [WEB / "index.html"] + sorted((WEB / "css").rglob("*.css")) + all_mods
    for path in files:
        txt = path.read_text(encoding="utf-8")
        for sym in symbols:
            if sym in txt:
                raise AssertionError(f"Found forbidden symbol '{sym}' in {path.relative_to(ROOT)}")


def check_http_assets(sw_paths: set[str]) -> int:
    """Serve web/ over loopback HTTP and verify 200 OK for every cached asset."""

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(WEB), **kwargs)

        def log_message(self, *args):
            pass

    checked = 0
    with socketserver.TCPServer(("127.0.0.1", 0), QuietHandler) as httpd:
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            for rel in sorted(sw_paths):
                url_path = "" if rel == "./" else rel[2:]
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/{url_path}", timeout=5) as resp:
                    body = resp.read()
                    if resp.status != 200 or not body:
                        raise AssertionError(f"HTTP check failed for {rel}: status={resp.status}")
                    checked += 1
        finally:
            httpd.shutdown()
    return checked


def check_js_unit_tests(skip: bool = False, require: bool = False) -> str:
    """Run zero-dependency Node ES module unit tests in scripts/tests/ when available."""
    if skip:
        return "skipped (--no-js-tests)"
    test_files = sorted(TESTS_DIR.glob("*.test.mjs")) if TESTS_DIR.is_dir() else []
    if not test_files:
        return "none"
    node_bin = shutil.which("node")
    if not node_bin:
        if require:
            raise AssertionError("Node.js not found on PATH (--require-js-tests)")
        return "skipped (no node)"

    for test_file in test_files:
        proc = subprocess.run(
            [node_bin, str(test_file)],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            timeout=30,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout or "").strip()
            raise AssertionError(f"JS unit test failed ({test_file.relative_to(ROOT)}):\n{detail}")
    return f"{len(test_files)} passed"


def main() -> int:
    parser = argparse.ArgumentParser(description="Verify Releaf Reader modules, DOM IDs, CSS, manifest, and PWA cache.")
    parser.add_argument("--no-http", action="store_true", help="Skip loopback HTTP smoke test.")
    parser.add_argument("--no-js-tests", action="store_true", help="Skip Node JS unit tests in scripts/tests/.")
    parser.add_argument("--require-js-tests", action="store_true", help="Fail if Node.js is unavailable for JS unit tests.")
    parser.add_argument("--forbid", nargs="*", default=[], help="Fail if any given symbol still appears in web/.")
    args = parser.parse_args()

    try:
        cache_name, sw_paths, js_files, vendor_files = check_service_worker()
        all_mods, import_count = check_es_modules()
        html_count, js_id_count = check_dom_ids(all_mods)
        css_count, css_braces = check_css_and_manifest()
        check_forbidden(all_mods, args.forbid)
        http_count = 0 if args.no_http else check_http_assets(sw_paths)
        js_test_status = check_js_unit_tests(skip=args.no_js_tests, require=args.require_js_tests)
    except AssertionError as err:
        print(f"FAIL | {err}", file=sys.stderr)
        return 1

    print(
        f"OK | SW={cache_name} | CSS={css_count} | JS={len(js_files)} | Vendor={len(vendor_files)} "
        f"| Imports={import_count} | HTML_IDs={html_count} | JS_IDs={js_id_count} "
        f"| CSS_braces={css_braces} | HTTP_200={http_count} | JS_tests={js_test_status}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
