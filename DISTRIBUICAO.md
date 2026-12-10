# Distribuir o VOXEN

## O que já está no código

- O app desktop inclui o plugin de atualização do Tauri no Windows.
- Nas versões de produção, o app verifica atualizações ao iniciar. Se houver uma versão nova válida, baixa o pacote assinado, instala e reinicia.
- Em desenvolvimento (`tauri dev`), a verificação fica desligada.

## Download sem conta GitHub

- O código-fonte fica no repositório privado [thiagopcosta16-sys/Voxen](https://github.com/thiagopcosta16-sys/Voxen).
- Os instaladores e manifests assinados ficam no repositório público separado [thiagopcosta16-sys/Voxen-Downloads](https://github.com/thiagopcosta16-sys/Voxen-Downloads). Ele não recebe o código-fonte.
- Link de download da versão mais recente: <https://github.com/thiagopcosta16-sys/Voxen-Downloads/releases/latest>.
- Não é necessário ter GitHub para baixar pelo link. O link é público: qualquer pessoa que o receber pode baixar ou repassá-lo; não há controle de identidade de quem acessa.
- O app instalado consulta o manifesto desse repositório e instala atualizações assinadas ao iniciar.

## Configuração única que falta

1. A chave do atualizador já foi salva no repositório privado como `TAURI_SIGNING_PRIVATE_KEY`. Ela assina as atualizações; não enviar essa chave ao Git nem aos amigos.
2. Criar um token de acesso pessoal de granularidade fina no GitHub, limitado ao repositório `Voxen-Downloads`, com `Contents: Read and write`. Salvar o token no repositório privado `Voxen` como segredo `VOXEN_DOWNLOADS_TOKEN`. Ele permite ao fluxo do repositório privado publicar somente instaladores e manifests no repositório público de downloads.
3. Para publicar, atualizar a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`, criar e enviar uma tag `vX.Y.Z`. `.github/workflows/release.yml` fará o build e publicará a Release.

O link acima só terá um instalador depois da primeira publicação bem-sucedida.

## Limite atual para uso entre PCs

Distribuir e atualizar o executável não hospeda os dados. O serviço de contas, mensagens e chamadas do projeto ainda usa `127.0.0.1`; cada computador teria um servidor separado. Para as pessoas realmente conversarem entre si, também será preciso hospedar o backend com HTTPS/WSS e banco de dados. O instalador, sozinho, não resolve isso.
