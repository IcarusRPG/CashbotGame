# -*- coding: utf-8 -*-
"""Prepara os assets do "Cadê o CashBot?".

Lê as pastas de origem (img/ e music/, irmãs do projeto) SOMENTE PARA LEITURA
e escreve tudo em ache-o-cashbot/assets/ + assets/manifest.json.
Gera folhas de revisão (fundo magenta) em tools/revisao/.

Uso (na pasta ache-o-cashbot):
    py -m pip install -r tools\\requirements.txt
    py tools\\preparar_assets.py            # só reprocessa o que mudou
    py tools\\preparar_assets.py --tudo     # força reprocessar tudo
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
import time
import unicodedata
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage as ndi

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

# --------------------------------------------------------------------------
# Parâmetros (ajuste aqui)
# --------------------------------------------------------------------------
VERSAO = 5                      # mude para invalidar o cache inteiro (5 = Demo v2)

ALTURA_PERSONAGEM = 512         # Cashbot, iscas, pessoas (px)
# Altura relativa no jogo (a cena multiplica pela altura de um adulto calibrada no editor)
ALTURA_REL = {"adulto": 1.0, "crianca": 0.65, "cashbot": 0.75, "impostor": 0.75}
# Recortes de pessoas que são crianças (id do manifest). Marque olhando tools/revisao/.
CRIANCAS: set[str] = {"pessoa_cidade_b_06", "pessoa_cidade_c_01", "pessoa_praia_a_03",
                      "pessoa_praia_a_08", "pessoa_praia_b_06",
                      "pessoa_estadio_a_07", "pessoa_estadio_a_08", "pessoa_estadio_b_06",
                      "pessoa_estadio_b_08", "pessoa_estadio_c_07"}
# Busto = pessoa sem pés: altura < BUSTO_RAZAO × largura, ou base do alfa larga e reta.
BUSTO_RAZAO = 1.6
BUSTO_BASE_RETA = 0.50          # fração da base opaca que, sozinha, denuncia corte reto
BUSTO_BASE_LARGA = 0.25         # base mínima para a regra da proporção valer
BUSTO_VAO_PES = 0.03            # dois pés separados por um vão >= 3% da largura: corpo inteiro
# Alfa existente: zera o "brilho" fraco em volta dos recortes e come 1 px de franja
LIMIAR_ALFA = 24
EROSAO_FRANJA = 1
ESCALA_FRENTE = 2.0             # objetos de frente: mesma ampliação dos fundos (~941 -> 2048)
ALTURA_MAX_FRENTE = 900
ALTURA_FUNDO = 2048
LARGURA_MINI_FUNDO = 640        # miniatura para os cartões de fase
MAX_LADO_UI = 2048
TAMANHO_ICONE = 256
QUALIDADE_WEBP = 85
QUALIDADE_WEBP_FUNDO = 82

MIN_COMPONENTE_FOLHA = 0.02     # descarta pedaços < 2% do maior (confete, sombra solta)
MIN_COMPONENTE_AVULSO = 0.003   # em imagens de um personagem só (preserva o "zZ" etc.)
MIN_LASCA = 0.15                # célula dividida pela grade: descarta lascas < 15% do pedaço principal
# objetos de frente: une pedaços a até N px, por mapa (guarda-sol + cadeira na praia).
# 0 = só junta o que encosta (na cidade a árvore e o carrinho de pipoca quase se tocam).
JUNTAR_FRENTE_PX = {"praia": 3}

# "existente": usa o alfa que já vem na imagem; "minimo": min(alfa existente, máscara rembg)
MODO_ALFA_EXISTENTE = "existente"
MODELO_REMBG = "isnet-general-use"

JINGLE_INICIO = 0.0             # s: de onde o jingle começa na faixa original
JINGLE_DURACAO = 4.0            # s: quanto dura (as faixas originais têm ~160 s)
JINGLE_FADE = 0.4               # s
# Corte das músicas (s). 0 = inteira. A fase mais longa tem 120 s e o audio.js
# faz crossfade no loop, então 125 s basta. Cortar economiza peso (meta < 25 MB).
MUSICA_MAX_S = {"musica_menu": 0, "musica_tempo_acabando": 40}
MUSICA_MAX_PADRAO = 125
MUSICA_FADE = 2.0
LUFS_ALVO = -16
BITRATE = "128k"

# Ordem de leitura da folha icones.png (3x2)
MAPA_ICONES = ["icone_lupa", "icone_estrela", "icone_estrela_vazia",
               "icone_cadeado", "icone_cronometro", "icone_dica"]

# Poses principais (img/cashbot) -> uso
POSES = {
    "acenando": "jogo", "comemorando": "acerto", "costas_olhando": "jogo",
    "dormindo": "jogo", "espiando": "jogo", "lado": "jogo", "lupa": "jogo",
    "pipoca": "jogo", "sentado": "jogo",
}
# img/ref: final do nome -> (id, uso). None = não usar.
REF = {
    "11_24_08.png": ("cashbot_coracao", "jogo"),
    "11_29_37.png": ("cashbot_placa", "jogo"),
    "11_29_47.png": ("cashbot_foguete", "tela"),
    "11_34_27.png": None,
    "11_37_03.png": None,
    "11_42_22.png": None,
}
ARTE_RETRATO = "Arte_Camiseta_2_idnemf.png"

# Impostores, folhas 4x2: (pasta, arquivo) -> (prefixo do id, tipo de impostor).
# Se existir img/iscas/v2/ com o mesmo nome de arquivo, ela tem preferência.
IMPOSTORES = {
    ("iscas", "iscas_cinza.png"): ("isca_cinza", "concorrencia"),
    ("iscas", "iscas_cores_1.png"): ("isca_cores1", "colorido"),
    ("iscas", "iscas_cores_2.png"): ("isca_cores2", "colorido"),
    ("iscas", "iscas_quase.png"): ("isca_quase", "quase"),
    ("multidão", "fantasias_robo.png"): ("fantasia_robo", "fantasia"),
}

# Mapas jogáveis: id -> fundo, objetos de frente (sem extensão) e prefixo das folhas de pessoas.
# Os arquivos ficam na raiz de cada pasta de img/ (img/<pasta>/v2/ tem preferência se existir).
# Pessoas: <prefixo>_<letra>.png (a, b, c...): uma folha nova entra sozinha.
MAPAS = {
    "escritorio": {"fundo": "escritorio_fundo.png", "frente": "escritorio_frente", "pessoas": "pessoas_escritorio"},
    "cidade": {"fundo": "praca_fundo.png", "frente": "praca_frente", "pessoas": "pessoas_cidade"},
    "praia": {"fundo": "praia_fundo.png", "frente": "praia_frente", "pessoas": "pessoas_praia"},
    "estadio": {"fundo": "estadio_fundo.png", "frente": "estadio_frente", "pessoas": "pessoas_estadio"},
}
# Altura relativa de cada objeto de frente (× altura de um adulto), na ordem da folha.
# Estádio: bandeirão, faixa de torcida, câmera de TV, caixa de som, caixas térmicas, guarda-corpo.
ALTURA_REL_FRENTE = {"estadio": [1.1, 0.55, 0.9, 0.5, 0.5, 0.5]}
# Mapas bloqueados: só a miniatura do cartão (cinza e desfocada).
# (O estádio continua aqui até o cartão dele ser liberado; a miniatura vem do fundo novo.)
BLOQUEADOS = {"junina": "junina_fundo.png", "rodoviaria": "rodoviaria_fundo.png"}

# Cor dominante dos sprites (manifest: corDominante, matiz, fracaoAzul).
# Ignora pele (matiz 5–45° pouco saturado), cinza (saturação baixa) e escuro.
COR_SAT_MIN = 0.28
COR_VAL_MIN = 0.22
PELE_MATIZ = (5, 45)
PELE_SAT_MAX = 0.62
AZUL_MATIZ = (185, 250)          # inclui o azul-claro/ciano (~190°), parecido com as cadeiras claras
OBJETOS_FRENTE_ESPERADOS = 6
DESFOQUE_BLOQUEADO = 6          # px, na miniatura de 640 px

# Só faixas instrumentais. Junina e rodoviária ficam fora;
# nenhuma música com letra (tema_faz_um_cashcash etc.) entra no build.
MUSICAS = ["musica_menu", "musica_escritorio", "musica_cidade_praia", "musica_estadio", "musica_tempo_acabando"]
JINGLES = ["jingle_vitoria", "jingle_derrota"]

VERDE_MARCA = (30, 158, 58)
VERDE_ESCURO = (16, 104, 40)
AMARELO_MARCA = (255, 210, 31)

# --------------------------------------------------------------------------
# Caminhos
# --------------------------------------------------------------------------
TOOLS = Path(__file__).resolve().parent
PROJ = TOOLS.parent
RAIZ = PROJ.parent
IMG = RAIZ / "img"
MUSIC = RAIZ / "music"
ASSETS = PROJ / "assets"
REVISAO = TOOLS / "revisao"
CACHE_ARQ = TOOLS / ".cache_assets.json"


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def pasta_img(nome: str) -> Path:
    """Acha a subpasta de img/ tolerando diferença de normalização Unicode (acentos)."""
    alvo = nfc(nome).lower()
    if IMG.exists():
        for d in IMG.iterdir():
            if d.is_dir() and nfc(d.name).lower() == alvo:
                return d
    return IMG / nome


def rel(p: Path) -> str:
    return p.relative_to(PROJ).as_posix()


# --------------------------------------------------------------------------
# Máscaras / recorte
# --------------------------------------------------------------------------
_sessao_rembg = None


def mascara_rembg(rgb: np.ndarray) -> np.ndarray | None:
    global _sessao_rembg
    try:
        from rembg import new_session, remove
        if _sessao_rembg is None:
            print(f"  carregando modelo rembg '{MODELO_REMBG}' (1ª vez baixa ~170 MB)...")
            _sessao_rembg = new_session(MODELO_REMBG)
        m = remove(Image.fromarray(rgb, "RGB"), session=_sessao_rembg, only_mask=True)
        return np.array(m.convert("L"))
    except Exception as e:  # noqa: BLE001
        print(f"  ! rembg falhou: {e}")
        return None


def preencher_buracos(b: np.ndarray, rgb: np.ndarray) -> np.ndarray:
    """Preenche buracos da máscara, exceto os que parecem fundo branco liso
    (ex.: miolo do cadeado, vão entre braços e placa)."""
    cheio = ndi.binary_fill_holes(b)
    buracos = cheio & ~b
    lab, n = ndi.label(buracos)
    if n == 0:
        return b
    cinza = rgb.astype(np.float32).mean(axis=2)
    sat = rgb.max(axis=2).astype(np.float32) - rgb.min(axis=2)
    idx = np.arange(1, n + 1)
    medias = ndi.mean(cinza, lab, idx)
    desvios = ndi.standard_deviation(cinza, lab, idx)
    sats = ndi.mean(sat, lab, idx)
    tamanhos = ndi.sum(np.ones_like(cinza), lab, idx)
    preencher = np.zeros(n + 1, bool)
    for i, (m, d, s, t) in enumerate(zip(medias, desvios, sats, tamanhos), start=1):
        parece_fundo = m > 242 and d < 8 and s < 12
        preencher[i] = (t < 40) or not parece_fundo
    return b | preencher[lab]


def limpar_mascara(m: np.ndarray, rgb: np.ndarray) -> np.ndarray:
    b = m > 127
    b = preencher_buracos(b, rgb)
    nucleo = ndi.binary_erosion(b, iterations=3)
    suave = ndi.gaussian_filter(b.astype(np.float32), 1.0) * 255
    alfa = np.clip(suave, 0, 255)
    alfa[nucleo] = 255
    alfa[~ndi.binary_dilation(b, iterations=2)] = 0
    return alfa.astype(np.uint8)


def mascara_fallback(rgb: np.ndarray) -> np.ndarray:
    """Flood-fill a partir das bordas sobre pixels claros e pouco saturados."""
    mx = rgb.max(axis=2).astype(int)
    mn = rgb.min(axis=2).astype(int)
    claro = (mn > 225) & (mx - mn < 20)
    lab, _ = ndi.label(claro)
    borda = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    fundo = np.isin(lab, borda[borda > 0])
    return np.where(fundo, 0, 255).astype(np.uint8)


def tem_alfa_real(arr: np.ndarray) -> bool:
    """PNG com alfa de verdade: a borda da imagem é transparente.
    Borda opaca (fundo branco ou xadrez desenhado) cai no rembg."""
    if arr.shape[2] != 4:
        return False
    a = arr[..., 3]
    borda = np.concatenate([a[0], a[-1], a[:, 0], a[:, -1]])
    return (borda < 10).mean() > 0.6


def calcular_alfa(arr: np.ndarray) -> tuple[np.ndarray, str]:
    """Devolve (alfa, método). arr é RGBA uint8."""
    rgb = np.ascontiguousarray(arr[..., :3])
    if tem_alfa_real(arr):
        a = arr[..., 3].copy()
        a[a >= 250] = 255
        a[a < LIMIAR_ALFA] = 0
        if EROSAO_FRANJA:
            a[~ndi.binary_erosion(a > 0, iterations=EROSAO_FRANJA)] = 0
        if MODO_ALFA_EXISTENTE == "minimo":
            m = mascara_rembg(rgb)
            if m is not None:
                a = np.minimum(a, limpar_mascara(m, rgb))
                return a, "alfa+rembg"
        return a, "alfa"
    m = mascara_rembg(rgb)
    if m is not None:
        return limpar_mascara(m, rgb), "rembg"
    return limpar_mascara(mascara_fallback(rgb), rgb), "fallback-REVISAR"


def componentes(alfa: np.ndarray, juntar_px: int = 0):
    """Rotula componentes (alfa>128). juntar_px>0 une pedaços próximos."""
    b = alfa > 128
    base = ndi.binary_dilation(b, iterations=juntar_px) if juntar_px else b
    lab, n = ndi.label(base)
    lab = np.where(b, lab, 0)
    tamanhos = ndi.sum(b, lab, np.arange(1, n + 1)) if n else np.array([])
    return lab, n, tamanhos


def filtrar_pequenos(alfa: np.ndarray, min_frac: float, juntar_px: int = 0) -> np.ndarray:
    """Zera componentes pequenos e a penumbra que não encosta em nada mantido."""
    lab, n, tam = componentes(alfa, juntar_px)
    if n == 0:
        return alfa
    manter = np.zeros(n + 1, bool)
    manter[1:] = tam >= min_frac * tam.max()
    zona = ndi.binary_dilation(manter[lab], iterations=6)
    return np.where(zona, alfa, 0).astype(np.uint8)


def redimensionar(im: Image.Image, w: int, h: int) -> Image.Image:
    if im.mode == "RGBA":
        return im.convert("RGBa").resize((w, h), Image.LANCZOS).convert("RGBA")
    return im.resize((w, h), Image.LANCZOS)


def salvar_webp(im: Image.Image, destino: Path, q: int = QUALIDADE_WEBP):
    destino.parent.mkdir(parents=True, exist_ok=True)
    im.save(destino, "WEBP", quality=q, method=6)


def finalizar_sprite(rgba: np.ndarray, destino: Path, *, altura=None, escala=None,
                     altura_max=None) -> dict:
    """Corta pela bbox do alfa, registra o ponto do pé, redimensiona e salva."""
    a = rgba[..., 3]
    ys, xs = np.where(a > 8)
    if len(ys) == 0:
        raise ValueError("sprite vazio")
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    rgba = rgba[y0:y1, x0:x1]
    a = rgba[..., 3]
    h, w = a.shape
    linhas = np.where((a > 128).any(axis=1))[0]
    fundo = int(linhas.max()) if len(linhas) else h - 1
    faixa = a[max(0, fundo - max(2, int(h * 0.03))):fundo + 1] > 128
    xs_pe = np.where(faixa.any(axis=0))[0]
    pe_x = float((xs_pe.min() + xs_pe.max()) / 2) if len(xs_pe) else w / 2

    if altura:
        s = altura / h
    elif escala:
        s = min(escala, (altura_max or 1e9) / h)
    elif altura_max:
        s = min(1.0, altura_max / h)
    else:
        s = 1.0
    nw, nh = max(1, round(w * s)), max(1, round(h * s))
    im = Image.fromarray(rgba, "RGBA")
    if (nw, nh) != (w, h):
        im = redimensionar(im, nw, nh)
    salvar_webp(im, destino)
    info = {"largura": nw, "altura": nh,
            "pe": [round(pe_x * s), min(nh, round((fundo + 1) * s))]}
    # Sprite que termina num corte reto (busto, sem pernas): a cena precisa
    # escondê-lo atrás de algo ou usá-lo menor.
    if (a[fundo] > 128).mean() > 0.3:
        info["cortadoEmbaixo"] = True
    return info


def pes_separados(linha: np.ndarray, w: int) -> bool:
    minimo = max(2, round(w * BUSTO_VAO_PES))
    trechos, ini, fim_ant = [], None, None
    for x, v in enumerate(linha):
        if v and ini is None:
            ini = x
        if not v and ini is not None:
            trechos.append((ini, x))
            ini = None
    if ini is not None:
        trechos.append((ini, len(linha)))
    trechos = [t for t in trechos if t[1] - t[0] >= minimo]
    return any(b[0] - a[1] >= minimo for a, b in zip(trechos, trechos[1:]))


def eh_busto(rgba: np.ndarray) -> str | None:
    """Pessoa sem pés: devolve o motivo, ou None se for corpo inteiro."""
    a = rgba[..., 3] > 128
    ys, xs = np.where(a)
    if len(ys) == 0:
        return "vazio"
    h, w = ys.max() - ys.min() + 1, xs.max() - xs.min() + 1
    # largura opaca das 3 últimas linhas (pés = pedaços estreitos; busto = corte largo)
    linha = a[max(ys.min(), ys.max() - 2):ys.max() + 1, xs.min():xs.max() + 1].any(axis=0)
    base = linha.mean()
    # Dois pés separados embaixo = corpo inteiro (o busto termina num corte só).
    # Conta trechos opacos de pelo menos 3% da largura separados por vão de pelo menos 3%.
    if pes_separados(linha, w):
        return None
    if base > BUSTO_BASE_RETA:
        return f"base reta ({base:.0%} da largura opaca embaixo)"
    # Proporção sozinha dá falso positivo (cadeira de rodas, casal, cachorro, correndo):
    # só conta quando a base também é larga.
    if h < BUSTO_RAZAO * w and base > BUSTO_BASE_LARGA:
        return f"altura {h} < {BUSTO_RAZAO} × largura {w} e base larga ({base:.0%})"
    return None


def aviso_metodo(nome: str, metodo: str) -> list[str]:
    if metodo == "rembg":
        return [f"{nome}: borda opaca, transparência feita pelo rembg (conferir na revisão)"]
    if "REVISAR" in metodo:
        return [f"{nome}: máscara por fallback, revisar"]
    return []


def fatiar(arr: np.ndarray, alfa: np.ndarray, grade: tuple[int, int] | None, juntar_px: int = 0):
    """Separa a folha em sprites. Devolve (lista de RGBA, avisos).
    grade=(colunas, linhas): agrupa componentes por célula; se dois personagens
    vierem colados, corta pela grade. grade=None: componentes livres em 2 faixas."""
    H, W = alfa.shape
    avisos = []
    rgba = arr.copy()
    rgba[..., 3] = alfa

    if grade is None:
        alfa_f = filtrar_pequenos(alfa, MIN_COMPONENTE_FOLHA, juntar_px=juntar_px)
        lab, n, tam = componentes(alfa_f, juntar_px=juntar_px)
        objs = []
        for i, sl in enumerate(ndi.find_objects(lab), start=1):
            if sl is None or tam[i - 1] < MIN_COMPONENTE_FOLHA * tam.max():
                continue
            cy = (sl[0].start + sl[0].stop) / 2
            cx = (sl[1].start + sl[1].stop) / 2
            objs.append((0 if cy < H / 2 else 1, cx, i, sl))
        objs.sort()
        saida = []
        for _, _, i, sl in objs:
            zona = ndi.binary_dilation(lab == i, iterations=3)
            pedaco = rgba.copy()
            pedaco[..., 3] = np.where(zona, alfa_f, 0)
            saida.append(pedaco[sl[0].start:sl[0].stop, sl[1].start:sl[1].stop])
        return saida, avisos

    cols, lins = grade
    cw, ch = W / cols, H / lins
    alfa_f = filtrar_pequenos(alfa, MIN_COMPONENTE_FOLHA)
    lab, n, tam = componentes(alfa_f)
    if n == 0:
        return [], ["folha vazia"]
    ids = [i for i in range(1, n + 1) if tam[i - 1] >= MIN_COMPONENTE_FOLHA * tam.max()]
    centros = ndi.center_of_mass(alfa_f > 128, lab, ids)
    # Cada componente inteiro vai para a célula do seu centro de massa
    # (casal dançando ou pessoa com cachorro continuam inteiros).
    dono = np.zeros(n + 1, int) - 1
    for i, (cy, cx) in zip(ids, centros):
        dono[i] = min(lins - 1, int(cy // ch)) * cols + min(cols - 1, int(cx // cw))
    mapa = np.where(lab > 0, dono[lab], -1)          # célula dona de cada pixel
    ocupadas = set(dono[ids].tolist())
    divididas: set[int] = set()
    # Só se sobrar célula vazia é que dois personagens vieram colados:
    # aí o componente que mais invade a célula vazia é dividido na linha da grade.
    for cel in range(cols * lins):
        if cel in ocupadas:
            continue
        r, c = divmod(cel, cols)
        ys = slice(int(r * ch), int((r + 1) * ch))
        xs = slice(int(c * cw), int((c + 1) * cw))
        bloco = lab[ys, xs]
        if not (bloco > 0).any():
            continue
        cont = np.bincount(bloco[bloco > 0])
        i = int(cont.argmax())
        if cont[i] < 2000:
            continue
        sub = mapa[ys, xs]
        sub[bloco == i] = cel
        ocupadas.add(cel)
        divididas.update({cel, int(dono[i])})
        avisos.append(f"célula {cel + 1} colada no vizinho: dividida pela grade")

    saida = []
    for cel in range(cols * lins):
        m = mapa == cel
        if cel in divididas:
            # a divisão deixa lascas soltas (ponta de cachecol etc.): fica só o principal
            lb, nb = ndi.label(m)
            if nb > 1:
                tb = ndi.sum(m, lb, np.arange(1, nb + 1))
                m = np.isin(lb, 1 + np.flatnonzero(tb >= MIN_LASCA * tb.max()))
        if m.sum() < 200:
            continue
        ys, xs = np.where(m)
        y0, y1 = max(0, ys.min() - 8), min(H, ys.max() + 9)
        x0, x1 = max(0, xs.min() - 8), min(W, xs.max() + 9)
        mloc = m[y0:y1, x0:x1]
        outros = (mapa[y0:y1, x0:x1] >= 0) & ~mloc
        zona = ndi.binary_dilation(mloc, iterations=6) & ~outros
        pedaco = rgba[y0:y1, x0:x1].copy()
        pedaco[..., 3] = np.where(zona, alfa_f[y0:y1, x0:x1], 0)
        saida.append(pedaco)
    return saida, avisos


def abrir_rgba(p: Path) -> np.ndarray:
    return np.array(Image.open(p).convert("RGBA"))


def placeholder(destino: Path, texto: str, w: int, h: int, cor=(200, 60, 60)) -> dict:
    im = Image.new("RGBA", (w, h), cor + (255,))
    d = ImageDraw.Draw(im)
    d.rectangle([4, 4, w - 5, h - 5], outline=(255, 255, 255, 255), width=6)
    d.text((16, h // 2), texto, fill=(255, 255, 255, 255), font=fonte(max(14, w // 20)))
    salvar_webp(im, destino)
    return {"largura": w, "altura": h, "pe": [w // 2, h], "placeholder": True}


_fontes: dict[int, ImageFont.ImageFont] = {}


def fonte(tam: int):
    if tam not in _fontes:
        for nome in ("arialbd.ttf", "arial.ttf", "DejaVuSans.ttf"):
            try:
                _fontes[tam] = ImageFont.truetype(nome, tam)
                break
            except OSError:
                continue
        else:
            _fontes[tam] = ImageFont.load_default()
    return _fontes[tam]


# --------------------------------------------------------------------------
# Jobs
# --------------------------------------------------------------------------
class Contexto:
    def __init__(self, forcar: bool):
        self.forcar = forcar
        self.cache_antigo = json.loads(CACHE_ARQ.read_text("utf-8")) if CACHE_ARQ.exists() else {}
        self.cache = {}
        self.assets: dict[str, dict] = {}
        self.avisos: list[str] = []
        self.faltando: list[str] = []
        self.folhas_incompletas: list[str] = []
        self.rejeitados: list[dict] = []
        self.reprocessados = 0
        self.reaproveitados = 0

    def executar(self, nome: str, fontes: list[Path], params: dict, fn):
        h = hashlib.sha1(json.dumps([VERSAO, params], sort_keys=True, default=str).encode())
        faltam = [f for f in fontes if not f.exists()]
        for f in fontes:
            if f.exists():
                h.update(f.read_bytes())
            else:
                h.update(b"FALTANDO:" + f.name.encode())
        chave = h.hexdigest()
        antigo = self.cache_antigo.get(nome)
        if (not self.forcar and antigo and antigo["hash"] == chave
                and all((PROJ / s).exists() for s in antigo["saidas"])):
            res = antigo
            self.reaproveitados += 1
        else:
            print(f"- {nome}")
            for f in faltam:
                self.faltando.append(str(f.relative_to(RAIZ)))
            t = time.time()
            r = fn(faltam)
            res = {"hash": chave, "assets": r.get("assets", {}),
                   "saidas": sorted({a["caminho"] for a in r.get("assets", {}).values()} | set(r.get("extras", []))),
                   "avisos": r.get("avisos", []), "incompleta": r.get("incompleta"),
                   "rejeitados": r.get("rejeitados", []),
                   "faltando": [str(f.relative_to(RAIZ)) for f in faltam]}
            print(f"  ok ({time.time() - t:.1f}s, {len(res['assets'])} assets)")
            self.reprocessados += 1
        if res is antigo:
            self.faltando.extend(res.get("faltando", []))
        self.cache[nome] = res
        self.assets.update(res["assets"])
        self.avisos.extend(f"{nome}: {a}" for a in res["avisos"])
        self.rejeitados.extend(res.get("rejeitados", []))
        if res.get("incompleta"):
            self.folhas_incompletas.append(f"{nome}: {res['incompleta']}")


def entrada(id_, destino: Path, info: dict, **extra) -> dict:
    e = {"id": id_, "caminho": rel(destino)}
    e.update(info)
    e.update({k: v for k, v in extra.items() if v is not None})
    return e


def job_pose(ctx: Contexto, fonte_p: Path, id_: str, uso: str, origem: str):
    destino = ASSETS / "cashbot" / f"{id_}.webp"
    pose = id_.removeprefix("cashbot_")

    def fn(faltam):
        if faltam:
            info = placeholder(destino, id_, 384, 512)
            return {"assets": {id_: entrada(id_, destino, info, grupo="cashbot", pose=pose, uso=uso)}}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        alfa = filtrar_pequenos(alfa, MIN_COMPONENTE_AVULSO)
        arr[..., 3] = alfa
        info = finalizar_sprite(arr, destino, altura=ALTURA_PERSONAGEM)
        tipo = "espiando" if pose == "espiando" else "corpo"
        extra = {"categoria": "cashbot", "alturaRel": ALTURA_REL["cashbot"]} if uso == "jogo" else {"categoria": "cashbot"}
        return {"assets": {id_: entrada(id_, destino, info, grupo="cashbot", pose=pose, uso=uso,
                                        tipo=tipo, metodo=metodo, fonte=origem, **extra)},
                "avisos": aviso_metodo(fonte_p.name, metodo)}

    ctx.executar(f"cashbot/{id_}", [fonte_p], {"alt": ALTURA_PERSONAGEM, "m": MODO_ALFA_EXISTENTE,
                                               "lim": LIMIAR_ALFA, "ero": EROSAO_FRANJA,
                                               "rel": ALTURA_REL, "borda": 0.6}, fn)


def job_folha(ctx: Contexto, fonte_p: Path, *, pasta: str, prefixo: str, folha: str,
              categoria: str, mapa: str | None = None, tipo_impostor: str | None = None):
    """Folha 4x2 de pessoas (categoria "pessoa") ou de impostores ("impostor")."""
    pessoa = categoria == "pessoa"

    def fn(faltam):
        if faltam:
            return {"incompleta": "arquivo não encontrado"}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        pedacos, avisos = fatiar(arr, alfa, (4, 2))
        avisos += aviso_metodo(fonte_p.name, metodo)
        assets, rejeitados, extras = {}, [], []
        for k, p in enumerate(pedacos, start=1):
            id_ = f"{prefixo}_{k:02d}"
            motivo = eh_busto(p) if pessoa else None
            if motivo:
                # fora do jogo: só vai para a revisão
                destino = REVISAO / "rejeitados" / f"{id_}.png"
                destino.parent.mkdir(parents=True, exist_ok=True)
                ys, xs = np.where(p[..., 3] > 8)
                Image.fromarray(p[ys.min():ys.max() + 1, xs.min():xs.max() + 1], "RGBA").save(destino)
                rejeitados.append({"id": id_, "motivo": motivo, "arquivo": destino.relative_to(PROJ).as_posix()})
                continue
            destino = ASSETS / pasta / f"{id_}.webp"
            info = finalizar_sprite(p, destino, altura=ALTURA_PERSONAGEM)
            info.pop("cortadoEmbaixo", None)
            if pessoa:
                faixa = "crianca" if id_ in CRIANCAS else "adulto"
                extra = {"faixa": faixa, "alturaRel": ALTURA_REL[faixa], "mapa": mapa, "tema": mapa}
            else:
                extra = {"tipoImpostor": tipo_impostor, "alturaRel": ALTURA_REL["impostor"]}
            assets[id_] = entrada(id_, destino, info, categoria=categoria,
                                  grupo="pessoa" if pessoa else "isca",
                                  tipo="pessoa" if pessoa else tipo_impostor,
                                  folha=folha, metodo=metodo, **extra)
        n = len(assets) + len(rejeitados)
        inc = None if n == 8 else f"{n} recortes (esperado 8)"
        return {"assets": assets, "avisos": avisos, "incompleta": inc,
                "rejeitados": rejeitados, "extras": [r["arquivo"] for r in rejeitados]}

    ctx.executar(f"{pasta}/{folha}", [fonte_p],
                 {"alt": ALTURA_PERSONAGEM, "min": MIN_COMPONENTE_FOLHA, "lasca": MIN_LASCA,
                  "lim": LIMIAR_ALFA, "ero": EROSAO_FRANJA, "busto": [BUSTO_RAZAO, BUSTO_BASE_RETA, BUSTO_BASE_LARGA, BUSTO_VAO_PES],
                  "crianca": sorted(i for i in CRIANCAS if i.startswith(prefixo)),
                  "rel": ALTURA_REL, "cat": categoria, "mapa": mapa, "tipo": tipo_impostor}, fn)


def job_frente(ctx: Contexto, fonte_p: Path, mapa: str):
    def fn(faltam):
        if faltam:
            return {"incompleta": "arquivo não encontrado"}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        pedacos, avisos = fatiar(arr, alfa, None, JUNTAR_FRENTE_PX.get(mapa, 0))
        avisos += aviso_metodo(fonte_p.name, metodo)
        rels = ALTURA_REL_FRENTE.get(mapa)
        assets = {}
        for k, p in enumerate(pedacos, start=1):
            id_ = f"frente_{mapa}_{k:02d}"
            destino = ASSETS / "cenarios" / f"{id_}.webp"
            info = finalizar_sprite(p, destino, escala=ESCALA_FRENTE, altura_max=ALTURA_MAX_FRENTE)
            info["base"] = info.pop("pe")
            info.pop("cortadoEmbaixo", None)
            rel_ = rels[k - 1] if rels and k <= len(rels) else None
            assets[id_] = entrada(id_, destino, info, categoria="frente", grupo="frente",
                                  mapa=mapa, tema=mapa, metodo=metodo, fonte=fonte_p.name,
                                  alturaRel=rel_)
        inc = None if len(pedacos) == OBJETOS_FRENTE_ESPERADOS else \
            f"{len(pedacos)} objetos (esperado {OBJETOS_FRENTE_ESPERADOS})"
        return {"assets": assets, "avisos": avisos, "incompleta": inc}

    ctx.executar(f"cenarios/frente_{mapa}", [fonte_p],
                 {"esc": ESCALA_FRENTE, "max": ALTURA_MAX_FRENTE, "lim": LIMIAR_ALFA,
                  "ero": EROSAO_FRANJA, "esp": OBJETOS_FRENTE_ESPERADOS,
                  "junta": JUNTAR_FRENTE_PX.get(mapa, 0), "rel": ALTURA_REL_FRENTE.get(mapa)}, fn)


def job_bloqueado(ctx: Contexto, fonte_p: Path, mapa: str):
    """Miniatura do cartão de mapa bloqueado: cinza e desfocada."""
    destino = ASSETS / "cenarios" / f"{mapa}_bloqueado_mini.webp"
    id_ = f"{mapa}_bloqueado_mini"

    def fn(faltam):
        if faltam:
            info = placeholder(destino, mapa, LARGURA_MINI_FUNDO, 360, cor=(110, 110, 110))
        else:
            im = Image.open(fonte_p).convert("L")
            s = LARGURA_MINI_FUNDO / im.width
            im = im.resize((LARGURA_MINI_FUNDO, round(im.height * s)), Image.LANCZOS)
            im = im.filter(ImageFilter.GaussianBlur(DESFOQUE_BLOQUEADO)).convert("RGB")
            salvar_webp(im, destino, 75)
            info = {"largura": im.width, "altura": im.height}
        return {"assets": {id_: entrada(id_, destino, info, categoria="fundo_bloqueado",
                                        grupo="fundo_bloqueado", mapa=mapa)}}

    ctx.executar(f"cenarios/bloqueado_{mapa}", [fonte_p], {"mini": LARGURA_MINI_FUNDO, "blur": DESFOQUE_BLOQUEADO}, fn)


def job_fundo(ctx: Contexto, fonte_p: Path, cenario: str):
    destino = ASSETS / "cenarios" / f"{cenario}_fundo.webp"
    mini = ASSETS / "cenarios" / f"{cenario}_fundo_mini.webp"

    def fn(faltam):
        id_, idm = f"{cenario}_fundo", f"{cenario}_fundo_mini"
        if faltam:
            info = placeholder(destino, id_, 3640, ALTURA_FUNDO, cor=(90, 120, 90))
            infom = placeholder(mini, id_, LARGURA_MINI_FUNDO, 360, cor=(90, 120, 90))
        else:
            im = Image.open(fonte_p).convert("RGB")
            s = ALTURA_FUNDO / im.height
            big = im.resize((round(im.width * s), ALTURA_FUNDO), Image.LANCZOS)
            big = big.filter(ImageFilter.UnsharpMask(radius=2, percent=45, threshold=2))
            salvar_webp(big, destino, QUALIDADE_WEBP_FUNDO)
            info = {"largura": big.width, "altura": big.height, "original": list(im.size)}
            sm = LARGURA_MINI_FUNDO / im.width
            m = im.resize((LARGURA_MINI_FUNDO, round(im.height * sm)), Image.LANCZOS)
            salvar_webp(m, mini, 80)
            infom = {"largura": m.width, "altura": m.height}
        return {"assets": {
            id_: entrada(id_, destino, info, categoria="fundo", grupo="fundo", mapa=cenario, tema=cenario),
            idm: entrada(idm, mini, infom, categoria="fundo_mini", grupo="fundo_mini", mapa=cenario, tema=cenario)}}

    ctx.executar(f"cenarios/fundo_{cenario}", [fonte_p], {"alt": ALTURA_FUNDO, "mini": LARGURA_MINI_FUNDO}, fn)


def job_ui_imagem(ctx: Contexto, fonte_p: Path, id_: str):
    destino = ASSETS / "ui" / f"{id_}.webp"

    def fn(faltam):
        if faltam:
            return {"assets": {id_: entrada(id_, destino, placeholder(destino, id_, 1086, 1448), grupo="ui")}}
        im = Image.open(fonte_p).convert("RGB")
        s = min(1.0, MAX_LADO_UI / max(im.size))
        if s < 1:
            im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
        salvar_webp(im, destino)
        return {"assets": {id_: entrada(id_, destino, {"largura": im.width, "altura": im.height}, grupo="ui")}}

    ctx.executar(f"ui/{id_}", [fonte_p], {"max": MAX_LADO_UI}, fn)


def job_logo(ctx: Contexto, fonte_p: Path):
    destino = ASSETS / "ui" / "logo.webp"

    def fn(faltam):
        if faltam:
            return {"assets": {"logo": entrada("logo", destino, placeholder(destino, "logo", 1200, 480), grupo="ui")}}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        arr[..., 3] = filtrar_pequenos(alfa, MIN_COMPONENTE_AVULSO)
        info = finalizar_sprite(arr, destino, altura_max=600)
        info.pop("pe")
        return {"assets": {"logo": entrada("logo", destino, info, grupo="ui", metodo=metodo)}}

    ctx.executar("ui/logo", [fonte_p], {}, fn)


def tirar_magenta(p: np.ndarray) -> np.ndarray:
    """A arte dos ícones usa magenta (#FF00FF) como "vazio" (miolo da estrela vazia,
    vão do cadeado). Vira transparente, com borda suave para a mistura rosada."""
    p = p.copy()
    r, g, b = (p[..., i].astype(np.int16) for i in range(3))
    # quanto o pixel é magenta: R e B altos, G baixo
    m = np.clip((np.minimum(r, b) - g - 60) / 120.0, 0, 1)
    p[..., 3] = (p[..., 3] * (1 - m)).astype(np.uint8)
    return p


def job_icones(ctx: Contexto, fonte_p: Path):
    def fn(faltam):
        if faltam:
            return {"incompleta": "arquivo não encontrado"}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        pedacos, avisos = fatiar(arr, alfa, (3, 2))
        assets = {}
        for nome, p in zip(MAPA_ICONES, pedacos):
            destino = ASSETS / "ui" / f"{nome}.webp"
            p = tirar_magenta(p)
            ys, xs = np.where(p[..., 3] > 8)
            p = p[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
            im = Image.fromarray(p, "RGBA")
            lado = TAMANHO_ICONE - 16
            s = lado / max(im.size)
            im = redimensionar(im, max(1, round(im.width * s)), max(1, round(im.height * s)))
            tela = Image.new("RGBA", (TAMANHO_ICONE, TAMANHO_ICONE), (0, 0, 0, 0))
            tela.alpha_composite(im, ((TAMANHO_ICONE - im.width) // 2, (TAMANHO_ICONE - im.height) // 2))
            salvar_webp(tela, destino)
            assets[nome] = entrada(nome, destino, {"largura": TAMANHO_ICONE, "altura": TAMANHO_ICONE},
                                   grupo="ui", metodo=metodo)
        inc = None if len(pedacos) == 6 else f"{len(pedacos)} ícones (esperado 6)"
        return {"assets": assets, "avisos": avisos, "incompleta": inc}

    ctx.executar("ui/icones", [fonte_p], {"tam": TAMANHO_ICONE, "mapa": MAPA_ICONES, "chroma": "magenta"}, fn)


def gradiente(w: int, h: int, c1, c2) -> Image.Image:
    t = np.linspace(0, 1, h)[:, None, None]
    g = (np.array(c1)[None, None, :] * (1 - t) + np.array(c2)[None, None, :] * t)
    return Image.fromarray(np.repeat(g, w, axis=1).astype(np.uint8), "RGB")


def colar_ajustado(base: Image.Image, im: Image.Image, caixa, alinhar="centro"):
    x0, y0, x1, y1 = caixa
    s = min((x1 - x0) / im.width, (y1 - y0) / im.height)
    im = redimensionar(im, max(1, round(im.width * s)), max(1, round(im.height * s)))
    x = x0 + ((x1 - x0) - im.width) // 2
    y = y1 - im.height if alinhar == "base" else y0 + ((y1 - y0) - im.height) // 2
    base.alpha_composite(im, (x, y))


def job_retrato(ctx: Contexto, fonte_p: Path, logo_p: Path):
    ui = ASSETS / "ui"

    def fn(faltam):
        if fonte_p in faltam:
            return {"assets": {"cashbot_retrato": entrada("cashbot_retrato", ui / "cashbot_retrato.webp",
                                                          placeholder(ui / "cashbot_retrato.webp", "retrato", 512, 512), grupo="ui")}}
        arr = abrir_rgba(fonte_p)
        alfa, metodo = calcular_alfa(arr)
        arr[..., 3] = filtrar_pequenos(alfa, MIN_COMPONENTE_AVULSO)
        ys, xs = np.where(arr[..., 3] > 8)
        arr = arr[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
        retrato = Image.fromarray(arr, "RGBA")
        s = min(1.0, 1024 / max(retrato.size))
        retrato_m = redimensionar(retrato, round(retrato.width * s), round(retrato.height * s))
        salvar_webp(retrato_m, ui / "cashbot_retrato.webp")
        assets = {"cashbot_retrato": entrada("cashbot_retrato", ui / "cashbot_retrato.webp",
                                             {"largura": retrato_m.width, "altura": retrato_m.height},
                                             grupo="ui", metodo=metodo)}
        # Ícones: quadrado do topo (cabeça) sobre fundo verde arredondado
        lado = retrato.width
        topo = retrato.crop((0, 0, lado, min(retrato.height, lado)))
        for nome, tam in (("favicon", 64), ("icone-192", 192), ("icone-512", 512)):
            tela = Image.new("RGBA", (tam, tam), (0, 0, 0, 0))
            mascara = Image.new("L", (tam, tam), 0)
            ImageDraw.Draw(mascara).rounded_rectangle([0, 0, tam - 1, tam - 1], radius=tam // 5, fill=255)
            fundo = gradiente(tam, tam, VERDE_MARCA, VERDE_ESCURO).convert("RGBA")
            tela.paste(fundo, (0, 0), mascara)
            m = round(tam * 0.06)
            colar_ajustado(tela, topo, (m, m, tam - m, tam), alinhar="base")
            tela.putalpha(Image.fromarray(np.minimum(np.array(tela.getchannel("A")), np.array(mascara))))
            destino = ui / f"{nome}.png"
            tela.save(destino)
            assets[nome] = entrada(nome, destino, {"largura": tam, "altura": tam}, grupo="ui")
        # Card de compartilhamento (WhatsApp / Open Graph)
        og = gradiente(1200, 630, VERDE_MARCA, VERDE_ESCURO).convert("RGBA")
        d = ImageDraw.Draw(og)
        d.ellipse([700, 40, 1260, 600], fill=(255, 255, 255, 28))
        if logo_p.exists():
            la = abrir_rgba(logo_p)
            a, _ = calcular_alfa(la)
            la[..., 3] = filtrar_pequenos(a, MIN_COMPONENTE_AVULSO)
            ys, xs = np.where(la[..., 3] > 8)
            logo = Image.fromarray(la[ys.min():ys.max() + 1, xs.min():xs.max() + 1], "RGBA")
            colar_ajustado(og, logo, (50, 150, 690, 480))
        colar_ajustado(og, retrato, (700, 40, 1170, 630), alinhar="base")
        # o card definitivo vem do tools/gerar_og.py (fonte do jogo); este é só provisório
        if not (ui / "og-image.jpg").exists():
            og.convert("RGB").save(ui / "og-image.jpg", quality=88)
        assets["og-image"] = entrada("og-image", ui / "og-image.jpg", {"largura": 1200, "altura": 630}, grupo="ui")
        return {"assets": assets}

    ctx.executar("ui/retrato", [fonte_p, logo_p], {"cores": [VERDE_MARCA, VERDE_ESCURO]}, fn)


# --------------------------------------------------------------------------
# Áudio
# --------------------------------------------------------------------------
FFMPEG = shutil.which("ffmpeg")
FFPROBE = shutil.which("ffprobe")


def duracao(p: Path) -> float | None:
    if not FFPROBE:
        return None
    try:
        r = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration",
                            "-of", "default=nw=1:nk=1", str(p)], capture_output=True, text=True, check=True)
        return round(float(r.stdout.strip()), 3)
    except Exception:  # noqa: BLE001
        return None


def job_audio(ctx: Contexto, fonte_p: Path, id_: str, jingle: bool):
    destino = ASSETS / "audio" / f"{id_}.mp3"
    corte = 0 if jingle else MUSICA_MAX_S.get(id_, MUSICA_MAX_PADRAO)

    def fn(faltam):
        if faltam:
            return {"avisos": [f"{fonte_p.name} não encontrado"]}
        destino.parent.mkdir(parents=True, exist_ok=True)
        avisos = []
        if FFMPEG:
            filtros = [f"loudnorm=I={LUFS_ALVO}:TP=-1.5:LRA=11"]
            cmd = [FFMPEG, "-y", "-hide_banner", "-loglevel", "error"]
            if jingle:
                cmd += ["-ss", str(JINGLE_INICIO), "-t", str(JINGLE_DURACAO)]
                filtros.append(f"afade=t=out:st={JINGLE_DURACAO - JINGLE_FADE:.3f}:d={JINGLE_FADE}")
            elif corte:
                cmd += ["-t", str(corte)]
                filtros.append(f"afade=t=out:st={corte - MUSICA_FADE:.3f}:d={MUSICA_FADE}")
            cmd += ["-i", str(fonte_p), "-af", ",".join(filtros), "-ar", "44100",
                    "-c:a", "libmp3lame", "-b:a", BITRATE, str(destino)]
            subprocess.run(cmd, check=True)
        else:
            shutil.copy2(fonte_p, destino)
            avisos.append("ffmpeg ausente: copiado sem converter (instale com: winget install Gyan.FFmpeg)")
        info = {"duracao": duracao(destino), "tamanhoKB": round(destino.stat().st_size / 1024)}
        return {"assets": {id_: entrada(id_, destino, info, categoria="audio", grupo="audio",
                                        tipo="jingle" if jingle else "musica")}, "avisos": avisos}

    ctx.executar(f"audio/{id_}", [fonte_p],
                 {"j": jingle, "ini": JINGLE_INICIO, "dur": JINGLE_DURACAO, "fade": JINGLE_FADE,
                  "lufs": LUFS_ALVO, "br": BITRATE, "ff": bool(FFMPEG), "corte": corte,
                  "mfade": MUSICA_FADE}, fn)


# --------------------------------------------------------------------------
# Paleta, revisão, manifest
# --------------------------------------------------------------------------
def amostrar_paleta(p: Path) -> dict:
    if not p.exists():
        return {}
    arr = np.array(Image.open(p).convert("RGBA")).reshape(-1, 4)
    arr = arr[arr[:, 3] > 200][:, :3].astype(np.float32) / 255
    mx, mn = arr.max(1), arr.min(1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r, g, b = arr.T
    verde = arr[(g == mx) & (sat > 0.55) & (mx > 0.35) & (r < g * 0.7)]
    amarelo = arr[(sat > 0.6) & (r > 0.85) & (g > 0.7) & (b < 0.35)]

    def hexa(px):
        if len(px) == 0:
            return None
        c = (np.median(px, axis=0) * 255).round().astype(int)
        return "#%02X%02X%02X" % tuple(c)

    return {"verde": hexa(verde), "amarelo": hexa(amarelo)}


def cor_dominante(caminho: Path) -> dict:
    """Cor predominante das roupas/objeto: histograma de matiz (12 faixas de 30°) dos pixels
    opacos e saturados, sem pele e sem cinza, pesado pela saturação. Devolve a cor média da
    faixa vencedora, o matiz (média circular nela) e a fração de pixels coloridos que são azuis."""
    arr = np.asarray(Image.open(caminho).convert("RGBA"), dtype=np.float32)
    px = arr[arr[..., 3] > 200][:, :3] / 255
    if len(px) == 0:
        return {}
    mx, mn = px.max(1), px.min(1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    r, g, b = px.T
    d = np.maximum(mx - mn, 1e-6)
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    pele = (h >= PELE_MATIZ[0]) & (h <= PELE_MATIZ[1]) & (sat < PELE_SAT_MAX)
    ok = (sat >= COR_SAT_MIN) & (mx >= COR_VAL_MIN) & ~pele
    if ok.sum() < 0.03 * len(px):
        return {"corDominante": None, "matiz": None, "fracaoAzul": 0.0}
    hh, ss, cc = h[ok], sat[ok], px[ok]
    faixa = (hh // 30).astype(int) % 12
    peso = np.bincount(faixa, weights=ss, minlength=12)
    k = int(peso.argmax())
    sel = faixa == k
    ang = np.deg2rad(hh[sel])
    matiz = float(np.rad2deg(np.arctan2((np.sin(ang) * ss[sel]).sum(), (np.cos(ang) * ss[sel]).sum())) % 360)
    cor = (np.average(cc[sel], axis=0, weights=ss[sel]) * 255).round().astype(int)
    azul = ((hh >= AZUL_MATIZ[0]) & (hh <= AZUL_MATIZ[1]))
    return {"corDominante": "#%02X%02X%02X" % tuple(cor), "matiz": round(matiz),
            "fracaoAzul": round(float((ss * azul).sum() / ss.sum()), 3)}


def eh_azul(a: dict) -> bool:
    """Azul predominante: o matiz vencedor é azul, ou mais de 35% da cor é azul."""
    m = a.get("matiz")
    return (m is not None and AZUL_MATIZ[0] <= m <= AZUL_MATIZ[1]) or a.get("fracaoAzul", 0) > 0.35


def folha_revisao(nome: str, itens: list[dict]):
    if not itens:
        return
    T, rot = 220, 28
    cols = 8 if len(itens) > 8 else max(1, len(itens))
    lins = (len(itens) + cols - 1) // cols
    sheet = Image.new("RGBA", (cols * T, lins * (T + rot)), (255, 0, 255, 255))
    d = ImageDraw.Draw(sheet)
    for k, a in enumerate(itens):
        im = Image.open(PROJ / a["caminho"]).convert("RGBA")
        im.thumbnail((T - 12, T - 12), Image.LANCZOS)
        x, y = (k % cols) * T, (k // cols) * (T + rot)
        sheet.alpha_composite(im, (x + (T - im.width) // 2, y + (T - im.height) // 2))
        pe = a.get("pe") or a.get("base")
        if pe:
            s = im.width / a["largura"]
            px = x + (T - im.width) // 2 + pe[0] * s
            py = y + (T - im.height) // 2 + pe[1] * s
            d.ellipse([px - 3, py - 3, px + 3, py + 3], fill=(0, 255, 255, 255))
        rotulo = a["id"][:30] + ("  [CRIANÇA]" if a.get("faixa") == "crianca" else "")
        if a.get("corDominante"):
            d.rectangle([x + T - 26, y + 4, x + T - 6, y + 24], fill=a["corDominante"], outline=(255, 255, 255))
            if eh_azul(a):
                d.text((x + 4, y + 4), "AZUL", fill=(255, 255, 255, 255), font=fonte(16),
                       stroke_width=2, stroke_fill=(0, 0, 0))
        d.text((x + 4, y + T + 4), rotulo, fill=(255, 255, 255, 255), font=fonte(14))
    REVISAO.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(REVISAO / f"revisao_{nome}.png")


def preferir_v2(pasta: Path, nome: str) -> Path:
    """img/<pasta>/v2/<nome> se existir; senão img/<pasta>/<nome>."""
    v2 = pasta / "v2" / nome
    return v2 if v2.exists() else pasta / nome


def folhas_pessoas(prefixo: str) -> tuple[list[Path], str | None]:
    """Folhas v2 de um mapa (<prefixo>_a.png, _b.png...). Procura em multidão/v2/;
    se a pasta não existir, aceita as folhas com letra na raiz de multidão/.
    As folhas antigas (sem letra: pessoas_praia.png, pessoas_cidade_1.png) nunca entram."""
    pm = pasta_img("multidão")
    padrao = f"{prefixo}_[a-z].png"
    achadas = sorted((pm / "v2").glob(padrao)) if (pm / "v2").exists() else []
    if achadas:
        return achadas, None
    return sorted(pm.glob(padrao)), None


def main():
    forcar = "--tudo" in sys.argv
    print(f"Fontes: {RAIZ}")
    for d in ("cashbot", "ref", "iscas", "multidão", "cenários", "interface"):
        p = pasta_img(d)
        n = len(list(p.glob("*.png"))) if p.exists() else 0
        v2 = " + v2/" if (p / "v2").exists() else ""
        print(f"  img/{nfc(p.name)}: {'OK' if p.exists() else 'NÃO ENCONTRADA'} ({n} png){v2}")
    print(f"  music: {'OK' if MUSIC.exists() else 'NÃO ENCONTRADA'}")
    print(f"ffmpeg: {FFMPEG or 'não encontrado'}\n")

    ctx = Contexto(forcar)
    avisos_gerais: list[str] = []

    # Cashbot: img/cashbot/v2/cashbot_alto_<pose>.png tem preferência
    pc = pasta_img("cashbot")
    for pose, uso in POSES.items():
        alto = pc / "v2" / f"cashbot_alto_{pose}.png"
        fonte_p = alto if alto.exists() else pc / f"cashbot_{pose}.png"
        job_pose(ctx, fonte_p, f"cashbot_{pose}", uso, nfc(fonte_p.relative_to(IMG).as_posix()))

    pr = pasta_img("ref")
    arquivos_ref = list(pr.glob("*.png")) if pr.exists() else []
    for sufixo, alvo in REF.items():
        if alvo is None:
            continue
        achados = [f for f in arquivos_ref if f.name.endswith(sufixo)]
        fonte_p = achados[0] if achados else pr / f"*{sufixo}"
        job_pose(ctx, fonte_p, alvo[0], alvo[1], f"ref/{fonte_p.name}")

    for (pasta, arq), (prefixo, tipo) in IMPOSTORES.items():
        job_folha(ctx, preferir_v2(pasta_img(pasta), arq), pasta="iscas", prefixo=prefixo,
                  folha=Path(arq).stem, categoria="impostor", tipo_impostor=tipo)

    pce = pasta_img("cenários")
    for mapa, cfg in MAPAS.items():
        folhas, aviso = folhas_pessoas(cfg["pessoas"])
        if aviso:
            avisos_gerais.append(aviso)
        if not folhas:
            ctx.faltando.append(f"img/multidão/{cfg['pessoas']}_a.png (nenhuma folha de pessoas de {mapa})")
        for f in folhas:
            letra = f.stem.rsplit("_", 1)[1]
            job_folha(ctx, f, pasta="multidao", prefixo=f"pessoa_{mapa}_{letra}", folha=f.stem,
                      categoria="pessoa", mapa=mapa)
        job_fundo(ctx, pce / cfg["fundo"], mapa)
        v2 = pce / "v2" / f"{cfg['frente']}_v2.png"
        job_frente(ctx, v2 if v2.exists() else pce / f"{cfg['frente']}.png", mapa)
    for mapa, fundo in BLOQUEADOS.items():
        job_bloqueado(ctx, pce / fundo, mapa)

    pi = pasta_img("interface")
    job_ui_imagem(ctx, pi / "abertura_fundo_paisagem.png", "abertura_fundo_paisagem")
    job_ui_imagem(ctx, pi / "abertura_fundo_retrato.png", "abertura_fundo_retrato")
    job_ui_imagem(ctx, pi / "final_comemoracao.png", "final_comemoracao")
    job_logo(ctx, pi / "logo_ache_o_cashbot.png")
    job_icones(ctx, pi / "icones.png")
    job_retrato(ctx, pr / ARTE_RETRATO, pi / "logo_ache_o_cashbot.png")

    for m in MUSICAS:
        job_audio(ctx, MUSIC / f"{m}.mp3", m, jingle=False)
    for j in JINGLES:
        job_audio(ctx, MUSIC / f"{j}.mp3", j, jingle=True)
    usadas = set(MUSICAS) | set(JINGLES)
    fora = sorted(f.name for f in MUSIC.glob("*.mp3") if f.stem not in usadas) if MUSIC.exists() else []

    # Remove arquivos gerados que não pertencem mais a nenhum job
    validos = {s for r in ctx.cache.values() for s in r["saidas"]}
    for f in ASSETS.rglob("*"):
        if f.is_file() and f.name != "manifest.json" and rel(f) not in validos:
            f.unlink()
    rej_dir = REVISAO / "rejeitados"
    if rej_dir.exists():
        for f in rej_dir.glob("*.png"):
            if rel(f) not in validos:
                f.unlink()

    # Cor dominante de pessoas, impostores, poses do Cashbot e objetos de frente
    for a in ctx.assets.values():
        if a.get("categoria") in ("pessoa", "impostor", "cashbot", "frente") and (PROJ / a["caminho"]).exists():
            a.update(cor_dominante(PROJ / a["caminho"]))

    manifest = {
        "versao": VERSAO,
        "gerado": time.strftime("%Y-%m-%dT%H:%M:%S"),
        "paleta": amostrar_paleta(pc / "cashbot_acenando.png"),
        "alturaRel": ALTURA_REL,
        "assets": dict(sorted(ctx.assets.items())),
    }
    ASSETS.mkdir(parents=True, exist_ok=True)
    (ASSETS / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), "utf-8")
    CACHE_ARQ.write_text(json.dumps(ctx.cache, ensure_ascii=False), "utf-8")

    todos = list(ctx.assets.values())

    def cat(c):
        return [a for a in todos if a.get("categoria", a["grupo"]) == c]

    grupos = {"cashbot": cat("cashbot"), "impostores": cat("impostor")}
    for mapa in MAPAS:
        grupos[f"multidao_{mapa}"] = [a for a in cat("pessoa") if a["mapa"] == mapa]
    grupos["frente"] = cat("frente")
    for mapa in MAPAS:
        grupos[f"frente_{mapa}"] = [a for a in cat("frente") if a["mapa"] == mapa]
    grupos["fundos"] = cat("fundo_mini") + cat("fundo_bloqueado")
    grupos["ui"] = [a for a in todos if a["grupo"] == "ui" and not a["caminho"].endswith(".jpg")]
    if ctx.reprocessados or not REVISAO.exists():
        for f in REVISAO.glob("revisao_*.png"):
            f.unlink()
        for nome, itens in grupos.items():
            folha_revisao(nome, sorted(itens, key=lambda a: a["id"]))
        folha_revisao("rejeitados", [{"id": r["id"], "caminho": r["arquivo"]} for r in ctx.rejeitados])

    # Relatório
    print("\n================ RELATÓRIO ================")
    print(f"Jobs reprocessados: {ctx.reprocessados} | reaproveitados do cache: {ctx.reaproveitados}")
    print("\nPor mapa:")
    for mapa in MAPAS:
        ps = grupos[f"multidao_{mapa}"]
        folhas = sorted({a["folha"] for a in ps})
        cri = sum(1 for a in ps if a["faixa"] == "crianca")
        fr = [a for a in grupos["frente"] if a["mapa"] == mapa]
        fonte_fr = fr[0]["fonte"] if fr else "-"
        azuis = [a["id"].removeprefix("pessoa_") for a in ps if eh_azul(a)]
        print(f"  {mapa:11s} pessoas {len(ps):3d} ({len(folhas)} folhas: {', '.join(f[-1] for f in folhas)}; "
              f"{cri} crianças; azuis: {', '.join(azuis) or 'nenhuma'}) | objetos de frente {len(fr)} ({fonte_fr})")
    imp = cat("impostor")
    tipos: dict[str, int] = {}
    for a in imp:
        tipos[a["tipoImpostor"]] = tipos.get(a["tipoImpostor"], 0) + 1
    print(f"  impostores  {len(imp)}: " + ", ".join(f"{k} {v}" for k, v in sorted(tipos.items())))
    imp_azuis = [a["id"] for a in imp if eh_azul(a)]
    print(f"  impostores azuis: {', '.join(imp_azuis) or 'nenhum'}")
    poses = [a for a in cat("cashbot") if a.get("uso") == "jogo"]
    print(f"  cashbot     {len(poses)} poses de jogo: {', '.join(sorted(a['pose'] for a in poses))}")
    print(f"  bloqueados  {', '.join(BLOQUEADOS)} (miniatura cinza)")
    aud = sorted(cat("audio"), key=lambda a: a["id"])
    print(f"  áudio       {len(aud)}: " + ", ".join(f"{a['id']} ({a['duracao']} s)" for a in aud))
    if fora:
        print(f"  fora do build: {', '.join(fora)}")
    tam = sum(f.stat().st_size for f in ASSETS.rglob("*") if f.is_file())
    print(f"\nPeso total de assets/: {tam / 1048576:.1f} MB")
    print(f"Paleta amostrada: {manifest['paleta']}")
    if ctx.rejeitados:
        print("\nRecortes rejeitados (busto, fora do jogo):")
        for r in ctx.rejeitados:
            print(f"  - {r['id']}: {r['motivo']}")
    else:
        print("\nNenhum recorte rejeitado por busto.")
    if ctx.folhas_incompletas:
        print("\nFolhas que não deram o número esperado de recortes:")
        for x in ctx.folhas_incompletas:
            print(f"  - {x}")
    av = avisos_gerais + ctx.avisos
    if av:
        print("\nAvisos:")
        for x in av:
            print(f"  - {x}")
    falt = sorted(set(ctx.faltando))
    print("\nArquivos esperados faltando:" if falt else "\nNenhum arquivo esperado faltando.")
    for x in falt:
        print(f"  - {x}")
    print(f"\nFolhas de revisão: {REVISAO}")


if __name__ == "__main__":
    main()
