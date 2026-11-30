"""Rodízio — app de desktop (Windows, Mac, Linux).

Serve o app web embutido num endereço local fixo e abre numa janela própria.
Se faltar o componente de janela do sistema, pergunta antes de instalar; se não
for possível, abre o mesmo app no navegador padrão.
"""
import http.server
import json
import mimetypes
import os
import platform
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

APP = "Rodízio"
PORTS = [47831, 47832, 47833]  # porta fixa = os dados (IndexedDB) continuam os mesmos a cada abertura
BASE = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent)) / ("web" if hasattr(sys, "_MEIPASS") else "web/public")
DATA = Path(os.environ.get("APPDATA") or Path.home() / ".local" / "share") / "Rodizio"
if platform.system() == "Darwin":
    DATA = Path.home() / "Library" / "Application Support" / "Rodizio"
DATA.mkdir(parents=True, exist_ok=True)
WEBVIEW2_URL = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"  # instalador oficial da Microsoft

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")


# ---------------------------------------------------------------- diálogos nativos
def ask(title, msg):
    system = platform.system()
    if system == "Windows":
        import ctypes
        return ctypes.windll.user32.MessageBoxW(0, msg, title, 0x04 | 0x20 | 0x40000) == 6  # Sim/Não
    if system == "Darwin":
        r = subprocess.run(["osascript", "-e", f'display dialog {json.dumps(msg)} with title {json.dumps(title)} buttons {{"Não", "Sim"}} default button "Sim"'], capture_output=True, text=True)
        return "Sim" in r.stdout
    for cmd in (["zenity", "--question", f"--title={title}", f"--text={msg}"], ["kdialog", "--title", title, "--yesno", msg]):
        try:
            return subprocess.run(cmd).returncode == 0
        except FileNotFoundError:
            continue
    print(f"{title}: {msg} [s/N] ", end="", flush=True)
    try:
        return input().strip().lower().startswith("s")
    except EOFError:
        return False


def info(title, msg):
    system = platform.system()
    if system == "Windows":
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, msg, title, 0x40 | 0x40000)
    elif system == "Darwin":
        subprocess.run(["osascript", "-e", f'display dialog {json.dumps(msg)} with title {json.dumps(title)} buttons {{"OK"}}'])
    else:
        for cmd in (["zenity", "--info", f"--title={title}", f"--text={msg}"], ["kdialog", "--title", title, "--msgbox", msg]):
            try:
                subprocess.run(cmd); return
            except FileNotFoundError:
                continue
        print(msg)


# ---------------------------------------------------------------- servidor local
class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(BASE), **kw)

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()


def port_in_use_by_us(port):
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/manifest.webmanifest", timeout=1) as r:
            return b"Rod" in r.read()
    except Exception:
        return False


def start_server():
    for port in PORTS:
        if port_in_use_by_us(port):
            return port, None  # outra janela do Rodízio já está servindo
        try:
            srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
        except OSError:
            continue
        srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        return port, srv
    raise RuntimeError("Nenhuma porta local livre para abrir o Rodízio.")


# ---------------------------------------------------------------- dependências
def webview2_installed():
    import winreg
    key = r"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
    for hive, k in ((winreg.HKEY_LOCAL_MACHINE, key), (winreg.HKEY_CURRENT_USER, key.replace("WOW6432Node\\", ""))):
        try:
            with winreg.OpenKey(hive, k) as h:
                v, _ = winreg.QueryValueEx(h, "pv")
                if v and v != "0.0.0.0":
                    return True
        except OSError:
            pass
    return False


def ensure_windows_runtime():
    if webview2_installed():
        return True
    if not ask(APP, "Para abrir numa janela própria, o Rodízio precisa do Microsoft Edge WebView2 Runtime (gratuito, da Microsoft, cerca de 2 MB para baixar).\n\nPosso baixar e instalar agora?\n\nSe você escolher Não, o Rodízio abre no seu navegador."):
        return False
    try:
        dest = Path(tempfile.gettempdir()) / "MicrosoftEdgeWebview2Setup.exe"
        urllib.request.urlretrieve(WEBVIEW2_URL, dest)
        subprocess.run([str(dest), "/silent", "/install"], check=False)
        return webview2_installed()
    except Exception as e:
        info(APP, f"Não consegui instalar o WebView2 ({e}). O Rodízio vai abrir no navegador.")
        return False


def linux_hint():
    pm = next((p for p in ("apt-get", "dnf", "pacman", "zypper") if any((Path(d) / p).exists() for d in os.environ.get("PATH", "").split(":"))), None)
    pkgs = {"apt-get": "gir1.2-webkit2-4.1 libwebkit2gtk-4.1-0", "dnf": "webkit2gtk4.1", "pacman": "webkit2gtk-4.1", "zypper": "webkit2gtk3"}.get(pm)
    if not pm or not pkgs:
        return False
    if ask(APP, f"Para abrir numa janela própria, o Rodízio precisa do componente WebKitGTK do sistema.\n\nPosso instalar agora com o gerenciador de pacotes ({pm} install {pkgs})? Será pedida a sua senha de administrador.\n\nSe escolher Não, o Rodízio abre no navegador."):
        cmd = ["pkexec", pm] + (["-S", "--noconfirm"] if pm == "pacman" else ["install", "-y"]) + pkgs.split()
        return subprocess.run(cmd).returncode == 0
    return False


# ---------------------------------------------------------------- janela
class Api:
    """Funções que o app web chama via window.pywebview.api (só existem no desktop)."""

    def __init__(self):
        self._main = None
        self._helper = None

    def open_api_helper(self):
        import webview
        if self._helper:
            return True
        self._helper = webview.create_window("Criar chave da API — my.telegram.org", "https://my.telegram.org/apps", width=900, height=760)
        closed = threading.Event()
        self._helper.events.closed += lambda: closed.set()
        js = """(() => { const o = {}; document.querySelectorAll('label').forEach(l => { const t = (l.textContent || '').toLowerCase();
            const v = l.parentElement && l.parentElement.querySelector('.uneditable-input'); if (!v) return;
            if (t.includes('api_id')) o.id = v.textContent.trim(); if (t.includes('api_hash')) o.hash = v.textContent.trim(); });
            return JSON.stringify(o); })()"""

        def watch():
            time.sleep(3)
            while not closed.is_set():
                try:
                    found = json.loads(self._helper.evaluate_js(js) or "{}")
                    if found.get("id", "").isdigit() and len(found.get("hash", "")) == 32:
                        self._main.evaluate_js(f"window.onBackend && window.onBackend('api_found', {json.dumps(found)})")
                        self._helper.destroy()
                        break
                except Exception:
                    pass
                time.sleep(2)
            self._helper = None
        threading.Thread(target=watch, daemon=True).start()
        return True


def open_window(url):
    import webview
    api = Api()
    api._main = webview.create_window(APP, url, js_api=api, width=1360, height=880, min_size=(900, 620), background_color="#0D1115")
    webview.start(private_mode=False, storage_path=str(DATA / "webview"), debug=bool(os.environ.get("RODIZIO_DEBUG")))


def browser_mode(url, srv):
    webbrowser.open(url)
    if srv is None:
        return
    info(APP, f"O Rodízio está aberto no seu navegador:\n{url}\n\nDica: no Chrome ou Edge, use “Instalar app” na barra de endereço para ter um ícone próprio.\n\nMantenha esta mensagem aberta enquanto estuda; ao clicar em OK, o Rodízio é encerrado.")


def main():
    port, srv = start_server()
    url = f"http://127.0.0.1:{port}/"
    if "--browser" in sys.argv:
        return browser_mode(url, srv)
    system = platform.system()
    if system == "Windows" and not ensure_windows_runtime():
        return browser_mode(url, srv)
    try:
        open_window(url)
    except Exception as e:
        if system == "Linux" and linux_hint():
            os.execv(sys.executable, [sys.executable] + sys.argv)
        info(APP, f"Não foi possível abrir a janela do app ({e}). O Rodízio vai abrir no navegador.")
        browser_mode(url, srv)


if __name__ == "__main__":
    main()
