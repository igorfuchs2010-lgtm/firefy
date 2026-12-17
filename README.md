# Firefy 🔥

Player de música desktop/web (HTML/CSS/JS) com tema visual inspirado em **FIRESTARTER (K/DA)** — e um app Windows pronto (`Firefy.exe`).

## Destaques

### Visual
- Interface escura com vidro/blur, gradientes de fogo, cards e player refinados.
- Fundo com **chamas dançantes em canvas**, brasas, glow e fumaça.
- Respeita `prefers-reduced-motion` (reduz o movimento quando o sistema pede).

### Catálogo online (gratuito e legal)
- **YouTube** (metadados via Data API v3 + reprodução no **player oficial embedado**)
- **Audius** (tendências + busca)
- **Internet Archive** (busca + destaques de áudio musical)
- **Busca unificada** misturando Audius, Internet Archive e **músicas do catálogo do YouTube Music** (quando há chave ou conta Google).
  - No **buscador**, o YouTube entra com **todo o catálogo de música** (categoria Música, só o que o player oficial consegue tocar): os **Art Tracks oficiais** (canal "Artista - Topic", capa do álbum + áudio) aparecem primeiro e, em seguida, os demais **clipes/vídeos musicais**. Título/artista são limpos e o selo é **YouTube Music**. Nos Art Tracks a capa é a do álbum (vem do próprio YouTube); nos **clipes/vídeos**, o Firefy busca a **capa do álbum** no catálogo público do Deezer (sem chave, via JSONP) e substitui a thumbnail do vídeo na lista — com cache local e mantendo a thumbnail como reserva se não encontrar. A consulta ao Deezer ignora parênteses/colchetes, hashtags, aspas, emojis, créditos "ft./feat.", o nome do canal de lyric video anexado ao título e sufixos como "Official Video/Audio" para achar a capa mesmo quando o título do vídeo é longo (ex.: o clipe oficial e os lyric videos de "K/DA - FIRESTARTER" recebem a capa de FIRESTARTER).
  - A busca geral do YouTube costuma esconder os Art Tracks oficiais atrás de clipes/reactions. O Firefy então procura o Art Track oficial (capa do álbum + áudio) e o coloca no topo antes dos clipes:
    - se um canal **"Artista - Topic"** que combina com a busca já aparece nos resultados, o Firefy pesquisa **dentro desse canal** (usando o artista/título canônicos do Deezer quando disponíveis, o que resolve grafias como "popstars" → **POP/STARS**) — ex.: "kda firestarter" mostra **FIRESTARTER — K/DA** antes dos clipes;
    - se nenhum canal Topic aparece nos resultados (ex.: "the weeknd blinding lights", "anitta envolver", "bad bunny titi me pregunto"), o Firefy descobre Artista/Música no catálogo público do **Deezer** (JSONP, sem chave), localiza o canal **"Artista - Topic"** oficial (o ID fica em cache local por artista) e busca a faixa lá dentro.
    - os resultados são ordenados por relevância: Art Track oficial encontrado primeiro; depois Art Tracks e clipes que casam com a busca; faixas de outros artistas do canal Topic não passam na frente de clipes relacionados.
  - A reprodução continua sempre no **player oficial visível** do YouTube — o Firefy **não esconde o vídeo nem separa o áudio**. O player pode ficar em **tamanho pequeno (200×200, tamanho mínimo do YouTube)**, **médio (dock padrão)** ou **tela cheia**; **não é possível** cobrir/esconder o player para tocar só o som (isso viola os termos do YouTube).
  - Cada faixa do YouTube na **Buscar** tem o botão **Ouvir no YouTube Music** (ícone de nota): ele abre `music.youtube.com/watch?v=…` no navegador do sistema, onde a mesma música toca em **áudio com capa, sem clipe**. É o serviço oficial de música do YouTube — nada é escondido, extraído ou bloqueado.
  - A aba **YouTube** permanece inalterada: busca do YouTube comum, vídeos com thumbnail e player grande (salvo se você fixar o mini).

### YouTube (player oficial)
- Aba própria (**YouTube**) na barra lateral.
- **Colar link** (`youtube.com/watch?v=…`, `youtu.be/…`, `shorts`, `live`) toca direto no player oficial — **não precisa de chave**.
- **Busca por texto** usa a *YouTube Data API v3*: título, canal, duração e thumbnail.
- **Sem chave, com a conta Google**: no app desktop, entrar com Google (a mesma conta do login) já libera a busca — o Google autoriza só leitura do YouTube (`youtube.readonly`). O site publicado não tem login Google, então lá a chave é o caminho.
- A chave (quando usada) fica **só no seu dispositivo** (`localStorage`) e nunca é publicada no repositório.
- Cota gratuita do Google: **10.000 unidades/dia** (≈100 buscas por texto/dia); cada busca custa ~101 (busca + detalhes), ~202 quando o app também busca o Art Track oficial dentro de um canal Topic e até ~302 na primeira busca de um artista sem canal Topic nos resultados (localiza o canal no YouTube; o ID fica em cache e as próximas ficam em ~202). O app mostra o gasto estimado do dia e avisa quando está acabando; a cota do Google zera à meia-noite do horário do Pacífico (05:00 em Brasília).
- Controles do Firefy (play/pause, anterior/próxima, barra de progresso, volume) comandam o player do YouTube.
- O vídeo aparece num **dock fixo** acima da barra do player, sempre visível enquanto toca.
- **Tamanhos do player** (botões no topo do dock): **pequeno** (200×200, o menor que o YouTube permite), **médio** (dock padrão de 384px) e **tela cheia** (o player oficial ocupa a tela inteira; **Esc** ou o mesmo botão sai). A escolha de tamanho fica salva — na Busca o padrão é pequeno, na aba YouTube é médio. No app desktop a janela inteira entra em tela cheia junto com o player.
- **Otimizações**: buscas repetidas do YouTube em até 20 minutos usam cache local (economizam cota e são instantâneas); capas de clipes são carregadas sob demanda conforme a rolagem, em fila respeitando o limite do Deezer; animação do fundo e timer de progresso pausam quando não estão visíveis/tocando; fontes e CDNs de imagens têm preconnect.
- **Não existe "só áudio" no YouTube**: esconder o vídeo ou separar o áudio do vídeo viola os termos do YouTube (e é o mesmo caminho da extração ilegal). Para ouvir só o som, use **Audius** ou **Internet Archive** — lá o áudio é a faixa inteira e não tem vídeo.
- **Sem download, sem extração de áudio e sem bloqueio de anúncio**: o Firefy usa o player oficial do YouTube. Anúncio só desaparece com conta **YouTube Premium** logada no navegador.
- Vídeos que o dono não permite incorporar (erro 101/150) são avisados com o link para abrir no YouTube.

### Biblioteca local
- Importação de arquivos de áudio (MP3, WAV, FLAC, M4A, OGG, etc.).
- Persistência no navegador via **IndexedDB** (nada é enviado para servidores).
- Remoção individual e botão para limpar a biblioteca local.

### Modo offline
- Detecta quando você fica sem internet e mostra o aviso **“Modo offline”**.
- Os downloads feitos pelo Firefy são guardados no dispositivo (**IndexedDB**) e aparecem em
  **Biblioteca → Disponível offline**, tocando sem internet.
- No modo offline:
  - a busca online fica pausada com uma mensagem explicativa;
  - o catálogo em alta é substituído por um aviso;
  - músicas locais e baixadas continuam funcionando normalmente.
- Ao voltar a conexão, o app avisa e recarrega o catálogo.

### Login com conta Google
- Um clique em **Continuar com Google** abre o seletor de contas do Google no navegador do sistema — como em qualquer app desktop.
- Login oficial via **OAuth 2.0** (Authorization Code + PKCE). O Firefy **nunca vê sua senha**.
- O app recebe apenas nome, e-mail e foto do perfil; a sessão fica salva no dispositivo.
- Em **Sua conta** dá para trocar de conta (abre o seletor de novo) ou sair.
- No `Firefy.exe`, o servidor local embutido abre o navegador e troca o código pelo token (sem CORS).

#### Configuração única (só na primeira vez)
> O Google exige que cada app tenha o **próprio** Client ID. Isso é uma etapa única de ativação — depois o login fica só no clique + escolha da conta.

1. Abra o [Google Cloud Console](https://console.cloud.google.com/apis/credentials) e crie um projeto.
2. Configure a tela de consentimento (tipo **Externo**; em modo de teste, adicione seu e-mail como usuário de teste).
3. Crie uma credencial **OAuth client ID** do tipo **Aplicativo para desktop** (não precisa cadastrar redirecionamento).
4. Baixe o **JSON** da credencial e importe no app (**Sua conta → Importar google-client.json**), ou cole o **Client ID** e o **Client Secret**.
5. Pronto: clique em **Continuar com Google** e escolha a conta.

> Alternativa: um cliente do tipo **Aplicativo da Web** também funciona — aí cadastre `http://localhost:47821` em **Origens JavaScript autorizadas** e `http://localhost:47821/oauth2callback` em **URIs de redirecionamento autorizados**.

##### Já deixar o app pronto para qualquer pessoa
Coloque o JSON da credencial ao lado do `Firefy.exe` com o nome **`google-client.json`**. O app lê o arquivo sozinho e a tela de ativação nunca aparece — todo mundo só clica e escolhe a conta. Use `google-client.example.json` como modelo.

> O login é feito no navegador do sistema e o Firefy espera a confirmação. O servidor local embutido está ativo enquanto o `Firefy.exe` está aberto.
> Mantenha o `google-client.json` privado: ele contém o Client Secret da sua credencial. Não publique esse arquivo.

### Tela de boas-vindas (primeiro uso)
- Na primeira vez que o app é aberto, aparece uma **tela de login em tela cheia**.
- **Continuar com Google** vai direto ao seletor de contas.
- Abaixo, de forma discreta, existe **Entrar como visitante** para usar o app sem conta.
- A escolha fica salva: quem já entrou ou escolheu visitante **não vê a tela de novo**.
- Depois dá para entrar quando quiser em **Sua conta** (canto superior direito).

## Como rodar (site)
1. Abra a pasta `firefy`.
2. Dê duplo clique em `index.html` **ou** (recomendado, para login Google) execute o `Firefy.exe`, que serve a mesma interface em `http://localhost:47821`.
3. Para o catálogo online, é necessário conexão com a internet.

> Abrindo direto por `file://`, o Google bloqueia o redirecionamento do login. Use o `.exe` ou sirva a pasta na porta `47821`.

### Versão web publicada (GitHub Pages)
- O site está no ar em **https://igorfuchs2010-lgtm.github.io/firefy/**.
- Na web o Firefy abre em **modo visitante**: a tela inicial mostra **Continuar como visitante** em destaque.
- O **login Google é exclusivo do app desktop** (`Firefy.exe`), porque depende do servidor local que troca o código OAuth com segurança. Na versão web o botão do Google fica oculto, com aviso explicando isso.
- Biblioteca local, curtidas e downloads continuam funcionando e ficam salvos **só no navegador** (IndexedDB/localStorage).
- Catálogo e reprodução online (Audius/Internet Archive) funcionam normalmente na web.
- **Player do YouTube** funciona na web (cola link direto, ou busca direto: a chave restrita do app já vai junto com o site).

### Busca do YouTube já vem conectada (`yt-key.public.json`)
- O site e o app levam a chave pública do app em **`yt-key.public.json`** (`{ "key": "AIza…" }`), então **no primeiro acesso a busca do YouTube já funciona** — ninguém precisa entrar com Google nem colar chave.
- Essa chave **não é secreta**: ela aparece no código-fonte do site, como em qualquer app web que usa APIs do Google. O que protege a cota é a **restrição no Google Cloud**: somente **YouTube Data API v3** + referenciadores HTTP do site (`https://igorfuchs2010-lgtm.github.io/*`, `http://localhost:47821/*`, `http://localhost.:47821/*`).
- Prioridade: chave que a pessoa salvou no dispositivo > `yt-key.local.json` (desktop) > `yt-key.public.json` (automática).
- No botão **Remover** (aba YouTube → Chave da API), a busca automática fica desligada só naquele dispositivo (`firefy_yt_local_off`), e a pessoa pode colar outra chave se quiser.
- Para trocar a chave do app, é só editar `yt-key.public.json` no repositório.

### Como pegar a chave da YouTube Data API (para uma chave própria)
> No **app desktop** você pode pular esta parte: basta entrar com Google. A chave própria só é necessária para quem quiser usar outra cota, outra chave ou trocar a chave do app.

1. Abra <https://console.cloud.google.com/apis/library/youtube.googleapis.com> e crie/selecione um projeto.
2. Ative a **YouTube Data API v3**.
3. Vá em **Credenciais → Criar credenciais → Chave de API** e copie a chave (`AIza…`).
4. No Firefy: aba **YouTube → Chave da API**, cole e salve.

> A cota gratuita é de **10.000 unidades/dia** por projeto (≈100 chamadas de busca/dia). Cada busca por texto custa ~101 unidades; ~202 quando o app também busca o Art Track oficial dentro de um canal Topic; até ~302 na primeira busca de um artista que precisa localizar o canal Topic oficial (depois o ID do canal fica em cache e cai para ~202). Tocar por link custa 1 unidade (ou nada, sem chave). A cota zera à meia-noite do horário do Pacífico (05:00 em Brasília).

### Chave local do app desktop (`yt-key.local.json`)

Para o `Firefy.exe` já abrir com a busca do YouTube funcionando, coloque um arquivo `yt-key.local.json` na pasta do app (ao lado do `index.html`):

```json
{ "key": "AIza…sua-chave…" }
```

- O app lê esse arquivo **só quando roda em `localhost`** (app desktop) e só se você não tiver removido a chave no botão **Remover**.
- O arquivo está no `.gitignore` (`yt-key.local.json` / `*.local.json`) e **nunca vai para o repositório nem para o site publicado**; ele só sobrescreve a chave pública no desktop.
- No site publicado (GitHub Pages) existe apenas a chave pública `yt-key.public.json`, usada automaticamente.

### Restringir a chave (recomendado)

A chave vai na URL de cada chamada, então ela nunca é "secreta" de verdade — o que protege sua cota é a **restrição**. Faça em 1 minuto:

1. **console.cloud.google.com → APIs e serviços → Credenciais** → clique na sua chave.
2. Em **Restrições de aplicativo**, escolha **Referenciadores HTTP (sites)** e adicione:
   - `https://igorfuchs2010-lgtm.github.io/*` (site publicado)
   - `http://localhost:47821/*` (app desktop / teste local)
   - `http://localhost.:47821/*` (modo de teste do gate)
3. Em **Restrições de API**, escolha **Restringir chave** → marque só **YouTube Data API v3**.
4. **Salvar**. Pode levar alguns minutos para valer.

Com isso, a chave só funciona vindas desses endereços: se alguém copiar do seu `localStorage`, o Google recusa em qualquer outro site. Cota estourada? O Firefy avisa, e você continua tocando **colando link** (sem chave, sem gastar busca).

> Se depois aparecer `API_KEY_HTTP_REFERRER_BLOCKED` (ou "chave inválida"), confira se o endereço exato do site está na lista — inclusive `localhost` se você roda o `Firefy.exe`.

### Busca com a conta Google (sem chave, só no app desktop)

- O login Google agora pede também o escopo `https://www.googleapis.com/auth/youtube.readonly` (apenas leitura do YouTube).
- Se o Google recusar com “app não verificado / acesso bloqueado”: no Google Cloud → **Tela de consentimento OAuth**, adicione esse escopo e inclua sua conta em **Usuários de teste** (ou publique o app).
- O token dura ~1h. Quando vence, o Firefy avisa e é só clicar em **Entrar com Google** outra vez.
- A cota continua sendo do **seu projeto** (10.000/dia): o token substitui a chave, não aumenta a cota.

## Rodando em segundo plano (bandeja do sistema)
- Fechar a janela (**X**, **Alt+F4**) ou **minimizar** não encerra o Firefy: ele continua tocando e fica no **ícone da bandeja** (perto do relógio).
- Clique com o botão direito no ícone para **Abrir Firefy** ou **Sair**; duplo clique também reabre.
- Abrir o atalho `Firefy.exe` de novo enquanto ele está rodando apenas **restaura a janela** (instância única) — não abre um segundo app.
- Na primeira vez que vai para a bandeja, aparece um balão avisando que a música continua.
- O servidor local (`http://localhost:47821`) segue ativo enquanto o app estiver na bandeja.

## Como rodar (app Windows / .exe)
- Execute `Firefy.exe` na pasta `firefy`.
- Requer o **Microsoft Edge WebView2 Runtime** (já presente na maioria dos PCs com Windows/Edge). Se faltar, o app avisa e oferece o link de instalação.
- Mantenha `Firefy.exe` junto de `index.html`, `styles.css`, `app.js`, `auth.js`, `firefy.ico`, do `google-client.json` (credencial do Google) e das DLLs do WebView2.
- O ícone do app (chama do Firefy) já está embutido no executável e também aparece na janela.

### Recompilar o .exe (opcional)
Requisitos: Windows com .NET Framework 4.x (`csc.exe`) e as DLLs do WebView2 na pasta `host/`.

```powershell
& "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe" `
  /nologo /target:winexe /platform:x64 /optimize+ `
  /win32icon:"firefy.ico" /out:"Firefy.exe" `
  /r:"host\Microsoft.Web.WebView2.Core.dll" `
  /r:"host\Microsoft.Web.WebView2.WinForms.dll" `
  /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll `
  "host\Program.cs"
```

A pasta `build/` contém os scripts usados para gerar o ícone (`make-icon.ps1`, `icon-preview.png`).

### Publicar o site no GitHub Pages (grátis)
1. Crie um repositório **público** (ex.: `firefy`) na sua conta do GitHub.
2. Envie **apenas os arquivos do site**: `index.html`, `styles.css`, `app.js`, `auth.js`, `firefy.ico`, `README.md`, `google-client.example.json` e o `.gitignore`.
   - **Nunca envie** `google-client.json` (contém o Client Secret), `Firefy.exe`, DLLs, `host/` ou `build/` — o `.gitignore` já bloqueia esses arquivos.
3. No repositório: **Settings → Pages → Source: Deploy from a branch → Branch: `main` / `/ (root)` → Save**.
4. Em alguns minutos o site fica em `https://SEU-USUARIO.github.io/firefy/`.

Repositório oficial deste projeto: <https://github.com/igorfuchs2010-lgtm/firefy>

## Estrutura
```
firefy/
  index.html              interface
  styles.css              tema e layout
  app.js                  catálogo (YouTube/Audius/Archive), player, biblioteca, offline e chamas
  auth.js                 login Google (um clique), gate de boas-vindas e modo web visitante
  google-client.example.json  modelo do JSON de credenciais do Google
  Firefy.exe              app Windows (WebView2 + bandeja do sistema)
  firefy.ico              ícone do app
  host/                   código-fonte C# do host + DLLs do WebView2
  build/                  scripts auxiliares (ícone)
  .gitignore              impede publicar credenciais e binários
```

## Nota legal / limites
- Projeto independente, **não afiliado** ao Spotify, YouTube, Google, Riot Games ou K/DA.
- **Não** acessa nem reproduz conteúdo protegido por DRM do Spotify.
- Usa apenas catálogos públicos/gratuitos (Audius e Internet Archive) e arquivos do próprio usuário.
- **YouTube**: metadados pela API oficial e reprodução pelo **player oficial embedado** (IFrame Player API). O Firefy não baixa, não extrai o áudio, não remove anúncios e não contorna restrições do YouTube; vídeos com incorporação bloqueada mostram aviso.
- Downloads e cópias offline dependem da permissão/licença/disponibilidade da fonte da faixa.
