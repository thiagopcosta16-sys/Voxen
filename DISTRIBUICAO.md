# Distribuir o VOXEN

## O que já está no código

- O app desktop inclui o plugin de atualização do Tauri no Windows.
- Nas versões de produção, o app verifica atualizações ao iniciar. Se houver uma versão nova válida, baixa o pacote assinado, instala e reinicia.
- Em desenvolvimento (`tauri dev`), a verificação fica desligada.

## O que falta para outras pessoas baixarem

1. Criar um repositório remoto público do VOXEN no GitHub e enviar este projeto para ele.
2. Cadastrar o conteúdo da chave privada `C:\Users\Micro\.tauri\voxen-updater.key` como segredo do repositório chamado `TAURI_SIGNING_PRIVATE_KEY`. A senha da chave está vazia. Não enviar o arquivo privado ao Git nem compartilhá-lo.
3. Publicar uma versão: atualizar a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`; criar e enviar uma tag `vX.Y.Z`. O fluxo `.github/workflows/release.yml` compila o instalador, assina o pacote e publica a Release com `latest.json`.
4. Compartilhar o instalador `.exe` da Release. Quem instalá-lo passa a receber versões assinadas automaticamente ao abrir o VOXEN.

O repositório deste espaço ainda não tem um remoto Git configurado e não há conta GitHub conectada. A chave privada já foi criada e está fora do projeto; para publicar de verdade, ainda é necessário ter uma conta/repositório GitHub e salvar a chave como segredo desse repositório.

## Limite atual para uso entre PCs

Distribuir e atualizar o executável não hospeda os dados. O serviço de contas, mensagens e chamadas do projeto ainda usa `127.0.0.1`; cada computador teria um servidor separado. Para as pessoas realmente conversarem entre si, também será preciso hospedar o backend com HTTPS/WSS e banco de dados. O instalador, sozinho, não resolve isso.
