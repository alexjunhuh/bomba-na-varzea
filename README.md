# Bomba na Várzea — protótipo jogável v0.2.3

> Renomeado por decisão do BrasTrend (antes Brasa & Bloco), sem mudar conceito/mecânicas aprovadas.

Hero brawler 3v3 original na várzea do bairro ⚽💣: exploda caixotes, pegue brasas 🔥 e entregue no fogão do seu time.
Identidade: campo de várzea brasileiro, bandeirinhas de festa, caixotes, bomba cartunesca e fogão a lenha como objetivo.
Norte de design: formato provado do Brawl Stars (partida curta, heróis, objetivo claro e
comunicação rápida) + diferencial de labirinto destrutível e bombas estilo Bomberman.
Personagens, arte, mapa e textos são originais.

## Teste em 30 segundos (local/LAN)

Requer apenas **Node.js 18+** (sem instalar pacotes):

```bash
cd bomba-na-varzea
node server.js
```

1. Abra **http://localhost:8077** no PC.
2. Toque em **Jogar com amigos (link)** → **Criar sala**.
3. Toque em **Enviar no WhatsApp** (abre o WhatsApp), **Outros apps** (folha do aparelho) ou copie o link.
4. Quem abrir o link cai direto na sala: confere nome/herói e toca em **Entrar na sala**.
5. Marquem **Estou pronto** (começa sozinho com 2+ humanos prontos) ou o anfitrião toca em
   **Começar partida**. Bots identificados completam até 3v3.

No celular na mesma rede Wi-Fi, troque `localhost` pelo IP do PC:
`http://<IP-do-PC>:8077` (descubra com `ipconfig` no Windows ou `ip a` no Linux/Mac).
O link de convite gerado a partir desse endereço funciona para aparelhos na mesma rede.

Sem servidor, abrir `index.html` direto ainda permite jogar local contra bots, mas sala,
link, chat e online precisam do `server.js`.

## Controles e comunicação

| Ação | PC | Celular |
|---|---|---|
| Mover | WASD ou setas | Joystick flutuante: nasce onde o dedo toca, na metade esquerda |
| Tela cheia | — (PC não entra) | Automática ao entrar na partida (Android/Chrome); botão ⛶ Tela cheia se precisar |
| Plantar bomba | Espaço ou clique | Botão 💣 |
| Habilidade | Shift ou Q (ou clique direito) | Botão ✦ |
| Especial | E ou R | Botão ★ (quando a barra encher) |
| Frases rápidas | Teclas 1–6 ou botão 💬 | Botão 💬 → frase |
| Ping no mapa | 💬 → 📍 Ping + clique, ou tecla G | 💬 → 📍 Ping + toque no mapa |
| Silenciar chat | Tecla M ou 💬 → Silenciar chat | 💬 → Silenciar chat |
| Pausar | Esc ou P | Botão ⏸ |

- **Chat de texto** na sala antes/depois da partida, com nome e cor do time.
- **Frases rápidas** durante a partida: “Vem comigo!”, “Pega a brasa!”,
  “Entrega no fogão!”, “Cuidado com a bomba!”, “Ajuda aqui!” e “Boa!”, além de emotes.
- **Ping contextual** 📍 no mapa para marcar um ponto para o time.
- Limite de tamanho/frequência, filtro básico de palavrões em PT-BR e opção de silenciar
  o chat inteiro ou um jogador específico neste aparelho.
- Bots podem usar frases rápidas ocasionalmente, sem spam.
- **Voz nesta etapa:** façam a chamada do grupo no WhatsApp em paralelo. Voz dentro do jogo
  exige WebRTC, permissões de microfone, moderação e teste separado; o WhatsApp não é
  embutido no jogo e nenhuma conversa é acessada.

## O que tem neste protótipo

- Modo 3v3 **“Acende o Fogão”**, 2min30s, arena 15×11 inteira visível (mesmo campo de visão
  no celular e PC), morte súbita em empate.
- Movimento livre assistido por grade, assistência de esquina, bomba no centro da casa,
  explosão ortogonal com telegrafia, cadeia, dano em quem plantou e sem fogo amigo em aliado.
- **Correção da bomba (v0.2.0):** depois de plantar, o personagem sai andando da casa da bomba em
  qualquer direção livre; a bomba só vira sólida depois que ele sai completamente dela.
- Brasas de caixotes e do centro: carregar (máx. 3, deixa mais lento), derrubar ao apanhar,
  entregar no fogão.
- Power-ups temporários: +1 bomba, +1 alcance, velocidade, escudo, chute de bomba e ímã de
  brasa, com tetos baixos; ao cair, perde parte.
- 4 heróis originais com bomba, habilidade e especial próprios: **Demolidora** (tanque),
  **Corredor** (velocidade), **Engenheira** (controle) e **Suporte** (cura).
- Bots identificados (🤖) que movem, plantam/fogem de bombas, coletam e entregam brasas e
  usam habilidades.
- **Sala compartilhável:** código curto de 6 caracteres, link `?sala=ABC123`, botão
  **Enviar no WhatsApp** (sempre `wa.me`), **Outros apps** (folha nativa quando
  disponível), copiar link/código, lobby 3v3 com humanos/bots, times, heróis, pronto,
  anfitrião e início automático.
- **Joystick flutuante + tela cheia (v0.2.3):** no celular o joystick nasce
  exatamente onde o dedo toca na metade esquerda da tela (base fantasma em
  repouso para descobrir), com origem fixa, zona morta curta, resposta
  analógica e segundo dedo livre para 💣/✦/★ ao mesmo tempo. Ao entrar na
  partida (Entrar na arena / Estou pronto / Começar partida / Jogar de novo)
  o jogo pede tela cheia no aparelho touch e tenta travar em paisagem depois
  de entrar; se o navegador recusar ou você sair manualmente, aparece o
  botão **⛶ Tela cheia** sem insistência automática. No PC nada muda
  (clique continua plantando bomba).
- **Polish v0.2.2:** placas “SEU FOGÃO/FOGÃO DELES” sempre legíveis e conforme seu
  time; comunicação sob demanda no botão 💬, sem apertar os cantos do celular.
- **Feedback do administrador v0.2.2:** celular em pé em faixas reservadas (campo
  sem HUD por cima + dica de girar); convidado escolhe time ao entrar (junto/contra/
  Laranja/Verde, link carrega o time de quem convidou, fallback avisado se cheio);
  bomba é a fonte principal de brasa (central rara e sem empilhar, caixote rende
  mais, telemetria de origem); diagonal contorna quinas sem enroscar.
- **Reconexão básica:** recarregar a página tenta voltar para a mesma sala/personagem;
  enquanto um humano está desconectado, um bot assume temporariamente. Ocultar a
  aba/perder o foco zera o input na hora (cliente avisa o servidor) e o servidor
  zera o vetor de quem ficar ~0,75s sem enviar input — ninguém anda sozinho.
- Servidor autoritativo: clientes enviam só intenções validadas; a mesma simulação
  (`sim.js`) roda no servidor.
- Áudio 100% sintetizado no navegador (sem arquivos externos).

## Para o link funcionar fora da rede local (deploy)

Hoje o link funciona em **localhost/LAN**. Para mandar no WhatsApp e amigos de qualquer
lugar entrarem, falta publicar o servidor num endereço público com **HTTPS**. Isso exige
uma conta de hospedagem (e possivelmente custo/domínio), decisão que depende de aprovação
do BrasTrend. Nenhum servidor público foi publicado nesta etapa.

O pacote já está pronto para hospedagem:

- `PORT` e `HOST` por variáveis de ambiente (`TRUST_PROXY=1` só atrás de proxy confiável;
  `VARZEA_LOG=0` desliga logs JSON sem dados pessoais).
- Health check em `GET /api/health` (e `/healthz`).
- `Dockerfile` (Node 22 Alpine, usuário não-root) e `package.json` (`npm start`).
- Rate limits básicos, validação de intenções, tokens de sessão por jogador (o servidor
  guarda só o hash), salas com expiração e códigos gerados com aleatoriedade criptográfica.
- Limitação atual: as salas ficam **na memória de uma única instância**. Para escalar
  horizontalmente seria preciso estado compartilhado/sessões fixas; para o teste fechado,
  uma instância em São Paulo (menor latência no Brasil) é o caminho recomendado.

Exemplo com Docker:

```bash
docker build -t bomba-na-varzea .
docker run --rm -p 8077:8077 -e PORT=8077 bomba-na-varzea
```

## Estrutura e testes

```
index.html / style.css / game.js   cliente (render, input, áudio, UI, chat)
sim.js                             simulação compartilhada cliente+servidor
server.js                          servidor autoritativo (arquivos + salas + chat)
Dockerfile / package.json          deploy
tests/sim.test.js                  21 testes da simulação (incl. regressão da bomba)
tests/online-check.js              6 clientes: convite, 3v3, chat, reconexão, expiração
tests/browser-check.js             navegador real: fluxo, convite, chat, celular, FPS
tests/touch-check.js               joystick flutuante + fullscreen (CDP, emulação mobile, stub)
manifest.webmanifest               PWA display fullscreen + orientation landscape (onde o navegador suporta)
docs/                              design, arte/UI, netcode, QA, revisão e playtest
evidencias/                        screenshots e vídeo de gameplay
```

```bash
node tests/sim.test.js
node tests/online-check.js
node tests/browser-check.js   # requer puppeteer-core + Chrome headless (CHROME_PATH)
node tests/touch-check.js     # requer Chrome headless (CHROME_PATH) + Node 22+
```

## Limitações honestas desta etapa

- **Sem hospedagem pública ainda:** o link do WhatsApp só abre fora da rede local depois do
  deploy aprovado (acima). Sem contas de jogador, matchmaking público, ranking ou temporadas.
- **Tela cheia no iPhone (Safari):** o Safari do iPhone não permite tela cheia
  de elemento da página, então lá o jogo usa o layout 100dvh/visualViewport
  com safe-area e a dica de virar o celular — sem erro e sem botão morto.
  Adicionar à tela inicial abre o jogo em modo standalone (sem as barras do
  Safari), mas **sem promessa** de tela cheia nem de trava em paisagem: o
  `display: fullscreen` + `orientation: landscape` do manifest vale onde o
  navegador suporta (ex.: Android/Chrome instalado). No Android/Chrome a
  tela cheia entra ao começar a partida; sair manualmente desliga a tela
  cheia automática (fica salva) até tocar no botão ⛶ ou religar em
  Configurações → “Tela cheia automática no celular”.
- **Sem build Android/iOS/Windows nativa ainda:** roda no navegador do PC/celular. Godot 4
  segue como stack recomendada para a versão nativa; `sim.js` foi separado para portar.
- Arte vetorial desenhada por código (legível e coerente, mas não é arte final de loja).
- Chat com filtro básico e silenciar local; moderação completa, denúncia e voz no jogo são
  etapas futuras.
- Balanceamento e diversão validados com bots, testes automatizados e agente playtester —
  a validação final é o playtest humano do BrasTrend com amigos.

## Próximos passos recomendados

1. Playtest do BrasTrend + amigos na mesma rede: bomba, entrada pelo link, chat e diversão.
2. Aprovar hospedagem pública HTTPS (São Paulo) para o link funcionar de qualquer lugar.
3. Ajustar balanceamento/arte a partir do feedback humano.
4. Teste online fechado maior; depois port Godot 4 ou PWA/Capacitor, conforme o aprendizado.
