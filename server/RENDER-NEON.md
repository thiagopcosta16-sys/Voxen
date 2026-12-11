# Backend beta do VOXEN sem Cloudflare

Esta opção hospeda a API e a sinalização WebSocket no Render Free e guarda o estado das contas no Postgres Free da Neon. O backend usa um único registro JSONB e uma instância de servidor, adequado só para um beta pequeno. O plano gratuito do Render pode dormir após inatividade; a primeira conexão depois disso demora para acordar. Não use isto como serviço de produção.

## Preparação

1. Crie um projeto Postgres Free na Neon e copie a connection string pooled com SSL habilitado. Não publique nem envie essa URL no chat.
2. No Render, crie um Web Service a partir do repositório privado `Voxen`, usando o arquivo `render.yaml` como Blueprint. Informe a connection string da Neon no campo `DATABASE_URL` secreto.
3. Aguarde o deploy e abra `https://<servico>.onrender.com/healthz`. A resposta esperada inclui `{"status":"ok","database":"ok"}`.
4. Defina o segredo `VOXEN_CREATOR_EMAIL` no Render antes do primeiro cadastro, com o e-mail da conta que será `#0`. Esse primeiro cadastro inicializa a conta de criador; não deixe outra pessoa cadastrar antes.
5. No repositório `Voxen`, defina a variável Actions `VOXEN_SERVER_BASE_URL` como `https://<servico>.onrender.com`.
6. Gere e publique uma nova versão do instalador. O instalador anterior não troca de servidor sozinho.

O backend local continua usando `server/data/accounts.json`; a variável `DATABASE_URL` ativa o Postgres hospedado. O worker alternativo em Cloudflare permanece no repositório, mas não é usado por essa configuração. Comunidades e canais precisam de uma etapa própria de sincronização antes de considerar esta opção equivalente ao backend Cloudflare.
