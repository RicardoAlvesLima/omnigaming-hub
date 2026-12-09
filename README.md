# OmniGaming Hub

Launcher de PC feito para a TV e para o controle: junta seus jogos num só lugar
e deixa você navegar e jogar sem tocar no teclado. Software livre, licença GPLv3.

> Estado: **protótipo para Windows e Linux**. Mac vem depois.

## O que já funciona

- **Conector Steam**: lê os jogos instalados em todas as bibliotecas da Steam,
  com último acesso, tempo jogado, tamanho e capas (do cache local da Steam, ou
  do CDN quando não há cópia local). Não precisa de login nem chave de API.
- **Login por QR code** (experimental): na aba Biblioteca, primeiro cartão da linha Steam →
  *Entrar com QR code* → leia com o app Steam do celular e confirme. Não digita senha no Hub;
  só um token de sessão fica em `steam-login.json` (permissão 0600), e *Sair da conta* apaga.
  Usa o fluxo de login por QR da Steam, que não é documentado oficialmente e ainda não foi
  testado contra a Steam real; se falhar, a mensagem mostra o código de erro. A chave de API
  abaixo continua funcionando como alternativa.
- **Biblioteca completa da Steam** (opcional): com uma chave gratuita da Steam Web API,
  aparecem também os jogos da conta que não estão instalados, com o botão *Instalar*.
  O SteamID é detectado do cliente Steam; a chave fica só no PC (`steam.json` na pasta de
  configuração do Hub) e a lista fica em cache para funcionar offline.
- **Instalar pelo Hub**: nos jogos não instalados, *Instalar* pede o download à Steam
  (iniciada em segundo plano, `-silent`) e o Hub mostra o progresso no cartão, lendo o
  `appmanifest` da Steam. Com a conta conectada por QR, o Hub pergunta **em qual pasta de
  biblioteca instalar** e baixa pelo **SteamCMD** (baixado sozinho para a pasta de
  configuração do Hub), sem o seletor da Steam. O SteamCMD tem login próprio: na primeira
  instalação digite a senha da Steam no Hub (ela não é guardada) e aprove no app do celular;
  depois o SteamCMD lembra o login. Em Linux de 64 bits o SteamCMD pode precisar das libs
  de 32 bits (`lib32gcc-s1` no Debian/Ubuntu). *Deixar a Steam perguntar* usa o caminho antigo
  (`steam://install`). Experimental: não foi testado contra a Steam real.
- **Atalhos manuais**: adicione qualquer executável (jogo sem loja, emulador,
  jogo antigo). Ficam em `%APPDATA%\io.github.ricardoalveslima.omnigaminghub\shortcuts.json`.
- **Interface Vitrine** com navegação por controle (Xbox, DualSense, genéricos)
  e teclado.
- **Temas que mudam o layout**, não só as cores. Quatro temas de exemplo:
  - *Vitrine*: destaque + prateleiras de cartões largos, fundo animado;
  - *Pôster*: sem destaque, capas verticais, arte do jogo desfocada no fundo;
  - *Cinema*: arte ocupando a tela toda, uma prateleira, partículas;
  - *Alto contraste*: sem animações, contraste máximo.
- **Criar o próprio estilo** (Ajustes → Aparência → Criar meu estilo): um assistente em 5 passos
  (ponto de partida, layout, cores, movimento, salvar) com pré-visualização, e um **Ajuste avançado**
  com todas as opções (formato e tamanho dos cartões, destaque, cantos, letras, efeito de foco, fundo,
  velocidade). Tudo funciona só com o controle. O estilo vira um tema JSON salvo nas configurações;
  "Copiar tema (JSON)" exporta para compartilhar.

## Controles no Hub

O Hub tem quatro destinos na barra de cima: **Início**, **Biblioteca**, **Downloads** e **Ajustes**
(contas e lojas, controles, aparência, instalação e sobre). Cada jogo tem uma página própria, e a
primeira execução guia a conexão das lojas, o controle e o tema.

| Ação | Controle | Teclado |
|---|---|---|
| Navegar | D-pad ou analógico esquerdo | Setas |
| Confirmar / jogar / abrir | A / ✕ | Enter |
| Voltar | B / ○ | Esc |
| Detalhes (Início) ou favoritar (Biblioteca e jogo) | Y / △ | Y |
| Ordenar (Biblioteca) ou mais opções (jogo) | X / □ | X ou C |
| Trocar de destino | LB / RB | Q / E |
| Ajustes | Menu / Options | T ou M |
| Recarregar biblioteca | View / Create | Tab |

## Controles nos jogos

O Hub tem um serviço de controles (SDL3) que continua rodando com o jogo aberto.
Cada jogo pode ter um perfil, escolhido na **página do jogo > Controle neste jogo**:

| Perfil | O que faz |
|---|---|
| Desligado | O jogo recebe o controle como ele é |
| Controle Xbox virtual | Cria um controle de Xbox 360 que repete o seu (DualSense, Switch, genéricos). Para jogos que só aceitam XInput |
| Teclado e mouse: tiro | Analógico esquerdo = WASD, direito = mouse, gatilhos = cliques |
| Teclado e mouse: aponte e clique | Analógico = mouse, A = clique, B = botão direito, analógico direito = rolagem |
| Teclado: plataforma 2D | Direcional e analógico = setas, A = espaço |

Durante o jogo, **segure o botão Xbox/PS** (ou Back + Start por 1 segundo) para voltar ao Hub.
A tela **Controles** (botão X) mostra os controles conectados, se os drivers estão
disponíveis e um teste ao vivo de botões e analógicos.

O que cada sistema precisa:

- **Windows:** o controle virtual usa o [ViGEmBus](https://github.com/nefarius/ViGEmBus/releases)
  (instale uma vez). Teclado e mouse funcionam sem nada extra.
- **Linux:** usa o uinput. Os pacotes .deb e .rpm instalam uma regra udev que libera
  o acesso para o usuário logado (pode precisar sair e entrar de novo). Com o AppImage,
  copie `packaging/linux/60-omnigaming-hub.rules` para `/etc/udev/rules.d/` e rode
  `sudo udevadm control --reload && sudo udevadm trigger` e `sudo modprobe uinput`.

Limitações conhecidas desta versão: o controle original continua visível para o jogo
(em jogos que aceitam os dois, os comandos podem duplicar; a integração com HidHide vem
depois), a vibração ainda não é repassada, e jogos com anti-cheat podem recusar entrada virtual.

## Rodar no Windows

Pré-requisitos (uma vez só):

1. [Rust](https://rustup.rs) (toolchain `stable-msvc`)
2. [Node.js 22](https://nodejs.org)
3. *Microsoft C++ Build Tools* com "Desenvolvimento para desktop com C++"
4. WebView2 (já vem no Windows 10/11 atualizados)

Depois:

```powershell
git clone https://github.com/RicardoAlvesLima/omnigaming-hub
cd omnigaming-hub
npm install
npm run app            # modo dev: abre o app e recarrega sozinho
```

## Ciclo rápido de teste

| Quero testar... | Comando | Tempo |
|---|---|---|
| Só visual (temas, layout, navegação) | `npm run dev` e abrir `http://localhost:1420` no navegador | instantâneo, com jogos de demonstração |
| O app de verdade, mexendo no código | `npm run app` | 1ª vez ~5 min; depois a interface recarrega na hora e mudanças em Rust recompilam em ~2 s |
| Um executável para levar a outro PC | `npm run app:rapido` | gera `target/debug/omnigaming-hub(.exe)` sem instalador |
| Instaladores finais | `npm run tauri build`, ou no GitHub: aba *Actions* > *Instaladores* > *Run workflow* | 10 a 15 min |

No GitHub, cada push roda só os testes (~2 min). Os instaladores saem no workflow
*Instaladores*: dispare à mão (escolhendo Windows, Linux ou ambos; o AppImage é
opcional porque é o mais lento) ou crie uma tag `v0.x.y`. Os pacotes ficam nos artefatos
`omnigaming-hub-windows` (.exe e .msi) e `omnigaming-hub-linux` (.deb, .rpm e AppImage).

## Rodar no Linux

Instale o pacote do artefato `omnigaming-hub-linux`:

```bash
sudo apt install ./omnigaming-hub_*.deb        # Debian, Ubuntu, Mint, Pop!_OS
sudo dnf install ./omnigaming-hub-*.rpm        # Fedora, Nobara
chmod +x OmniGaming*.AppImage && ./OmniGaming*.AppImage   # qualquer distro
```

A Steam é encontrada nas instalações nativa, Debian, Flatpak e Snap.

Para compilar e rodar no Linux (`npm run app`):

1. Pacotes do sistema:

   ```bash
   # Ubuntu, Debian, Mint, Pop!_OS
   sudo apt install build-essential curl file pkg-config cmake \
     libwebkit2gtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev libudev-dev

   # Fedora, Nobara
   sudo dnf install gcc gcc-c++ make curl file pkgconf-pkg-config cmake \
     webkit2gtk4.1-devel openssl-devel libxdo-devel libappindicator-gtk3-devel librsvg2-devel systemd-devel

   # Arch, Manjaro, CachyOS
   sudo pacman -S --needed base-devel curl file pkgconf cmake webkit2gtk-4.1 openssl xdotool libappindicator-gtk3 librsvg systemd-libs
   ```

2. Rust: `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh` e abra um terminal novo.
3. Node.js 22 ou mais novo (pelo [nvm](https://github.com/nvm-sh/nvm) ou pelo gerenciador da distro): `node -v`.
4. Na pasta do projeto:

   ```bash
   npm install
   npm run app
   ```

A primeira vez demora uns 5 minutos (compila o Tauri e a SDL3). Depois é rápido.
Para os controles virtuais funcionarem rodando pelo código, libere o uinput uma vez:

```bash
sudo cp packaging/linux/60-omnigaming-hub.rules /etc/udev/rules.d/
sudo udevadm control --reload && sudo udevadm trigger
sudo modprobe uinput
```

## Estrutura

```
crates/hub-core/     núcleo em Rust, sem janela: modelo, conectores, lançamento (com testes)
crates/hub-input/    serviço de controles: SDL3, perfis, XInput virtual, teclado/mouse (com testes)
  src/connectors/    steam.rs, shortcuts.rs — um arquivo por integração
src-tauri/           app Tauri 2: comandos que a interface chama
src/                 interface (TypeScript + CSS, sem framework)
  themes/*.json      temas: cores, blocos, prateleiras, abas e animações
```

### Adicionar uma integração nova

1. Crie `crates/hub-core/src/connectors/<loja>.rs` implementando o trait `Connector`
   (`id`, `label`, `scan`).
2. Registre em `Library::with_defaults`.
3. Se a loja abre jogos por URI (ex.: `com.epicgames.launcher://`), libere o esquema
   em `launch.rs`.

### Criar um tema

Copie um arquivo de `src/themes/`, mude o `id` e registre em `src/theme.ts`. Dá para trocar:

- `layout.blocks`: quais blocos aparecem e em que ordem (`header`, `hero`, `shelves`, `footer`);
- `layout.shelves.card`: `landscape` ou `portrait`, largura e espaçamento;
- `tabs`: abas e prateleiras, cada uma com uma fonte (`recent`, `installed`, `all`,
  `notInstalled`, `connector:steam`, `connector:shortcut`);
- `animation.focus`: `scale`, `lift` ou `glow`;
- `animation.background`: `none`, `drift`, `particles` ou `art-blur`.

## Próximos passos

- Esconder o controle original (HidHide no Windows, captura exclusiva no Linux) e repassar vibração.
- Editor de mapeamento na TV (aperta o botão, depois a tecla) e camadas.
- Importar temas `.json` de outras pessoas, renomear estilos e editor por blocos (reordenar prateleiras).
- Teclado virtual para digitar com o controle.

## Licença

GPL-3.0-or-later. Veja [LICENSE](LICENSE).
