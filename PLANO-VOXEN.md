# VOXEN — plano de desenvolvimento

## Direção do produto

VOXEN será um app para PC de comunidades e conversas, inspirado no Discord. A experiência deve ser mais simples de entender e ter **salas de voz como uma das funções principais**, junto com canais de texto. O logo oficial já está em `assets/voxen-logo.png`.

### Público

Jovens e adultos, com foco maior em jovens. A faixa etária e as regras finais de acesso continuam em aberto.

### Diferenciais a explorar

1. Entrada mais clara em comunidades, canais e salas de voz.
2. Controles de privacidade, áudio e moderação fáceis de localizar.
3. Recursos expressivos, incluindo um “chamar atenção” opcional e controlável.

## Etapas

### 1. Protótipo desktop — em andamento

- Definir a navegação principal: comunidades, canais, conversa e sala de voz.
- Criar uma interface visual interativa para PC.
- Simular os controles de áudio para validar a experiência, sem alegar que já existe chamada real.
- Começar sem comunidades ou contatos de demonstração; permitir criar uma comunidade e canais de texto locais.
- Manter a área de PV vazia até existir cadastro e busca de contatos reais.
- Personalizar nome e imagem da comunidade; editar perfil local com apelido, @, data de nascimento privada, bio, foto e apelido por comunidade.

**Entrega:** protótipo local sem dados de pessoas ou comunidades inventadas. Comunidades, canais, perfil e mensagens criados pela pessoa ficam neste PC; PVs reais dependem de contas, contatos e backend.

### 2. Casca desktop e arquitetura — base pronta

- Empacotar a interface como app desktop Windows com Tauri v2.
- Interface: HTML, CSS e JavaScript; janela desktop: Tauri v2 com Rust.
- Preparar comandos locais de desenvolvimento e compilação.
- Definir modelo de comunidades, canais, membros, cargos, mensagens e sessões de voz.
- Planejar proteção de contas, privacidade e retenção dos dados.

**Entrega:** janela desktop iniciando no PC; arquitetura de backend e voz continua para definir.

### 3. Contas e comunidades

- Cadastro, login e perfil.
- Criar comunidade, convidar e entrar por convite.
- Canais de texto e cargos básicos: dono, moderador e membro.

**Entrega:** comunidades reais com membros e permissões.

### 4. Mensagens

- Mensagens em canais e conversas privadas.
- Respostas, reações, menções e notificações básicas.
- Histórico e estado de leitura.

**Entrega:** comunicação de texto funcional.

### 5. Voz — prioridade do MVP

- Pedir permissão e abrir/fechar o microfone somente após ação da pessoa.
- Ligar e silenciar a captura local; indicar quando está ativa.
- Entrar e sair de uma sala de voz.
- Mostrar quem está na sala e quem está falando.
- Permissões de microfone, estados de conexão e recuperação de queda.
- Comunicação em tempo real com WebRTC e serviço de sinalização; planejar STUN/TURN para conexões entre redes.

**Entrega:** salas de voz reais para grupos. Esta etapa é parte do MVP, não um extra futuro.

**Subetapa atual:** sinalização local por WebSocket e áudio WebRTC entre janelas VOXEN na mesma máquina. A entrada usa código de convite aleatório de 128 bits; o serviço calcula SHA-256 para obter a chave da sala. O app permite copiar o código da sala ou colar o código de outra pessoa. A sala abre sem pedir microfone e coloca a pessoa em silêncio; o microfone só é solicitado ao ativá-lo. O serviço tem rota de saúde, rota `/signal` e limite configurável de participantes; segue restrito a `127.0.0.1`. A troca de entrada e saída de participantes foi conferida com duas conexões locais de sinalização. Ainda falta validar áudio WebRTC e controles com duas janelas do app. Antes da conexão pela internet, faltam contas e autorização de sala, WSS/TLS, proteção contra abuso e credenciais TURN temporárias.

**Próxima implementação:** validar o fluxo local de chamada com duas janelas, incluindo teste do microfone, silêncio, saída de áudio e reconexão após sair. A autorização de salas e a infraestrutura pública virão quando houver backend hospedado.

### 6. Segurança e moderação

- Bloquear e denunciar.
- Silenciar, remover e limitar acesso às salas.
- Controles claros de convites, mensagens privadas e notificações.
- Respeitar preferências de movimento, som e acessibilidade.

**Entrega:** ferramentas básicas para a comunidade se proteger e moderar.

### 7. Beta e evolução

- Convidar um grupo pequeno para usar o app.
- Corrigir problemas de usabilidade, áudio e conexão encontrados.
- Priorizar próximas funções a partir do uso real.

**Entrega:** versão beta revisada e lista priorizada para o próximo ciclo.

## Escopo inicial recomendado

**Incluir no MVP:** comunidades por convite, canais de texto, mensagens privadas básicas, cargos simples, salas de voz em grupo, controles de áudio e moderação essencial.

**Deixar para depois:** vídeo, bots, descoberta pública de comunidades e personalização extensa.

## Critério de sucesso do MVP

Uma pessoa consegue entrar numa comunidade, encontrar um canal, conversar por texto e participar de uma sala de voz sem ajuda. A conexão informa claramente quando o microfone está ativo e oferece controles fáceis para sair, silenciar e denunciar.

## Estado atual

O protótipo front-end está em `src/`, a estrutura Tauri v2/Rust em `src-tauri/`, e a janela desktop iniciou com sucesso. Ícones Windows foram gerados a partir do logo VOXEN. O histórico tem rolagem própria e o campo de envio fica fixo. A sala tem sinalização local, códigos de convite, preferências de dispositivos com troca de microfone ao vivo, teste de nível do microfone e transporte WebRTC. Entrar não abre o microfone: a pessoa entra silenciada e o ativa quando quiser; não é preciso ter microfone para entrar. A sinalização foi conferida com dois clientes WebSocket; o áudio WebRTC ainda precisa de validação prática com duas janelas do app. A versão atual não está pronta para hospedagem pública.
