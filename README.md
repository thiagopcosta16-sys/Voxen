# VOXEN

VOXEN é um app desktop para comunidades e conversas. Salas de voz são parte central do MVP.

## Estado atual

A interface tem suporte a contas, amizades e mensagens privadas por uma API. Para desenvolvimento, a configuração padrão ainda usa `127.0.0.1`. Uma primeira versão de backend Cloudflare foi adicionada em [server/cloudflare](server/cloudflare/README.md). No build configurado para Cloudflare, comunidades, canais e novas mensagens de texto sincronizam; os históricos locais anteriores não são migrados automaticamente. Chamadas usam WebRTC e tentam conexão direta via STUN; sem TURN, algumas redes restritivas podem impedir áudio e vídeo. Pessoas entram silenciadas; o app também permite selecionar microfone e compartilhar tela.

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

O link para baixar a versão mais recente é <https://github.com/thiagopcosta16-sys/Voxen-Downloads/releases/latest>. A versão 0.1.0 já está publicada; veja [DISTRIBUICAO.md](DISTRIBUICAO.md) para habilitar a publicação automática das próximas versões.

O instalador já distribuído continua apontando para o serviço local. Para um beta compartilhado sem Cloudflare, veja [server/RENDER-NEON.md](server/RENDER-NEON.md): Render hospeda a API e Neon guarda os dados. Depois de publicar o servidor, defina `VOXEN_SERVER_BASE_URL` nas variáveis de Actions e gere um novo instalador. O worker opcional da Cloudflare continua documentado em [server/cloudflare/README.md](server/cloudflare/README.md).

## Estrutura

- `src/` — interface HTML, CSS e JavaScript.
- `src-tauri/` — configuração e código Rust da janela desktop.
- `src/assets/` — logo e recursos visuais da interface.
- `scripts/dev.ps1` — configura as ferramentas e inicia ou compila o app.
- `server/signaling.js` — sinalização WebSocket local, usada durante o desenvolvimento.
- `server/README.md` — serviço local de desenvolvimento.
- `server/cloudflare/` — backend compartilhado preparado para implantação na Cloudflare.
- `src/voice-room.js` — captura de microfone/tela e conexões WebRTC entre participantes.
- `PLANO-VOXEN.md` — etapas e escopo do MVP.

## Próxima etapa técnica

Concluir a implantação Cloudflare, compilar uma versão conectada ao serviço e migrar a persistência de comunidades/canais para a nuvem.
