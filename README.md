# Cadê o CashBot?

Jogo web casual da CashCash: ache o Cashbot verdadeiro no meio da multidão e dos robôs parecidos.
HTML + CSS + JavaScript puro (ES modules), Canvas 2D, sem build. Mobile-first.

Publicado em: https://game.icarusrpg.com.br/CashbotGame/ (o GitHub Pages da conta IcarusRPG usa esse domínio próprio; icarusrpg.github.io/CashbotGame redireciona para lá).

## Rodar localmente

Dentro da pasta do projeto:

```powershell
py -m http.server 8000
```

e abra http://localhost:8000. Precisa ser por servidor (abrir o `index.html` com dois cliques
não funciona: o navegador bloqueia os módulos e o `fetch` dos JSON em `file://`).

Para testar no celular na mesma rede Wi-Fi: `py -m http.server 8000 --bind 0.0.0.0` e abra
`http://IP-DO-PC:8000` no celular (o IP sai em `ipconfig`, "Endereço IPv4").

Atalhos de teste na URL:

| URL | O que faz |
|---|---|
| `?fase=3` | vai direto para a fase 3 (ignora o cadeado) |
| `?fase=3&seed=abc` | mesma cena sempre (o Cashbot no mesmo lugar) |
| `?ver=1` | desenha as zonas e o retângulo do Cashbot |
| `?debug=1` | mostra zoom, quadros por segundo e a semente |
| `?editor=1&cena=praia` | editor de zonas (ver abaixo) |

Para zerar o progresso: no console do navegador, `localStorage.removeItem("cadeCashbot.v1")`.

> O `http.server` do Python não aceita pular para o meio de um áudio. Não atrapalha o jogo,
> mas o loop das músicas só dá para conferir esperando a faixa acabar. No GitHub Pages isso funciona normal.

## Publicar no GitHub Pages

O repositório é https://github.com/IcarusRPG/CashbotGame. Na primeira vez, dentro da pasta do projeto:

```powershell
git init
git branch -M main
git add .
git commit -m "Cadê o CashBot? v1"
git remote add origin https://github.com/IcarusRPG/CashbotGame.git
git push -u origin main
```

Depois, no GitHub:

1. Abra o repositório → **Settings** → **Pages** (menu da esquerda).
2. Em **Build and deployment → Source**, escolha **Deploy from a branch**.
3. Em **Branch**, escolha `main` e a pasta `/ (root)` → **Save**.
4. Espere 1 a 2 minutos (a aba **Actions** mostra o "pages build and deployment" ficando verde).
5. Abra https://game.icarusrpg.com.br/CashbotGame/ (o domínio próprio da conta).

Para atualizar depois de mudar algo:

```powershell
git add .
git commit -m "o que mudou"
git push
```

Notas:

- O arquivo `.nojekyll` faz o GitHub servir os arquivos como estão (sem processar com Jekyll).
- A prévia do link no WhatsApp usa `assets/ui/og-image.jpg` pelo endereço **absoluto** que está no
  `index.html` (`og:image` e `og:url`). Se o jogo for para outro endereço (domínio próprio, outro
  repositório), troque esses dois endereços.
- O WhatsApp guarda a prévia por um tempo. Para conferir na hora, cole o link em
  https://www.opengraph.xyz/ ou mande com `?v=2` no fim para forçar uma prévia nova.
- O jogo pesa cerca de 28 MB no total, mas cada fase baixa só o que usa (~3 a 5 MB com a música).

## Configurar

- **Fases** (`data/fases.json`): tamanho da multidão, iscas, tempo, poses, tamanho do Cashbot e
  `visivelMin` (quanto dele precisa aparecer). Tempo para 3 estrelas = 40% do tempo da fase.
- **Chamada da tela final** (`data/fases.json` → `cta`): `texto`, `link` e, se quiser, `botao`
  (texto do botão). Com `link` vazio o botão não aparece.
- **Cenas** (`data/cenas/*.json`): perspectiva, objetos da frente, zonas e esconderijos.
  Edite pelo editor: `?editor=1&cena=praia`, ajuste, clique em **Copiar JSON** e cole no arquivo.
- **Música da tela final:** ponha `tema_faz_um_cashcash.mp3` na pasta `music` e rode o script de
  assets; o jogo passa a usar sozinho (até lá, toca a música do menu).

## Assets

As artes e músicas originais ficam fora do projeto, em `../img` e `../music` (só leitura).
O script gera tudo em `assets/` (não editar à mão) e o `assets/manifest.json`.

```powershell
py -m pip install -r tools\requirements.txt
py tools\preparar_assets.py          # só reprocessa o que mudou
py tools\preparar_assets.py --tudo   # força tudo
py tools\gerar_og.py                 # card de compartilhamento (usa o Edge via Playwright)
```

Depois confira as folhas de contato em `tools/revisao/` (fundo magenta mostra vazamentos;
o pontinho ciano é o ponto do pé registrado no manifest).

Parâmetros (alturas, cortes de jingle e música, mapa dos ícones, limiares de recorte)
ficam no topo de `tools/preparar_assets.py`. O card do WhatsApp é desenhado em `tools/og.html`.

## Estrutura

```
index.html              telas e HUD
css/estilo.css          visual (Baloo 2, verde e amarelo da marca)
js/main.js              fluxo das telas, carregamento, compartilhar
js/camera.js            zoom, arrasto, pinça, inércia
js/cena.js              monta a cena (multidão, iscas, Cashbot, oclusão)
js/jogo.js              partida: tempo, toques, dicas, estrelas
js/audio.js             músicas com crossfade, jingles e bipes (Web Audio)
js/progresso.js         fases, recordes e volume no localStorage
js/editor.js            editor de zonas (?editor=1)
js/rng.js, icones.js    sorteio com semente, ícones SVG
data/                   fases.json e cenas/*.json
assets/                 gerado pelo script
tools/                  script de assets e card de compartilhamento
```

O resultado de cada partida (`window.jogo.ultimoResultado`) é um objeto simples com fase, semente,
tempo, estrelas e posição do Cashbot: está pronto para um ranking ou um "desafio do dia" no futuro.
