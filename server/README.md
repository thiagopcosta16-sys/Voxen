# Serviço de sinalização VOXEN

O serviço encaminha mensagens de sinalização WebRTC e estado de compartilhamento entre participantes da mesma sala. Áudio e vídeo da tela não passam por este serviço; o protótipo usa conexões WebRTC diretas entre os clientes.

Também inclui a API local de contas: cadastro e login por e-mail, perfis com `@usuário#número`, pedidos de amizade e mensagens diretas entre amigos. A primeira conta, definida como criadora, recebe `#0`. As outras recebem números aleatórios únicos de seis dígitos; o código cresce para sete ou mais dígitos somente quando todas as combinações do tamanho atual estiverem ocupadas. As senhas são armazenadas como hash com salt; o arquivo `server/data/accounts.json` guarda os perfis, sessões e dados locais e fica fora do Git.

## Desenvolvimento local

`scripts/dev.ps1` inicia o serviço em `127.0.0.1:17315` junto com o app. Ele oferece:

- `GET /healthz` para verificar se o processo está respondendo.
- `WS /signal` para entrar em salas e encaminhar ofertas, respostas e candidatos ICE.
- `POST /api/auth/register` e `POST /api/auth/login` para criar conta e entrar; `POST /api/auth/password` troca a senha autenticada após validar a senha atual; `GET /api/me` retorna o próprio perfil.
- `GET /api/friends`, `POST /api/friends/request` e `POST /api/friends/respond` para amigos e pedidos. A busca aceita `@usuário`, `#número` ou `@usuário#número`.
- `GET /api/users/:id` entrega detalhes e bio do perfil quando alguém abre o perfil; a bio não é incluída na lista de amigos nem nas mensagens.
- `GET /api/dms?with=id` e `POST /api/dms` para conversas diretas entre amigos.
- Limite configurável de participantes por sala, com padrão de quatro.
- Código aleatório de convite com 128 bits; o servidor valida o formato e usa o SHA-256 do código como chave da sala, sem guardar o código original.

O código funciona como uma chave compartilhada: qualquer pessoa que o receber pode tentar entrar. Compartilhe só com quem deve participar. Ele não substitui contas, identidade ou controles de moderação.

## Estado de hospedagem

O serviço de contas funciona apenas neste PC enquanto estiver preso ao endereço loopback. Não há confirmação de e-mail, recuperação de senha, login Google, nem sincronização segura entre computadores. Antes de hospedar o VOXEN, ainda será preciso configurar um serviço público com HTTPS/WSS, banco de dados, recuperação de conta e limites contra abuso. A configuração `iceServers` no protocolo de voz existe, mas ainda retorna uma lista vazia. Não publique este protótipo na internet.

Variáveis preparadas para desenvolvimento: `VOXEN_SIGNAL_HOST`, `VOXEN_SIGNAL_PORT`, `VOXEN_MAX_ROOM_SIZE` e `VOXEN_ALLOWED_ORIGINS`.
