# VOXEN

VOXEN é um app desktop para comunidades e conversas. Salas de voz são parte central do MVP.

## Estado atual

A interface existente é um protótipo local sem contatos ou comunidades de demonstração. Comunidades e canais podem ser criados e personalizados, incluindo nome e imagem. O perfil local aceita apelido, @, data de nascimento privada, bio, foto e apelido por comunidade. Esses dados ficam somente neste PC. A área de PV permanece vazia até haver contas e contatos reais; mensagens ainda não são sincronizadas ou entregues entre PCs. A sinalização local e o app usam WebRTC para áudio e compartilhamento de tela entre participantes na mesma máquina, com códigos de convite, seleção e troca de microfone ao vivo e teste manual de nível do microfone. O compartilhamento oferece modo automático ou ajustes de resolução até 1440p/2K e 30–60 FPS, com preferência salva no PC. Pessoas entram nas salas silenciadas e só pedem acesso ao microfone ao escolher ativá-lo. O áudio e o compartilhamento ainda precisam ser validados com duas janelas. Acesso pela internet, contas e hospedagem ainda não estão prontos.

## Abrir o protótipo no navegador

Abra `src/index.html` em um navegador no PC.

## Rodar como app desktop no Windows

O projeto agora tem a estrutura inicial do Tauri v2. Para compilar no Windows, instale Node.js com npm, Rust com o alvo MSVC e Microsoft C++ Build Tools com “Desktop development with C++”. WebView2 é usado para renderizar a interface e já vem no Windows 11; no Windows 10, consulte os requisitos oficiais do Tauri.

Com essas dependências instaladas, rode o script de desenvolvimento no PowerShell:

```powershell
.\scripts\dev.ps1
```

Para gerar o instalador Windows:

```powershell
.\scripts\dev.ps1 -Build
```

## Distribuição e atualizações

O VOXEN tem atualização automática assinada no Windows. O código permanece privado no repositório [thiagopcosta16-sys/Voxen](https://github.com/thiagopcosta16-sys/Voxen); apenas instaladores e manifests de atualização são publicados no repositório público [Voxen-Downloads](https://github.com/thiagopcosta16-sys/Voxen-Downloads). Baixar não exige conta GitHub. O link público pode ser repassado por qualquer pessoa que o receba.

O link para baixar a versão mais recente é <https://github.com/thiagopcosta16-sys/Voxen-Downloads/releases/latest>. Ainda não haverá um instalador até a primeira publicação bem-sucedida. Veja [DISTRIBUICAO.md](DISTRIBUICAO.md) para concluir a configuração de publicação.

Mesmo depois da distribuição do instalador, conversas e chamadas entre PCs não estarão prontas: o servidor de contas e sinalização atual só funciona localmente. A hospedagem desse serviço é uma etapa separada.

## Estrutura

- `src/` — interface HTML, CSS e JavaScript.
- `src-tauri/` — configuração e código Rust da janela desktop.
- `src/assets/` — logo e recursos visuais da interface.
- `scripts/dev.ps1` — configura as ferramentas e inicia ou compila o app.
- `server/signaling.js` — sinalização WebSocket local, usada durante o desenvolvimento.
- `server/README.md` — rotas locais e requisitos antes de pensar em hospedagem.
- `src/voice-room.js` — captura de microfone/tela e conexões WebRTC entre participantes.
- `PLANO-VOXEN.md` — etapas e escopo do MVP.

## Próxima etapa técnica

Validar uma chamada com duas janelas, incluindo teste de microfone, silêncio, dispositivos de áudio, bots de teste e saída da sala. O servidor atual só escuta em `127.0.0.1`, limita a sala de demonstração a quatro pessoas reais e não oferece autorização de salas.
