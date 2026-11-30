"""Gera o app de desktop do sistema atual (Windows .exe, Mac .app, Linux binário).

Uso (na raiz do projeto, com Python 3.10+ e Node 18+):
    python tools/build_app.py
Requer: pip install pywebview pyinstaller   (no Linux, também PyGObject ou PyQt6)
"""
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web"
SEP = ";" if platform.system() == "Windows" else ":"


def run(cmd, cwd=ROOT):
    print("$", " ".join(map(str, cmd)))
    subprocess.run(cmd, cwd=cwd, check=True, shell=platform.system() == "Windows" and cmd[0] in ("npm", "npx", "node"))


def main():
    if not (WEB / "node_modules").exists():
        run(["npm", "ci"], cwd=WEB)
    run(["node", "build.mjs"], cwd=WEB)
    system = platform.system()
    args = [sys.executable, "-m", "PyInstaller", "--noconfirm", "--windowed", "--name", "Rodizio",
            "--add-data", f"{WEB / 'public'}{SEP}web", "--distpath", str(ROOT / "dist"),
            "--workpath", str(ROOT / "build"), "--specpath", str(ROOT / "build")]
    if system == "Windows":
        args += ["--onefile", "--icon", str(ROOT / "desktop" / "icon.ico")]
    elif system == "Darwin":
        args += ["--osx-bundle-identifier", "app.rodizio.desktop"]
        icns = ROOT / "desktop" / "icon.icns"
        if icns.exists():
            args += ["--icon", str(icns)]
    else:
        args += ["--onefile"]
    run(args + [str(ROOT / "desktop" / "launcher.py")])
    out = ROOT / "dist"
    if system == "Darwin":
        shutil.make_archive(str(out / "Rodizio-mac"), "zip", out, "Rodizio.app")
    print("Pronto:", sorted(p.name for p in out.iterdir()))


if __name__ == "__main__":
    main()
