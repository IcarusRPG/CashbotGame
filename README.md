# Cadê o CashBot?

Jogo web casual da CashCash: ache o Cashbot verdadeiro no meio da multidão e dos robôs parecidos.
HTML + CSS + JavaScript puro (ES modules), Canvas 2D, sem build. Mobile-first.

**Versão DEMO v2:** 3 mapas jogáveis (Escritório, Cidade, Praia), cada um em Fácil, Normal e
Difícil (27 estrelas no total). Estádio, Festa Junina e Rodoviária aparecem com cadeado
("Liberado na próxima versão"). Só músicas instrumentais.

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
| `?mapa=praia&dif=dificil` | vai direto para a Praia no Difícil (`dif`: `facil`, `normal`, `dificil`) |
| `?mapa=praia&dif=dificil&seed=abc` | mesma cena sempre (o Cashbot no mesmo lugar) |
| `?zerar=1` | apaga recordes, estrelas e preferências desta versão |
| `?ver=1` | desenha as zonas e o retângulo do Cashbot |
| `?debug=1` | mostra zoom, quadros por segundo e a semente |
| `?editor=1&cena=praia` | editor de zonas (ver abaixo) |

O progresso fica no `localStorage` com chaves `cashbot_demo_v2_*` (recordes por mapa e dificuldade,
mapas concluídos, última dificuldade e volume). Para zerar: abra com `?zerar=1`.

> O `http.server` do Python não aceita pular para o meio de um áudio. Não atrapalha o jogo,
> mas o loop das músicas só dá para conferir esperando a faixa acabar. No GitHub Pages isso funciona normal.

## Publicar no GitHub Pages

O repositório é https://github.com/IcarusRPG/CashbotGame. Na primeira vez, dentro da pasta do projeto:

```powershell
git init
git branch -M main
git add .
git commit -m "Cadê o CashBot? demo v2"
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
- O jogo pesa cerca de 17 MB no total, mas cada partida baixa só o que usa (~3 a 5 MB com a música).

## Configurar

- **Mapas e dificuldades** (`data/mapas.json`): para cada mapa jogável, a cena, a música, as poses
  do Cashbot e, por dificuldade, `pessoas`, `impostores`, `tipos` de impostor, `visivelMin`
  (quanto do Cashbot precisa aparecer), `dicas`, `tempo` e `impostoresPerto` (fração dos impostores
  sorteada perto do Cashbot). Tempo para 3 estrelas = 40% do tempo. Mapas em `bloqueados` aparecem
  com cadeado. `desbloqueioProgressivo: true` faria cada mapa abrir só depois do anterior.
- **Chamada da tela final** (`data/mapas.json` → `cta`): `texto`, `link` e `botao`
  (texto do botão). Com `link` vazio o botão não aparece.
- **Cenas** (`data/cenas/*.json`): calibração de tamanho, cor do mapa (`grade`), objetos da frente,
  zonas e esconderijos. As cenas dos mapas da próxima versão ficam em `data/cenas/proxima_versao/`.
- **Repetição de pessoas:** cada pessoa aparece no máximo 2× por cena (3× se o mapa tem menos de 20
  pessoas diferentes), com as cópias espelhadas e afastadas. Se faltar variedade, a multidão é
  reduzida e o console avisa (ex.: Praia Difícil pede 60, cabem 48).

### Editor de cenas (`?editor=1&cena=praia`)

- **Calibração:** segure **C** e clique na cabeça e depois no pé de um adulto desenhado no fundo.
  Faça pelo menos 2 pontos (um longe, um perto); o jogo interpola a altura entre eles. Arraste o pé
  para mover o ponto, a cabeça para mudar a altura; o bonequinho fantasma mostra o resultado.
- **Zonas:** cliques no vazio criam vértices, **Enter** fecha, **Alt + clique** na borda insere vértice.
- **Esconderijos:** **H + clique**. **Objetos de frente:** escolha na lista e **F + clique**;
  a roda do mouse sobre o objeto muda o tamanho.
- **Cor do mapa:** brilho, saturação, tint e força (aplicados em todas as pessoas e robôs).
- **Pré-visualizar** monta a cena com a dificuldade escolhida; **Copiar JSON** / **Baixar JSON**
  e substitua `data/cenas/<cena>.json`. O rascunho fica no navegador até **Descartar**.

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
js/mapas.js             lê data/mapas.json e monta a configuração de cada partida
js/progresso.js         recordes por mapa/dificuldade e volume no localStorage
js/editor.js            editor de zonas (?editor=1)
js/rng.js, icones.js    sorteio com semente, ícones SVG
data/                   mapas.json e cenas/*.json
assets/                 gerado pelo script
tools/                  script de assets e card de compartilhamento
```

O resultado de cada partida (`window.jogo.ultimoResultado`) é um objeto simples com mapa, dificuldade, semente,
tempo, estrelas e posição do Cashbot: está pronto para um ranking ou um "desafio do dia" no futuro.
