# Distribuir o VOXEN

## O que já está no código

- O app desktop inclui o plugin de atualização do Tauri no Windows.
- Nas versões de produção, o app verifica atualizações ao iniciar. Se houver uma versão nova válida, baixa o pacote assinado, instala e reinicia.
- Em desenvolvimento (`tauri dev`), a verificação fica desligada.

## Download sem conta GitHub

- O código-fonte fica no repositório privado [thiagopcosta16-sys/Voxen](https://github.com/thiagopcosta16-sys/Voxen).
- Os instaladores e manifests assinados ficam no repositório público separado [thiagopcosta16-sys/Voxen-Downloads](https://github.com/thiagopcosta16-sys/Voxen-Downloads). Ele não recebe o código-fonte.
- A versão 0.1.0 já foi publicada. Link de download da versão mais recente: <https://github.com/thiagopcosta16-sys/Voxen-Downloads/releases/latest>.
- Link direto do instalador Windows 0.1.0: <https://github.com/thiagopcosta16-sys/Voxen-Downloads/releases/latest/download/VOXEN_0.1.0_x64-setup.exe>.
- Não é necessário ter GitHub para baixar pelo link. O link é público: qualquer pessoa que o receber pode baixar ou repassá-lo; não há controle de identidade de quem acessa.
- O app instalado consulta o manifesto desse repositório e instala atualizações assinadas ao iniciar.

## Automação das próximas versões

1. A chave do atualizador já foi salva no repositório privado como `TAURI_SIGNING_PRIVATE_KEY`. Ela assina as atualizações; não enviar essa chave ao Git nem aos amigos.
2. Criar um token de acesso pessoal de granularidade fina no GitHub, limitado ao repositório `Voxen-Downloads`, com `Contents: Read and write`. Salvar o token no repositório privado `Voxen` como segredo `VOXEN_DOWNLOADS_TOKEN`. Ele permite ao fluxo do repositório privado publicar somente instaladores e manifests no repositório público de downloads.
3. Depois de cadastrar o token, atualizar a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`, criar e enviar uma tag `vX.Y.Z`. `.github/workflows/release.yml` fará o build e publicará a Release. A versão 0.1.0 foi compilada e enviada manualmente.

O app instalado verifica atualizações assinadas ao iniciar. Enquanto o token não for cadastrado, novas versões precisam ser compiladas e publicadas manualmente.

## Backend compartilhado em preparação

O projeto agora tem um Worker Cloudflare com banco D1 para cadastro/login, perfil básico, amizades, PV, comunidades, canais, mensagens e sinalização WebSocket das chamadas. O backend ainda não está publicado na conta Cloudflare e o instalador já distribuído continua apontando para `127.0.0.1`.

Para ativar o backend compartilhado, siga [server/cloudflare/README.md](server/cloudflare/README.md), configure `VOXEN_SERVER_BASE_URL` nas variáveis do repositório privado e publique um novo instalador. Históricos de mensagens locais anteriores não migram automaticamente. A mídia de voz continua WebRTC entre os participantes, com TURN opcional para redes que bloqueiam a ligação direta.
