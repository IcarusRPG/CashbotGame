"""Gera assets/ui/og-image.jpg (prévia do link no WhatsApp/redes) a partir de tools/og.html.

Usa o Playwright com o Edge do Windows, para a fonte Baloo 2 sair igual à do jogo.
    py tools/gerar_og.py
Rode depois do preparar_assets.py (ele também escreve um og-image provisório).
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

RAIZ = Path(__file__).resolve().parent.parent
HTML = RAIZ / "tools" / "og.html"
SAIDA = RAIZ / "assets" / "ui" / "og-image.jpg"


def main():
    with sync_playwright() as p:
        nav = p.chromium.launch(channel="msedge")
        pag = nav.new_page(viewport={"width": 1200, "height": 630})
        pag.goto(HTML.as_uri(), wait_until="networkidle")
        pag.evaluate("document.fonts.ready")
        pag.screenshot(path=str(SAIDA), type="jpeg", quality=88)
        nav.close()
    print(f"ok: {SAIDA} ({SAIDA.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
