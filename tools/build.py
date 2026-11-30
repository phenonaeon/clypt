"""Build a publishable copy of CLYPT: CSS inlined into the page, JS copied as modules.

Usage:  python tools/build.py OUT_DIR           (artifact: page body only, host adds the skeleton)
        python tools/build.py OUT_DIR --web     (standalone website: full HTML document, noindex)
"""
import time
import pathlib
import re
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def main(out: pathlib.Path, web: bool = False) -> None:
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    page = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "css" / "app.css").read_text(encoding="utf-8")
    page, n = re.subn(r'<link rel="stylesheet" href="css/app.css">', lambda _: f"<style>\n{css}\n</style>", page)
    if n != 1:
        raise SystemExit("index.html no longer links css/app.css as expected")
    if web:
        ver = time.strftime("%Y%m%d%H%M")
        page = page.replace('src="js/main.js"', f'src="js/main.js?v={ver}"')
        page = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
                '<meta name="robots" content="noindex, nofollow">\n'
                + page.replace('<div id="app"', '</head>\n<body>\n<div id="app"', 1)
                + '</body>\n</html>\n')
    (out / "index.html").write_text(page, encoding="utf-8")
    files = []
    ver = time.strftime("%Y%m%d%H%M")
    # web builds version every relative module specifier, so a redeploy never mixes old and new modules
    spec = re.compile(r"""((?:from\s+|import\s*\(\s*|new URL\(\s*)['"])(\.{1,2}/[^'"?]+\.js)(['"])""")
    listed = re.compile(r"""(['"])(\./builtin/[^'"?]+\.js)(['"])""")
    for f in sorted((ROOT / "js").rglob("*.js")):
        rel = f.relative_to(ROOT)
        dst = out / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        if web:
            src = f.read_text(encoding="utf-8")
            src = spec.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", src)
            src = listed.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", src)
            dst.write_text(src, encoding="utf-8")
        else:
            shutil.copy2(f, dst)
        files.append(rel.as_posix())
    print(f"built {out} ({len(files)} js files)")
    for f in files:
        print(f)


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]).resolve(), web="--web" in sys.argv[2:])
