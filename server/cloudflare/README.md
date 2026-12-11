# Servidor em nuvem do VOXEN

Este Worker substitui o servidor local para as contas distribuídas do VOXEN. Ele guarda contas, sessões, solicitações/amizades, mensagens privadas, comunidades, canais, mensagens de texto e convites, além da sinalização das salas de voz. O áudio/vídeo continua usando WebRTC entre participantes; o Worker não armazena nem retransmite chamadas.

## Preparar a conta Cloudflare

Execute os comandos abaixo no terminal, na pasta raiz do projeto. O Wrangler abrirá o navegador para autenticar na sua própria conta Cloudflare.

1. `npx wrangler login`
2. `npx wrangler d1 create voxen --config server/cloudflare/wrangler.toml`
3. Copie o `database_id` retornado e substitua o valor de exemplo em `server/cloudflare/wrangler.toml`.
4. `npx wrangler d1 execute voxen --remote --file server/cloudflare/schema.sql --config server/cloudflare/wrangler.toml`
5. Cadastre o e-mail que será o criador/`#0`, sem colocá-lo no código: `npx wrangler secret put VOXEN_CREATOR_EMAIL --config server/cloudflare/wrangler.toml`
6. Publique: `npx wrangler deploy --config server/cloudflare/wrangler.toml`

Se o banco já foi criado antes desta versão, execute novamente o passo 4 antes de publicar o Worker. O esquema usa `CREATE TABLE IF NOT EXISTS` e inclui as tabelas de status de presença e atividade de jogo.

O endereço impresso pelo Wrangler, normalmente `https://voxen-server.<conta>.workers.dev`, é a origem do serviço. A primeira conta criada com o e-mail configurado recebe `#0`; as demais não podem reivindicá-lo.

## Voz e compartilhamento

O VOXEN busca credenciais TURN temporárias no servidor, sem embutir a chave do provedor no aplicativo. Para usar temporariamente o Open Relay grátis da Metered, crie uma conta e obtenha o nome do app e a API key no painel da Metered. Salve ambos como secrets do Worker:

- `npx wrangler secret put METERED_TURN_APP_NAME --config server/cloudflare/wrangler.toml`
- `npx wrangler secret put METERED_TURN_API_KEY --config server/cloudflare/wrangler.toml`

Com as duas configurações presentes, o VOXEN usa o Open Relay primeiro. A oferta consultada informa 20 GB de TURN gratuitos por mês; acompanhe o consumo no painel da Metered. Se a integração Metered estiver ausente ou indisponível, o Worker tenta as configurações Cloudflare ou TURN estáticas abaixo, e por último STUN.

Como alternativa, crie uma chave em Cloudflare Dashboard → Realtime → TURN Server e salve os dois valores no Worker:

- `npx wrangler secret put TURN_KEY_ID --config server/cloudflare/wrangler.toml`
- `npx wrangler secret put TURN_KEY_API_TOKEN --config server/cloudflare/wrangler.toml`

Sem uma configuração TURN válida, chamadas ainda tentam conexão direta via STUN, mas redes restritivas podem impedir o áudio/vídeo. O compartilhamento de tela usa a mesma conexão WebRTC.

## Conectar os instaladores distribuídos

No repositório privado `Voxen`, crie uma variável de Actions chamada `VOXEN_SERVER_BASE_URL`, com somente a origem HTTPS impressa pelo Wrangler. Os workflows verificam `/healthz` e o esquema D1 antes de compilar; TURN é opcional e o app tenta conexão direta via STUN. O fluxo também ajusta a política de conexão do app. Sem a variável, a publicação para com uma mensagem clara, em vez de distribuir um app que aponta para `localhost`.

Para publicar uma versão, use uma tag `v*` ou execute o workflow manual de compilação. O instalador existente não troca de servidor sozinho: os amigos precisam instalar uma nova versão produzida depois dessa configuração. As atualizações automáticas só funcionam para quem instalou um build assinado pelo fluxo do projeto.

## Escopo atual

O app sincroniza comunidades, canais e novas mensagens de texto quando a versão Cloudflare está ativa; convites de comunidade expiram em sete dias. PVs e canais suportam paginação de 50 mensagens (máximo de 100), estados de envio e repetição idempotente. A navegação mostra contadores de não lidas em PVs e canais, com marcadores de leitura por conta. O início do contador fica registrado no schema para que o histórico anterior não apareça inteiro como novo. Um Durable Object `ConversationHub` autenticado entrega eventos de mensagens novas às sessões conectadas; a consulta periódica continua como recuperação quando a conexão ao vivo cai. Ao atualizar um D1 existente, execute novamente o passo 4 para criar as tabelas de leitura. A migração do Durable Object é aplicada pelo Wrangler durante o deploy. O histórico local de mensagens de servidor não é migrado automaticamente. O D1 começa vazio, então contas locais antigas também não aparecem nele automaticamente e precisam criar novas contas.

O áudio e vídeo trafegam diretamente entre os participantes quando a rede permite; TURN retransmite quando a conexão direta falha. O Open Relay tem cota gratuita limitada, portanto é uma solução temporária para testes, não uma garantia de capacidade para muitos usuários. Durable Objects usam uma indicação de região próxima da América do Sul, mas a Cloudflare pode instanciá-los na região suportada mais próxima.

O banco D1 desta conta foi criado em ENAM (leste da América do Norte). A Cloudflare não oferece uma região primária D1 na América do Sul; gravações podem ter mais latência no Brasil. O serviço continua acessível globalmente pela rede Cloudflare, mas o desempenho real deve ser medido com usuários de teste.

### Respostas a mensagens

Mensagens de PV e canais de texto podem citar uma mensagem anterior. Em um D1 que já existia antes desse recurso, aplique uma vez antes do próximo deploy: `npx wrangler d1 execute voxen --remote --file server/cloudflare/migrations/0003_message_replies.sql --config server/cloudflare/wrangler.toml`. Bancos novos já recebem as colunas no `schema.sql`.

Reações usam uma tabela separada. Em bancos existentes, aplique também `npx wrangler d1 execute voxen --remote --file server/cloudflare/migrations/0004_message_reactions.sql --config server/cloudflare/wrangler.toml` antes de publicar o Worker.

Edição de mensagens armazena o horário da última edição nas duas tabelas de mensagens. Em D1 já criado, aplique `npx wrangler d1 execute voxen --remote --file server/cloudflare/migrations/0005_message_edits.sql --config server/cloudflare/wrangler.toml` antes de publicar.

Denúncias ficam privadas na tabela `user_reports`. Para um D1 existente, aplique `npx wrangler d1 execute voxen --remote --file server/cloudflare/migrations/0006_user_reports.sql --config server/cloudflare/wrangler.toml` antes de publicar.
