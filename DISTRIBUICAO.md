# Distribuir o VOXEN

## O que já está no código

- O app desktop inclui o plugin de atualização do Tauri no Windows.
- Nas versões de produção, o app verifica atualizações ao iniciar. Se houver uma versão nova válida, baixa o pacote assinado, instala e reinicia.
- Em desenvolvimento (`tauri dev`), a verificação fica desligada.

## O que falta para outras pessoas baixarem

1. O repositório privado [thiagopcosta16-sys/Voxen](https://github.com/thiagopcosta16-sys/Voxen) já foi criado e o código enviado.
2. Cadastrar o conteúdo da chave privada `C:\Users\Micro\.tauri\voxen-updater.key` como segredo do repositório chamado `TAURI_SIGNING_PRIVATE_KEY`. A senha da chave está vazia. Não enviar o arquivo privado ao Git nem compartilhá-lo.
3. Publicar uma versão: atualizar a versão em `package.json`, `src-tauri/tauri.conf.json` e `src-tauri/Cargo.toml`; criar e enviar uma tag `vX.Y.Z`. O fluxo `.github/workflows/release.yml` compila o instalador, assina o pacote e publica a Release com `latest.json`.
4. Para baixar uma Release privada, cada amigo precisa de conta GitHub e ser adicionado como colaborador do repositório. Compartilhe então o link da Release. Quem instalar o app recebe versões assinadas automaticamente ao abrir o VOXEN.

A chave privada do atualizador foi criada fora do projeto e ainda precisa ser salva como segredo do repositório para o fluxo de publicação assinar as versões.

## Limite atual para uso entre PCs

Distribuir e atualizar o executável não hospeda os dados. O serviço de contas, mensagens e chamadas do projeto ainda usa `127.0.0.1`; cada computador teria um servidor separado. Para as pessoas realmente conversarem entre si, também será preciso hospedar o backend com HTTPS/WSS e banco de dados. O instalador, sozinho, não resolve isso.
