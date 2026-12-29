# Sistema de Logística do Transporte Universitário de Italva/RJ

> **Como usar este documento:** cole-o inteiro no início da conversa com o Claude (ou salve como `CLAUDE.md` na raiz do projeto). Ele descreve o sistema completo, mas a construção deve seguir as **fases da seção 14**, uma de cada vez.

---

## 0. Instruções para quem vai programar

Você vai construir o sistema descrito abaixo. Antes de escrever código:

1. Leia o documento inteiro.
2. Proponha o **modelo de dados** (tabelas, relacionamentos, enums) e o **plano da Fase 1**, e espere a minha aprovação.
3. Trabalhe **uma fase por vez**. Ao fim de cada fase, mostre o que foi feito, como testar e o que ficou pendente.
4. Se alguma regra estiver ambígua ou em conflito, **pergunte antes de assumir**.
5. Toda a interface deve estar em **português do Brasil**, com linguagem simples (os usuários não são técnicos).
6. Todo horário do sistema é **America/Sao_Paulo**. Nunca use o fuso do servidor para regras de prazo.

---

## 1. Contexto

A Prefeitura de Italva/RJ oferece transporte gratuito para os universitários do município que estudam em **Campos dos Goytacazes** e **Itaperuna**, em várias instituições e nos turnos manhã, tarde e noite.

Hoje a organização é manual. O objetivo é um sistema que faça a logística **quase automática** todos os dias:

- A **Secretaria de Educação (SEMEDUC)** cadastra instituições e alunos e define a grade semanal de cada aluno.
- A **Secretaria de Transportes (SEMTRANSP)** cadastra frota, motoristas, pontos e viagens, e acompanha a operação.
- O **aluno** reserva as viagens do dia (dentro dos prazos) e confirma o embarque lendo um **QR code fixo no ônibus**.
- O **motorista** vê no celular a lista de quem vai embarcar na ida e, ao encerrar a ida, a lista de quem volta com ele.

**Volume aproximado:** 600 alunos cadastrados (nem todos usam todos os dias), 10 ônibus, 10 motoristas.

---

## 2. Stack e requisitos técnicos

| Item | Escolha |
|---|---|
| Framework | **Next.js** (App Router) + **TypeScript** |
| Banco, autenticação e arquivos | **Supabase** (PostgreSQL, Auth, Storage, Row Level Security) |
| Hospedagem | **Vercel** |
| Tarefas agendadas | **Supabase pg_cron** (ou Edge Functions agendadas). Algumas rotinas precisam rodar a cada poucos minutos |
| Estilo | Tailwind CSS, layout **mobile-first** |
| Formato do app | **PWA instalável** (manifest, service worker, ícones) |
| Notificações | **WhatsApp** (API paga) + **Web Push** |

**Requisitos de arquitetura:**

- **Preparado para lojas:** no futuro o app será publicado na Play Store e na App Store (provavelmente empacotando com **Capacitor**). Por isso:
  - Toda regra de negócio fica no servidor (route handlers / funções do banco), nunca só no front-end.
  - Câmera, geolocalização e notificações devem ficar atrás de uma camada própria (ex.: `lib/device/`), para trocar a implementação web pela nativa sem reescrever as telas.
- **Notificações atrás de uma interface** (`NotificationService`) com dois canais: `whatsapp` e `push`. O provedor de WhatsApp deve ser trocável (ex.: WhatsApp Business Cloud API da Meta ou um provedor intermediário). Mensagens de WhatsApp usam templates aprovados.
- **Datas e horários:** usar `timestamptz` no banco e calcular prazos sempre em America/Sao_Paulo.
- **Auditoria:** toda criação, alteração ou exclusão feita por secretaria ou motorista fica registrada (quem, quando, o quê, valor anterior e novo).
- **Exportação:** relatórios exportáveis para Excel (.xlsx).
- Variáveis sensíveis (chaves de API) apenas em variáveis de ambiente.

---

## 3. Perfis de acesso

| Perfil | Onde usa | Resumo |
|---|---|---|
| **Aluno** | Celular | Reserva viagens da sua grade, lê o QR, vê histórico |
| **Motorista** | Celular | Listas de embarque da ida e da volta, libera a volta 20:30 |
| **SEMEDUC** | Computador | Instituições, alunos, grade semanal, frequência |
| **SEMTRANSP** | Computador | Frota, motoristas, pontos, viagens, escala, painel do dia |
| **Admin** | Computador | Gerencia usuários das secretarias e parâmetros do sistema |

- **Login:** CPF + senha para todos os perfis.
- **Primeiro acesso:** senha provisória gerada pela secretaria; troca obrigatória no primeiro login.
- **Recuperação de senha:** pelo e-mail cadastrado.
- O CPF é o **identificador único** do aluno (validar dígitos verificadores; não permitir duplicidade).
- Permissões garantidas por **Row Level Security** no Supabase: aluno só vê os próprios dados; motorista só vê as viagens atribuídas a ele.
- Como o Supabase Auth usa e-mail, implemente o login por CPF buscando no servidor o usuário vinculado ao CPF (ou outra solução segura que você propuser).

---

## 4. Conceitos centrais

| Conceito | Significado |
|---|---|
| **Viagem modelo** | Uma linha da grade geral: cidade, sentido (ida/volta), horário de saída, regra de prazo, dias da semana |
| **Viagem do dia** | Ocorrência concreta de uma viagem modelo numa data. Gerada automaticamente |
| **Grade semanal do aluno** | Para cada dia da semana, qual ida e qual volta o aluno pode reservar. Definida pela SEMEDUC |
| **Reserva** | O aluno reserva **um trecho** (uma viagem do dia). Ida e volta são reservas separadas |
| **Escala** | Quais ônibus e motoristas fazem cada viagem do dia |
| **Alocação** | Em qual ônibus da viagem cada aluno reservado vai embarcar |
| **Embarque** | Registro de que o aluno entrou no ônibus (por QR ou manual) |
| **Ponto** | Local de embarque/desembarque cadastrado pela SEMTRANSP |

---

## 5. Grade geral de viagens (dados iniciais)

Cadastrar estas viagens modelo como dados iniciais (seed). A SEMTRANSP poderá alterá-las depois pela tela.

### Campos dos Goytacazes

| Viagem | Sentido | Saída | Prazo de reserva e cancelamento |
|---|---|---|---|
| Ida manhã | Ida | 05:30 | 19:00 do **dia anterior** |
| Ida tarde | Ida | 11:00 | 08:00 do mesmo dia |
| Ida noite | Ida | 16:30 | 15:00 do mesmo dia |
| Volta 12:00 | Volta | 12:00 | 10:00 do mesmo dia |
| Volta tarde | Volta | 18:15 | 15:00 do mesmo dia |
| Volta noite | Volta | 22:00 | 15:00 do mesmo dia |

### Itaperuna

| Viagem | Sentido | Saída | Prazo de reserva e cancelamento |
|---|---|---|---|
| Ida manhã | Ida | 06:00 | 19:00 do **dia anterior** |
| Ida tarde | Ida | 11:00 | 08:00 do mesmo dia |
| Ida noite | Ida | 17:00 | 15:00 do mesmo dia |
| Volta tarde | Volta | 18:20 | 15:00 do mesmo dia |
| **Volta 20:30** | Volta | 20:30 | **Condicional**, liberada pelo motorista (seção 9) |
| Volta noite | Volta | 22:00 | 15:00 do mesmo dia |

**Campos de cada viagem modelo:** cidade, nome, sentido, horário de saída, tipo de prazo (`dia_anterior` ou `mesmo_dia`) + hora do prazo, dias da semana em que opera, se é **condicional**, se **bloqueia reserva ao lotar**, km estimado (para relatórios), ativa/inativa.

> Observação operacional: o ônibus da ida da manhã retorna vazio a Italva. Esse deslocamento não aparece para reserva, mas deve poder ser registrado na escala (para cálculo de km).

---

## 6. Regras de negócio

### Reservas

- **RN01** – O aluno só vê e reserva as viagens previstas na **sua grade semanal para aquele dia**. Viagens fora da grade não aparecem.
- **RN02** – Ida e volta são **reservas independentes**. O aluno pode reservar só a ida, só a volta ou as duas.
- **RN03** – A reserva **abre às 00:00 do dia anterior** à viagem (parâmetro configurável) e **fecha no prazo da viagem**.
- **RN04** – O **prazo de cancelamento é o mesmo prazo de reserva**. Depois do prazo, o botão de reservar/cancelar fica inativo.
- **RN05** – **Idas nunca bloqueiam por falta de vaga.** O botão de reservar de uma ida só fica inativo quando o prazo acaba. Se as reservas passarem da capacidade dos ônibus escalados, o painel da SEMTRANSP mostra alerta de excesso.
- **RN06** – A capacidade de uma viagem do dia é a **soma das capacidades dos ônibus escalados** para ela.
- **RN07** – Para voltas, o bloqueio por lotação segue o campo **"bloqueia reserva ao lotar"** da viagem modelo (padrão: **não bloqueia**, apenas alerta). A volta 20:30 tem regra própria (seção 9).
- **RN08** – Dia sem operação (feriado, recesso, dia sem aula da instituição do aluno no calendário) não permite reserva.
- **RN09** – Aluno com cadastro **inativo, pendente ou com matrícula vencida** não pode reservar.

### Escala e alocação

- **RN10** – A SEMTRANSP mantém uma **escala modelo semanal** (qual ônibus e qual motorista fazem cada viagem em cada dia da semana). Ao gerar as viagens do dia, a escala modelo é copiada e pode ser ajustada no dia (troca de ônibus, de motorista, ônibus extra).
- **RN11** – Um mesmo ônibus/motorista pode fazer várias viagens no dia (ex.: ida noite 16:30 para Campos e depois a volta tarde 18:15). O sistema deve impedir conflito de horário evidente (mesmo ônibus em duas viagens que se sobrepõem).
- **RN12** – Quando o prazo de uma viagem fecha, o sistema **aloca automaticamente** cada aluno reservado em um dos ônibus da viagem (respeitando capacidade e agrupando por ponto de embarque quando possível) e avisa o aluno: **"Seu ônibus: prefixo X"**. A SEMTRANSP pode mover alunos manualmente.

### Embarque, faltas e "não retornou"

- **RN13** – Presença é confirmada pela leitura do **QR code fixo do ônibus** (seção 8) ou, em último caso, **manualmente pelo motorista**, com motivo obrigatório (ex.: aluno sem celular, sem bateria).
- **RN14** – Ao encerrar a viagem, quem tinha reserva e **não embarcou**:
  - na **ida** → **falta**;
  - na **volta**, tendo **embarcado na ida do mesmo dia** → **"não retornou"** (sem penalidade; serve de alerta);
  - na **volta**, sem ter embarcado em ida no dia → **falta**.
- **RN15** – **Faltas são apenas registradas.** Não há bloqueio automático; advertências são feitas verbalmente pela secretaria. A SEMEDUC pode registrar uma anotação no histórico do aluno (ex.: "advertido verbalmente em dd/mm").
- **RN16** – A SEMTRANSP pode marcar uma viagem do dia como **"com ocorrência"** (pane, atraso grave, cancelamento). Isso **anula as faltas** daquela viagem e notifica os alunos reservados.
- **RN17** – O aluno pode enviar **justificativa de falta** com anexo (ex.: atestado). A SEMEDUC aprova (falta vira "justificada") ou recusa.
- **RN18** – Viagem não encerrada pelo motorista é **encerrada automaticamente** algumas horas após a saída (parâmetro configurável), e as faltas são lançadas.

### Exceções

- **RN19** – O aluno pode pedir uma **exceção de grade para uma data específica** (ex.: prova em outro turno): escolhe a data, a ida e/ou volta desejada e o motivo. A SEMEDUC aprova ou recusa. Aprovada, a exceção substitui a grade **só naquela data**.

---

## 7. Funcionalidades por perfil

### 7.1 SEMEDUC (computador)

**Instituições**
- Nome, cidade (Campos ou Itaperuna), endereço.
- **Calendário letivo**: início e fim do semestre, feriados, recessos e dias sem aula.

**Alunos** (cadastro único por CPF)
- Dados: nome, CPF, data de nascimento, WhatsApp, e-mail, endereço/bairro, **foto**.
- **Vínculos acadêmicos**: uma ou mais instituições, cada uma com curso, período e turno (informativo, usado nos relatórios e no calendário).
- **Comprovante de matrícula** (PDF/imagem, armazenado no Supabase Storage) com **data de validade**.
- **Pontos padrão** (seção 7.5): ponto de embarque da ida em Italva e ponto da volta em cada cidade que o aluno frequenta.
- **Grade semanal individual**: para cada dia (segunda a sábado), a viagem de ida e a viagem de volta permitidas (ou nenhuma). Opcionalmente, ponto diferente do padrão naquele dia e a instituição relacionada (para aplicar o calendário).
- Situação: `pendente`, `ativo`, `inativo`.
- Gerar senha provisória e reenviar acesso.

**Pré-cadastro e recadastramento**
- O aluno pode fazer o **pré-cadastro** pelo app (dados, foto, comprovante, horário de aulas em anexo). Fica `pendente`.
- A SEMEDUC confere, monta a grade e **aprova** (vira `ativo`) ou **devolve** com motivo.
- Perto do vencimento da matrícula, o sistema avisa o aluno; vencida, o aluno não reserva até renovar.

**Frequência**
- Analisar justificativas de falta e pedidos de exceção.
- Ver histórico de cada aluno (reservas, embarques, faltas, "não retornou", anotações).

**Relatórios** (filtros por período, instituição, curso, turno; exportação .xlsx)
- Alunos ativos por instituição/curso/turno.
- Faltas por aluno (ranking) e "não retornou".
- Matrículas vencendo.
- Uso real × grade (alunos com grade que nunca reservam).

### 7.2 SEMTRANSP (computador)

**Cadastros**
- **Ônibus**: prefixo, placa, capacidade, situação (ativo / em manutenção), vencimento de vistoria e licenciamento. Cada ônibus tem um **QR code** gerado pelo sistema, com tela para **imprimir o adesivo**.
- **Motoristas**: nome, CPF, telefone, CNH (categoria e validade).
- **Pontos** (seção 7.5).
- **Viagens modelo** (seção 5), editáveis.
- **Escala modelo semanal**.
- **Parâmetros**: janela de validade do QR, distância máxima, horário de abertura de reservas, auto-encerramento etc. (podem ficar no Admin).

**Painel do dia** (atualização em tempo real)
- Cada viagem do dia: prazo (aberto/fechado), reservas × capacidade, alerta de excesso, ônibus e motorista escalados, status (`agendada`, `prazo_fechado`, `em_andamento`, `ida_encerrada`, `encerrada`, `cancelada`, `com_ocorrencia`), embarcados × reservados.
- Ajustar escala do dia, adicionar ônibus extra, mover alunos entre ônibus.
- Marcar viagem com ocorrência ou cancelar (notifica alunos).
- Ver alunos com "não retornou".

**Relatórios** (exportação .xlsx)
- Ocupação média por viagem e por dia da semana.
- Previsão de lotação: soma das grades de todos os alunos por viagem e dia da semana.
- Km estimado rodado (viagens realizadas × km da viagem modelo, incluindo deslocamentos vazios).
- Alertas de vencimento: CNH, vistoria, licenciamento.

### 7.3 Aluno (celular)

- **Tela inicial "Hoje"** (e "Amanhã", quando a reserva já estiver aberta): mostra apenas a ida e a volta da grade dele para o dia, cada uma com horário de saída, prazo e botão **Reservar / Cancelar** (ativo só dentro do prazo).
- Depois do prazo: mostra **"Seu ônibus: prefixo X"** e o ponto de embarque.
- **Ler QR**: abre a câmera (ou o aluno lê com a câmera do celular, que abre o link do app).
- **Volta 20:30**: botão aparece só quando liberada (seção 9).
- Histórico de reservas, embarques, faltas e "não retornou".
- Enviar justificativa de falta e pedir exceção de data.
- Pré-cadastro / recadastramento e atualização de dados.

### 7.4 Motorista (celular, o mais simples possível)

- Ao entrar, vê **as viagens do dia atribuídas a ele**.
- **Iniciar ida** → lista dos alunos que vão embarcar, **ordenada por ponto**, com foto, nome e ponto. Quem já leu o QR aparece marcado. Contador "18 de 32 embarcados".
- Botão para **marcar presença manual** (com motivo).
- **Encerrar ida** → a tela troca para a **lista da volta** daquele ônibus.
- **Encerrar volta** → fecha a viagem e o sistema lança faltas / "não retornou".
- Em Itaperuna, à noite: botão **"Liberar volta 20:30"** (seção 9).
- Enquanto a viagem está em andamento, o app envia a **localização do celular do motorista** (usada para validar o QR).
- **Funcionar com sinal fraco**: a lista fica salva no aparelho; presenças manuais feitas sem internet entram numa fila e sincronizam quando o sinal voltar.

### 7.5 Pontos de embarque

- A SEMTRANSP cadastra pontos com: nome, cidade (Italva, Campos, Itaperuna), endereço, coordenadas (opcional) e **ordem na rota**.
- Pontos em **Italva** = embarque das idas e desembarque das voltas.
- Pontos em **Campos/Itaperuna** = desembarque das idas e embarque das voltas (normalmente nas instituições).
- No cadastro do aluno ficam os **pontos padrão** (um em Italva e um por cidade de destino). A grade semanal pode sobrescrever o ponto num dia específico.
- As listas do motorista são ordenadas pela ordem dos pontos na rota.

---

## 8. QR code e validação do embarque

- Cada **ônibus** tem um QR **fixo** (adesivo dentro do veículo). O conteúdo é um link do app com um **token do ônibus** (ex.: `https://<dominio>/embarque/<token>`), não o ID interno.
- Ao ler, o app (com o aluno logado) valida **tudo** abaixo:
  1. O aluno tem **reserva** numa viagem do dia que está **atribuída àquele ônibus**.
  2. A leitura está dentro da **janela de horário** da viagem (padrão: de 60 min antes até 30 min depois da saída; configurável).
  3. O celular do aluno está a **até X metros** da última localização enviada pelo motorista daquele ônibus (padrão: 200 m; configurável). Se não houver localização recente do motorista, aceitar e marcar o embarque como "sem verificação de localização".
- Se o aluno ler o QR de **outro ônibus da mesma viagem** e houver lugar: aceitar, mover a alocação e registrar a troca.
- Mensagens de erro claras: "Você não tem reserva nesta viagem", "Seu ônibus é o prefixo X", "Fora do horário de embarque".
- A localização do aluno é usada **somente no momento da leitura** e não é armazenada além do necessário para o registro do embarque.

---

## 9. Volta 20:30 de Itaperuna (viagem condicional)

Viagem **esporádica**: só acontece se um motorista liberar e as vagas forem preenchidas.

1. **Liberação pelo motorista:** um motorista que está em Itaperuna à noite toca em "Liberar volta 20:30", escolhe **qual ônibus** fará a viagem e define a **quantidade mínima de vagas** a preencher.
   - O app mostra uma sugestão: "50 reservados para as 22:00, o ônibus que fica tem 40 lugares → mínimo sugerido: 10".
   - **Só um motorista pode liberar por noite.** Depois de liberada, aparece como "já liberada" para os demais.
2. **Reserva:** o botão "Reservar volta 20:30" aparece **somente após a liberação** e **somente para alunos com reserva na volta 22:00 de Itaperuna naquele dia**.
   - Enquanto a 20:30 não confirma, o aluno **mantém a vaga das 22:00**.
3. **Quantidade atingida:**
   - Todos os reservados recebem **confirmação** (push + WhatsApp).
   - O botão **some** para os demais, que voltam às 22:00.
   - As reservas das 22:00 desses alunos são liberadas automaticamente.
   - O motorista recebe a lista; como os alunos já estão no ponto, **o ônibus sai assim que todos embarcarem**, mesmo antes das 20:30.
4. **Não atingiu até 20:30:** a viagem é cancelada, os reservados recebem aviso de que **não haverá ônibus nesse horário** e continuam na volta das 22:00, **sem falta**.
5. Quem foi confirmado na 20:30 e não embarcou segue a RN14 normalmente.

---

## 10. Rotinas automáticas

| Rotina | Frequência | O que faz |
|---|---|---|
| Gerar viagens do dia | Diária (madrugada) | Cria as viagens dos próximos dias a partir das viagens modelo, escala modelo e calendário |
| Fechar prazos | A cada 5 min | Viagens com prazo vencido → `prazo_fechado`, roda a alocação e avisa "Seu ônibus: prefixo X" |
| Cancelar 20:30 não preenchida | 20:30 | Cancela, avisa e mantém todos na 22:00 |
| Auto-encerrar viagens | A cada 30 min | Encerra viagens esquecidas e lança faltas |
| Vencimento de matrícula | Diária | Avisa quem vence em 15 dias e inativa as vencidas |
| Vencimentos da frota | Diária | Alerta CNH, vistoria e licenciamento próximos do vencimento |

---

## 11. Notificações (WhatsApp + push)

| Evento | Para quem |
|---|---|
| Lembrete antes do prazo de reserva (opcional, configurável) | Aluno com a viagem na grade e sem reserva |
| "Seu ônibus: prefixo X" após fechar o prazo | Aluno reservado |
| Viagem cancelada ou com ocorrência | Alunos reservados |
| Volta 20:30 confirmada / cancelada | Alunos que reservaram a 20:30 |
| Cadastro aprovado / devolvido | Aluno |
| Exceção ou justificativa aprovada / recusada | Aluno |
| Matrícula vencendo | Aluno |
| Excesso de reservas numa viagem | SEMTRANSP |

- Todas as mensagens enviadas ficam registradas (destinatário, canal, status de entrega).
- O aluno pode desativar lembretes, mas não avisos operacionais (cancelamento, ônibus atribuído).
- Lembrar: no iPhone, notificações push de PWA só funcionam com o app instalado na tela inicial. Por isso o WhatsApp é o canal principal.

---

## 12. Modelo de dados (ponto de partida)

Tabelas sugeridas. Ajuste e proponha melhorias antes de implementar.

- `usuarios` (id, cpf, nome, email, telefone, perfil, ativo, troca_senha_obrigatoria)
- `instituicoes` (id, nome, cidade, endereco)
- `calendario` (id, instituicao_id nullable, data, tipo: feriado/recesso/sem_aula, descricao) — `instituicao_id` nulo = vale para todos
- `semestres` (id, instituicao_id, inicio, fim)
- `alunos` (usuario_id, data_nascimento, foto_url, endereco, situacao, matricula_validade, comprovante_url, ponto_ida_padrao_id)
- `aluno_vinculos` (id, aluno_id, instituicao_id, curso, periodo, turno)
- `aluno_pontos_volta` (aluno_id, cidade, ponto_id)
- `grade_semanal` (id, aluno_id, dia_semana, viagem_ida_modelo_id nullable, viagem_volta_modelo_id nullable, ponto_ida_id nullable, ponto_volta_id nullable, instituicao_id nullable)
- `excecoes` (id, aluno_id, data, viagem_ida_modelo_id, viagem_volta_modelo_id, motivo, status, analisado_por, analisado_em)
- `pontos` (id, nome, cidade, endereco, lat, lng, ordem, ativo)
- `onibus` (id, prefixo, placa, capacidade, situacao, qr_token, vistoria_validade, licenciamento_validade)
- `motoristas` (usuario_id, cnh_categoria, cnh_validade)
- `viagens_modelo` (id, cidade, nome, sentido, hora_saida, prazo_tipo, prazo_hora, dias_semana, condicional, bloqueia_ao_lotar, km_estimado, ativa)
- `escala_modelo` (id, viagem_modelo_id, dia_semana, onibus_id, motorista_id)
- `viagens_dia` (id, viagem_modelo_id, data, saida_em, prazo_em, status, ocorrencia_descricao)
- `viagem_dia_onibus` (id, viagem_dia_id, onibus_id, motorista_id, iniciada_em, ida_encerrada_em, encerrada_em)
- `liberacoes_2030` (id, viagem_dia_id, motorista_id, onibus_id, vagas_minimas, status, liberada_em)
- `reservas` (id, aluno_id, viagem_dia_id, viagem_dia_onibus_id nullable, ponto_id, status: ativa/cancelada/aguardando_confirmacao/confirmada, criada_em, cancelada_em)
- `embarques` (id, reserva_id, tipo: qr/manual, motivo_manual, lat, lng, verificado_localizacao, registrado_em, registrado_por)
- `frequencia` (id, reserva_id, aluno_id, resultado: presente/falta/nao_retornou/justificada/anulada)
- `justificativas` (id, frequencia_id, anexo_url, motivo, status, analisado_por)
- `anotacoes_aluno` (id, aluno_id, texto, autor_id, criado_em)
- `localizacao_motorista` (viagem_dia_onibus_id, lat, lng, registrado_em) — manter só a última posição
- `notificacoes` (id, usuario_id, canal, evento, conteudo, status, enviado_em)
- `parametros` (chave, valor)
- `auditoria` (id, usuario_id, tabela, registro_id, acao, antes, depois, criado_em)

---

## 13. Segurança e LGPD

- No primeiro acesso, o aluno aceita um **termo de uso e privacidade** (registrar data e versão aceita).
- Coleta mínima: CPF, foto e localização apenas para as finalidades descritas.
- Localização do aluno: apenas no momento da leitura do QR. Localização do motorista: apenas durante a viagem em andamento.
- Fotos e comprovantes em bucket privado, com acesso por URL assinada.
- RLS em todas as tabelas; nenhuma chave de serviço no front-end.
- Senhas nunca trafegam nem ficam salvas em texto puro.

---

## 14. Fases de entrega

Construa uma fase por vez e só avance com a minha aprovação.

1. **Base e cadastros:** projeto, autenticação por CPF, perfis, layout (computador para secretarias, celular para aluno e motorista), PWA básica. Cadastros da SEMTRANSP (ônibus com QR, motoristas, pontos, viagens modelo com o seed da seção 5, escala modelo) e da SEMEDUC (instituições, calendário, alunos, vínculos, pontos padrão, grade semanal).
2. **Reservas e operação do dia:** geração das viagens do dia, tela "Hoje" do aluno com reserva/cancelamento e prazos, fechamento de prazos, alocação automática, painel do dia da SEMTRANSP.
3. **Embarque:** leitura do QR com as validações, app do motorista (listas de ida e volta, presença manual, envio de localização, modo offline), encerramento de viagens, faltas e "não retornou", viagem com ocorrência.
4. **Volta 20:30 de Itaperuna** (seção 9).
5. **Notificações** (WhatsApp + push), **pré-cadastro do aluno**, **exceções de data** e **justificativas de falta**.
6. **Relatórios e gestão:** relatórios das duas secretarias com exportação .xlsx, km estimado, alertas de vencimento, auditoria consultável.

---

## 15. Cenários de teste obrigatórios

1. Aluno tenta reservar uma viagem que não está na grade dele naquele dia → não aparece.
2. Aluno reserva a ida manhã de Campos às 18:59 do dia anterior → aceita; às 19:01 → botão inativo.
3. Aluno cancela a volta tarde às 14:59 → aceita; às 15:01 → não permite.
4. 45 reservas numa ida com um ônibus de 40 lugares → reserva continua liberada e o painel mostra alerta de excesso.
5. Prazo fecha, viagem com dois ônibus → alunos alocados e avisados do prefixo.
6. Aluno lê o QR do ônibus certo, no horário, perto do ônibus → embarque registrado.
7. Aluno lê a foto do QR em casa → recusado pela distância.
8. Aluno embarcou na ida e não leu o QR na volta → "não retornou", não falta.
9. Aluno reservou a ida e não embarcou → falta.
10. Viagem marcada com ocorrência → faltas anuladas e alunos avisados.
11. Volta 20:30: motorista libera com mínimo 10, dez alunos reservam → confirmação, botão some, reservas das 22:00 deles liberadas.
12. Volta 20:30: só 6 reservam até 20:30 → cancelada, alunos continuam na 22:00, sem falta.
13. Segundo motorista tenta liberar a 20:30 já liberada → bloqueado.
14. Feriado no calendário → nenhuma reserva possível naquele dia.
15. Exceção aprovada para uma data → aluno vê a viagem da exceção só naquela data.
16. Motorista sem sinal marca presença manual → sincroniza quando a internet volta.
17. Aluno com matrícula vencida → não consegue reservar e vê aviso para renovar.

---

## 16. Decisões aprovadas (23/10/2026)

1. **Ida e volta são trechos separados.** Cada viagem modelo gera uma viagem do dia própria. No app do motorista, os trechos dele aparecem em ordem de horário; "Encerrar ida" abre o próximo trecho de volta daquele ônibus. O status `ida_encerrada` não existe.
2. **E-mail opcional.** Quem não tem e-mail recebe um e-mail interno `<cpf>@login.italva.invalid` só para o Supabase Auth; a recuperação de senha nesse caso é pela secretaria (nova senha provisória).
3. **Supabase na nuvem** (não há Docker na máquina). Migrações em `supabase/migrations`, aplicadas com `supabase db push`.
4. **Viagens do seed operam de segunda a sábado** (editável).
5. **Um perfil por CPF.**
6. **Um comprovante de matrícula por aluno.**
7. Dia da semana = `smallint` ISO (1 = segunda … 7 = domingo).

## 17. Decisões aprovadas da Fase 2 (23/10/2026)

1. **Matrícula** é válida se `matricula_validade >= data da viagem` (sem validade cadastrada = não reserva).
2. **Feriado/recesso geral**: as viagens do dia **não são geradas**.
3. Mudanças em viagem modelo/escala modelo valem **só para dias ainda não gerados**. Dias já gerados: ajuste no painel do dia, com botão "Reaplicar escala modelo" enquanto o prazo estiver aberto. As viagens do dia guardam cópia dos horários.
4. **Aluno sem ponto** definido pode reservar; o painel mostra alerta.
5. **Semestre**: se o dia da grade tem instituição e ela tem semestres cadastrados, a data precisa estar dentro de um deles.
6. **Excesso** na alocação: distribui entre os ônibus e alerta; a SEMTRANSP põe ônibus extra e realoca.
7. **Avisos** na Fase 2 só ficam gravados (`notificacoes`, status pendente) e aparecem no app; envio por WhatsApp/push na Fase 5.
8. Rotinas no **pg_cron**: gerar viagens (00:05 SP, 2 dias à frente) e fechar prazos (a cada 5 min). O prazo vale no segundo exato (conferido na função `reservar`).
9. Testes usam `agora()`: igual a `now()`, exceto quando `app.ambiente = 'teste'`, que permite fixar `app.agora`.
10. A volta 20:30 (condicional) não é gerada até a Fase 4.

## 18. Decisões da fase de testes (25/11/2026)

1. **Mudanças na viagem modelo e na escala modelo valem também nos dias já gerados** (substitui o item 3 da seção 17). Só afetam viagens de hoje em diante com status `agendada` ou `prazo_fechado`; prazo empurrado para o futuro reabre a reserva; um dia que deixaria de existir é apagado, exceto se tiver reserva ativa. Feito por gatilhos no banco (`sincronizar_viagens_do_modelo`, `reaplicar_escala_modelo`).
2. **CPF fictício em testes:** com `ACEITAR_CPF_DE_TESTE=sim`, o app aceita qualquer número de 11 dígitos; o banco confere só o formato. Remover a variável em produção.
3. ~~Admin testa todas as áreas pela faixa "Ver como"~~ — substituído pelo item 18 (27/11/2026).
4. **Exclusão de viagem modelo:** sempre permitida; apaga junto as viagens do dia, reservas (inclusive ativas), embarques e frequência daquela viagem.
5. **Rotas liberadas por aluno** (substitui a grade semanal na tela): a SEMEDUC marca a cidade (Campos, Itaperuna ou ambos) e as idas e voltas que o aluno pode reservar (`aluno_viagens`); valem em todos os dias em que a viagem opera. A grade semanal antiga continua aceita no banco. A instituição de cada viagem (dias sem aula) vem do curso do aluno na cidade dela.
6. **Pontos escolhidos na reserva** (cada ponto tem a linha Campos ou Itaperuna; o aluno só vê os da linha da viagem): o cadastro do aluno não tem mais pontos; ao reservar, o aluno escolhe onde embarca e onde desce (ida: embarque em Italva, desembarque na cidade; volta: o contrário) e pode trocar enquanto o prazo está aberto. A alocação agrupa pelo ponto de embarque; na logística da viagem dá para mover um aluno ou um ponto inteiro de ônibus (`mover_ponto`).
7. **Um endereço de login por acesso:** /aluno, /motorista, /semeduc, /semtransp e /admin, sem tela de escolha; cada página aceita só o próprio perfil (o Admin só pela /admin). /login e /login/<perfil> redirecionam; sem login, cada área do site volta para o login dela.
8. **Pré-cadastro público** em /cadastro (link na página do aluno): nome, CPF digitado + arquivo do CPF, contato com e-mail obrigatório, comprovante de residência, faculdade/curso/turno, comprovante da instituição e foto opcional. Arquivos vão direto ao bucket privado `documentos` (links de envio assinados). Educação → **Pedidos de passe** (/painel/pedidos-passe): aprovar (pede a validade da matrícula, cria o aluno ativo, copia os comprovantes e a foto e cria o vínculo) ou recusar com motivo (apaga os documentos). Limite de 5 envios por hora por conexão.
9. **Primeira senha do aluno = o próprio CPF** (só números; o login aceita com pontos e traço), ao aprovar um pedido de passe ou cadastrar um aluno na Educação; a troca no primeiro acesso é obrigatória e a nova senha exige letras e números (logo, nunca é o CPF). "Gerar nova senha provisória" e os demais perfis continuam com senha sorteada.
10. **Administração entra com e-mail** (página /admin: e-mail e senha). O CPF do cadastro do Admin é um marcador (000.000.001-91), para o CPF real poder ter conta de aluno.
11. **Importação das planilhas do sistema antigo** (`scripts/importar-planilhas.mjs`, simula por padrão; `--gravar` grava; `--remover` desfaz): cria Pedidos de passe "aguardando complemento" (`origem = planilha`). Cada aluno completa CPF e documentos (todos pedidos de novo, nada do Google Drive) por um link individual `/completar/<código>` (no banco só o sha256; vale 30 dias; deixa de valer ao usar ou ao gerar outro). Educação → Pedidos de passe → Aguardando complemento: Copiar link (WhatsApp) e Enviar e-mail (Resend: `RESEND_API_KEY`, `EMAIL_REMETENTE`). E-mail repetido nas planilhas: fica a resposta mais recente.
12. **Nomes em maiúsculas e telefones no padrão (00) 00000-0000** (`src/lib/formatos.ts`): aplicado ao salvar cadastros, pedidos e na importação; os dados já gravados foram padronizados (números sem DDD recebem 22; celular antigo sem o 9 recebe o 9).
13. **Links públicos do aluno:** /continuar (aluno das planilhas informa e-mail ou telefone e vai direto ao formulário de complemento; mostra só o primeiro nome; buscas sem resultado limitadas a 10 por 15 min por conexão, registradas em `tentativas_login` com CPF 00000000000; gera um código novo, invalidando o anterior) e /primeiro-acesso (CPF + os 4 últimos números do telefone cadastrado, ou a data de nascimento; entra com a primeira senha = CPF e leva à troca de senha). A página do aluno tem os links para Primeiro acesso, Continuar cadastro e Faça seu cadastro.

14. **App instalável (PWA) do aluno e do motorista:** dois apps separados (`/manifest-aluno.webmanifest`, id `/app`; `/manifest-motorista.webmanifest`, id `/app/motorista`), em `src/lib/manifestos.ts`. Menu (gaveta) no topo do app com as telas, **Baixar o app** e Sair (`src/components/menu-app.tsx`); convite dispensável na tela inicial (volta em 14 dias). Instalação: botão direto quando o navegador oferece (Chrome/Edge/Samsung; o evento é guardado por um script no `<head>`), passo a passo no iPhone (Compartilhar → Adicionar à Tela de Início), no Android sem o botão, no computador e quando aberto dentro do WhatsApp/Instagram. Link público para mandar aos alunos: **/instalar** (aluno) e **/instalar/motorista** (motorista), páginas separadas; os logins do aluno e do motorista têm "Baixar o app no celular". Tela cheia com área segura do iPhone (`viewportFit: cover` + `env(safe-area-inset-*)`).
15. **Revisão de 27/11/2026:** (a) primeiro acesso do aluno com senha = CPF exige também os 4 últimos números do telefone (ou a data de nascimento), inclusive pela página /aluno; sem nenhum dos dois no cadastro, só pela secretaria; (b) dia sem transporte lançado depois de as viagens serem geradas: feriado/recesso geral cancela as viagens daquele dia que ainda não começaram e avisa os reservados (sem falta); dia sem aula de uma instituição cancela as reservas dos alunos dela (gatilho `aplicar_dia_sem_transporte`); (c) uma ida e uma volta por aluno por dia, volta depois da ida (função `reservar`); a tela esconde viagens com prazo encerrado e as que não dão mais.
16. **Avisos ao aluno por notificação no celular (push), não por WhatsApp** (substitui o WhatsApp da seção 11 como canal principal). O WhatsApp fica de fora.
17. **Fase 4 — volta 20:30 de Itaperuna (27/11/2026):** libera um motorista escalado em Itaperuna no dia, **a partir das 18:30** (parâmetro `volta_2030_liberar_antes_min` = 120) e até as 20:00; ele escolhe um dos ônibus da 22:00, que **sai às 20:30 e deixa a 22:00**; o mínimo de vagas é o necessário para os ônibus que ficam levarem todos às 22:00 (reservas da 22:00 − lugares que ficam), e a 20:30 confirma ao atingir esse número. O aluno **reserva ou desiste até as 20:00** (parâmetro `volta_2030_reservas_ate_min` = 30) e pode desistir até confirmar. Ao confirmar: cria a viagem do dia 20:30 (status prazo_fechado) com o ônibus e o motorista dele, passa os confirmados para ela (cancelando a reserva das 22:00), redistribui a 22:00 e o QR da 20:30 vale desde a confirmação. Sem o mínimo até as 20:00: cancela (rotina `encerrar-volta-2030`, a cada 5 min), todos na 22:00 sem falta. Antes de confirmar, as reservas ficam em `reservas_2030`; a liberação em `liberacoes_2030` (uma por data).
18. **Admin só cria usuários e senhas (27/11/2026):** o painel do Admin tem apenas **Usuários e senhas** (/painel/usuarios, também a página inicial dele): cria o login (CPF + senha provisória sorteada, troca no primeiro acesso), edita contato, gera nova senha e bloqueia/libera a SEMEDUC, a SEMTRANSP, os **motoristas** e outros administradores. Acabaram o resumo, os menus de Transportes/Educação e a faixa "Ver como" para o Admin. A SEMTRANSP não cria motorista nem mexe em senha: em Motoristas só completa telefone e CNH. **Parâmetros** passam para a SEMTRANSP (política `parametros_alterar`). O cadastro de motorista do Admin (do antigo "Ver como") fica fora das listas (só usuários com perfil motorista).
19. **Fase 5 — notificações no celular (27/11/2026):** Web Push (biblioteca `web-push`). Cada aviso continua em `notificacoes`; um gatilho chama /api/push/enviar pelo `pg_net` (segredo em `config_privada`, que também guarda o endereço do site e as chaves VAPID, geradas no primeiro envio; nada na Vercel) e a rotina `enviar-push` repete a cada minuto. Celulares em `push_inscricoes` (a inscrição é de quem está logado; sair remove). Permissão: janela no primeiro acesso (volta 3 dias depois de "Agora não"), cartão na tela inicial e tela **Notificações** no menu (ativar, testar, desligar neste celular; aluno liga/desliga o lembrete, `usuarios.receber_lembretes`). iPhone: só com o app instalado. Avisos novos: **ônibus no ponto** (o 1º embarque de cada ponto avisa quem está no ônibus e não embarcou, do ponto em diante na rota; `avisos_ponto`), **lembrete de reserva** 1 h antes do prazo (parâmetro; no máximo um de ida e um de volta por dia), **matrícula** vencendo em 15 dias e vencida (08:00), e para o **motorista**: escalado/retirado (hoje e amanhã; `escala_avisada` evita repetir), lista fechada com quantos alunos e viagem cancelada. Cadastro aprovado/recusado não vira push (quem pede ainda não tem o app); exceções e justificativas ficam para depois.
20. **Fase 5 concluída (27/11/2026):** (a) **Justificativa de falta**: o aluno justifica pelo **Histórico e faltas** do app (motivo + foto/PDF opcional no bucket `documentos`, pasta do aluno, `justificativa-*`) até `justificativa_prazo_dias` (15) depois da viagem; a SEMEDUC analisa em **Justificativas e trocas** (/painel/solicitacoes); aprovada, `frequencia.resultado` vira `justificada`; recusada, o aluno pode enviar outra dentro do prazo. (b) **Exceção de data** ("Trocar horário num dia"): o aluno pede outra ida e/ou volta (mesma cidade, volta depois da ida) para uma data de hoje até `excecao_antecedencia_max_dias` (60); aprovada, no sentido pedido só vale a viagem da exceção naquela data (`motivo_bloqueio` e `minhas_viagens`); o aluno pode cancelar enquanto a data não passou. Uma por aluno e data. O aluno é avisado no celular. (c) **Faltas** (/painel/faltas) para SEMEDUC e SEMTRANSP: não justificadas, em análise e justificadas, com período, cidade e busca. (d) Pedido de passe aprovado/recusado avisa o aluno **por e-mail**.
21. **Fase 6 — relatórios e gestão (27/11/2026):** página **Relatórios** (/painel/relatorios) com filtros e **Baixar Excel** (/api/relatorios, `exceljs`), definidos em `src/lib/relatorios.ts` (tela e Excel usam a mesma definição; agregação em funções do banco). SEMEDUC: alunos ativos (por instituição/curso/turno), faltas por aluno (ranking com justificadas e "não retornou"), matrículas vencendo e uso real × rotas liberadas. SEMTRANSP: ocupação média por viagem e dia da semana (viagens que já saíram), previsão de lotação (alunos com a viagem liberada × lugares da escala semanal), km rodado (ônibus que fez a viagem × km + **km do retorno vazio**, campo novo em Viagens modelo) e vencimentos da frota. **Alertas só no painel** (Início e Painel do dia da SEMTRANSP): CNH, vistoria e licenciamento vencidos ou vencendo em `alerta_vencimento_dias` (30), e viagens de hoje/amanhã com excesso de reservas. **Auditoria** (/painel/auditoria): o Admin vê tudo; SEMEDUC e SEMTRANSP veem só as tabelas delas (em contas de acesso, só alunos ou só motoristas), pela RLS `auditoria_ler`.
22. **Ícones e telas de acesso (30/11/2026):** cada app tem ícone próprio (`scripts/gerar-icones.mjs`, desenhos SVG renderizados com o sharp): **aluno** azul com ônibus e chapéu de formatura (`/icones/aluno-*`), **motorista** laranja com volante (`/icones/motorista-*`); o site usa o ônibus azul (`/icones/icone-*`). Manifestos, ícone do iPhone e favicon de cada área vêm de `metadadosApp()` em `src/lib/manifestos.ts` (arquivos com `?v=2` para o celular trocar o ícone guardado). As telas de acesso usam `CascaAuth` (`src/app/(auth)/casca-auth.tsx`), com a cor de cada área pelo endereço: aluno azul, motorista laranja, SEMEDUC verde, SEMTRANSP roxo e Administração grafite.
23. **Cor de cada área também depois do login (30/11/2026):** `data-tema` no layout do painel (`semeduc`, `semtransp`, `admin`) e no app do motorista (`motorista`) troca a paleta `azul-*` (variáveis em `globals.css`) pela cor da área: SEMEDUC verde, SEMTRANSP roxo, Administração grafite, motorista laranja; o aluno fica no azul. O fim do degradê do menu lateral usa `--tema-fundo`. Barra do celular do motorista em laranja. Prévia local em /dev/temas.
24. **Admin entra em todas as áreas (30/11/2026):** com o CPF do Admin (000.000.001-91) e a senha dele, qualquer página de login (/aluno, /motorista, /semeduc, /semtransp) abre aquela área; a escolha fica no cookie `modo_admin` (apagado ao entrar pela /admin e ao sair) e o sistema trata o Admin como aquele perfil (cor, menu, permissões). No banco, `eh_perfil` deixa o Admin passar onde a SEMEDUC ou a SEMTRANSP passa. Como aluno ou motorista, o Admin entra, mas não tem reservas nem viagens escaladas (não tem cadastro de aluno nem de motorista). Pela /admin continua só Usuários e senhas e Auditoria.
25. *(Substituído pelo item 33.)* **Pontos de embarque e/ou desembarque (30/11/2026):** `pontos.embarque` e `pontos.desembarque` (padrão: os dois). Em Italva, embarque = ida e desembarque = volta; na cidade, o contrário. Na reserva, cada pergunta mostra só os pontos que servem para aquilo; a SEMTRANSP marca em Pontos. A ordem segue a rota de embarque; pontos só de desembarque ficam com ordem 500+. Cadastrados os 44 pontos da linha de Itaperuna (listas passadas pela SEMTRANSP; nomes iguais nas duas listas viram um ponto só dos dois tipos).
26. *(Substituído pelo item 33.)* **Ordem do desembarque (30/11/2026):** `pontos.ordem_desembarque` (vazio = usa `ordem`). "Onde vai descer" segue essa ordem; "onde vai embarcar" e a lista do motorista seguem `ordem`. Linha de Itaperuna com as duas ordens conforme as listas da SEMTRANSP.
27. **Viagens criadas 7 dias à frente (30/11/2026):** a rotina `gerar-viagens-dia` passa a `gerar_viagens_dia(7)` (antes 2), para a SEMTRANSP preparar a semana seguinte; a reserva continua abrindo às 00:00 do dia anterior. No Painel do dia, "Gerar viagens" cria até a data escolhida (mínimo 7, máximo 60 dias) e o dia sem viagens mostra "Criar as viagens até dd/mm".
28. **Ônibus escolhido conforme as reservas (30/11/2026):** a SEMTRANSP escolhe o ônibus da viagem no Painel do dia à medida que aparecem reservas; viagem sem ônibus e sem reserva não gera alerta ("a definir"); com reserva e sem ônibus, alerta "escolher ônibus". O primeiro ônibus é o escolhido (`extra = false`), os seguintes são extras; escolher o primeiro numa viagem com prazo já fechado aloca os alunos e avisa. Viagem cuja reserva ainda não abriu aparece como "Reserva ainda não abriu" e o prazo como "abre dd/mm às hh:mm".
29. ~~Juntar viagens do mesmo horário~~ — retirado em 30/11/2026 (gerava confusão; função `juntar_viagens` apagada). Em dia com poucos alunos, a SEMTRANSP escolhe menos ônibus; cada linha continua separada.
30. **Ida e volta casadas (30/11/2026):** ao escolher o ônibus de uma viagem no Painel do dia, o campo "Usar o mesmo ônibus e motorista também na volta/ida" coloca o mesmo ônibus e motorista na viagem do sentido contrário escolhida (mesma cidade e dia; volta depois da ida). Se a viagem par der conflito de horário ou já tiver o ônibus, a viagem principal fica salva e a mensagem diz o que não deu.
31. **Distribuição automática (30/11/2026):** escolher, adicionar ou tirar ônibus no Painel do dia já distribui os alunos (agrupando por ponto); com o prazo aberto, cada reserva nova, troca de ponto ou cancelamento redistribui (gatilho `reservas_redistribuir`) sem avisar ninguém. No fechamento, todos que ainda não foram avisados recebem "Seu ônibus" (`reservas.avisado_em`); depois, só quem mudar de ônibus. Na lista do motorista, "prévia" = prazo ainda aberto (já só com os alunos do ônibus dele). "Distribuir agrupando por ponto" continua para desfazer movimentos manuais.
32. **Ônibus compartilhado (30/11/2026):** no Painel do dia, a caixa "Compartilhar ônibus" (`viagem_dia_onibus.compartilhado`) deixa o mesmo ônibus atender várias linhas do mesmo dia, cidade e sentido, com saída até 30 min de diferença (ex.: idas das 17:00 de Itaperuna). Uma linha nova só entra se a soma dos alunos couber nos lugares (senão "Não cabe"); o motorista é o mesmo (preenchido sozinho; diferente é recusado). Cada linha continua separada para o aluno. Iniciar, localização e encerrar num trecho valem para os outros (gatilhos); a lista do motorista junta as linhas; a distribuição desconta os lugares usados pelas outras linhas (`companheiros()`). Sem marcar, o mesmo ônibus no mesmo horário continua dando conflito. Reservas que chegarem depois podem passar do limite: o painel alerta.

33. **Pontos por viagem (01/12/2026):** os pontos são um **cadastro geral** (nome, cidade Italva/Campos/Itaperuna, endereço, coordenadas, ativo). Em Pontos → **Pontos de cada viagem** a SEMTRANSP escolhe, para cada viagem modelo, os pontos de **embarque** e de **desembarque** e a ordem (subir/descer, tirar, adicionar um ou todos os que faltam, copiar de outra viagem da mesma cidade e sentido). Tabela `viagem_pontos` (viagem_modelo_id, ponto_id, tipo, ordem). Ida: embarque em Italva, desembarque na cidade; volta: o contrário. Na reserva o aluno só vê os pontos daquela viagem (`pontos_das_viagens`, conferido em `reservar` por `ponto_na_viagem`); lista do motorista, distribuição nos ônibus, aviso "ônibus no ponto" e lista do Painel do dia seguem a ordem da viagem (`ordem_ponto`). Ponto que muda de cidade sai das viagens. As colunas antigas de pontos (linha, embarque, desembarque, ordem, ordem_desembarque) ficam no banco, sem uso na tela; os pontos existentes foram levados para as viagens com a ordem de antes. O painel alerta viagens ativas sem pontos de embarque ou de desembarque.

34. **Linhas (01/12/2026):** cada **linha é um ônibus**: a ida (`viagens_modelo` com sentido ida) e, se tiver, **a sua própria volta** (`volta_modelo_id`, uma volta por linha, índice único; vazio = volta vazio). A volta leva o nome da linha (nome único por cidade **e sentido**). Tela **Linhas e horários** (antiga Viagens modelo): uma tabela de linhas por cidade e o formulário da linha com ida e volta juntas (saída, duração, km e prazo de cada trecho; "pode adiantar 20:30"; desmarcar "tem volta" apaga a volta); "Horário avulso" para volta sem linha, a 20:30 condicional e deslocamento vazio. O ônibus e o motorista da ida entram **sozinhos na volta da linha** (gatilho `parear_onibus_da_linha`: escala, Painel do dia, troca de motorista, retirada; `copiar_escala_para_dia` também puxa o da ida). **Juntar linhas** num ônibus (Compartilhar) vale para a ida e a volta: se não couber na volta ("Na volta das 22:00 (linha): Não cabe…"), a ida também não junta. **Para o aluno**, as voltas do mesmo horário e cidade são **uma escolha só** ("VOLTA 22:00", `mesmo_horario`): liberar uma volta nas rotas do aluno libera as do mesmo horário (Rotas liberadas mostra uma caixa por horário), a exceção de data vale pelo horário, e o **ponto de embarque escolhido decide a linha** (`reservar_no_horario`; ponto em várias linhas → a com mais lugares livres; trocar o ponto troca de linha). No app, o grupo usa o id `h:<ids>`. Dados de 01/12: CAMPOS MANHÃ → 12:00, CAMPOS NOITE CENTRO → 18:20 (era 18:15), CAMPOS NOITE 28 DE MARÇO → 22:00, ONIBUS IFF → 18:30 (era 18:20), ONIBUS UNIG / REDENTOR E IPE / FUNDAÇÃO E SENAI → cada uma com a sua volta 22:00 (podem adiantar); as demais sem volta.
35. **Volta 20:30 com permissão da logística (01/12/2026, substitui a liberação do item 17):** no Painel do dia, as linhas "pode adiantar" têm a caixa **Permissão para adiantar rota**; uma por dia (`viagens_dia.adiantar_2030`, `definir_adiantar_2030`; marcar outra tira a anterior; não muda depois de liberada; o motorista da linha é avisado). Só o **motorista dessa linha** vê e libera; o ônibus é o da linha e o mínimo é calculado sobre **todas as voltas das 22:00 de Itaperuna** (`voltas_22_do_dia`, `situacao_22`): **reservas das 22:00 − reservas da 20:30 ≤ lugares dos outros ônibus das 22:00** (sem isso não libera). Qualquer aluno com uma volta 22:00 de Itaperuna pode reservar a 20:30. Ao confirmar, o ônibus deixa as 22:00; a volta da linha dele fica sem ônibus, é cancelada (sem aviso de cancelamento) e quem ficou nela passa para as outras linhas das 22:00 (de preferência a que tem o ponto do aluno), recebendo "Seu ônibus". O resto (prazo 20:00, cancelamento sem o mínimo) segue o item 17.
36. **Dias com transporte de cada aluno (02/12/2026):** `alunos.dias_semana` (1 = segunda … 7 = domingo; vazio = todos os dias da viagem). Fora desses dias o aluno não reserva (`motivo_bloqueio` → `fora_dos_dias`) e a viagem nem aparece no app; com **troca de horário aprovada** para a data, naquele sentido, vale. A Educação marca os dias na ficha do aluno ("Dias com transporte"; mostra também os dias escritos no pedido). O pedido de passe guarda os dias como texto, igual às planilhas ("Seg, Ter, Qua"): as planilhas já traziam, e o **cadastro novo** (/cadastro) pede os dias (obrigatório, seg a sáb). Aprovar o pedido copia os dias para o aluno (`diasDoTexto` em `src/lib/dias.ts`; no banco, `dias_do_texto`); os alunos já aprovados receberam os dias do pedido deles. A previsão de lotação conta cada aluno só nos dias dele; o lembrete de reserva respeita (usa `motivo_bloqueio`).
37. **Horários no cadastro novo (02/12/2026):** em /cadastro, depois da cidade e do turno, o aluno escolhe a **linha da ida** (as idas daquele turno na cidade: manhã até 9h59, tarde 10h–14h59, noite a partir das 15h, integral todas) e o **horário da volta** (um por horário), ou "não vou usar" (pelo menos um dos dois). Fica em `pre_cadastros.ida_modelo_id`/`volta_modelo_id`, aparece no cartão do pedido ("Horários escolhidos") e, ao aprovar, vira rota liberada do aluno (`aluno_viagens`); a Educação ajusta depois na ficha.
38. **QR vale até o motorista encerrar (02/12/2026):** para pontos sem sinal, a leitura do QR vale do início da janela (`qr_janela_antes_min`, 60 min antes da saída) **até o motorista encerrar o trecho daquele ônibus** (ou o encerramento automático, `auto_encerrar_horas`); o parâmetro `qr_janela_depois_min` foi apagado. O aluno lê dentro do ônibus quando o sinal voltar, antes de descer. Lido depois da saída, a distância tolera 25 m por segundo de atraso da última posição do motorista (ônibus andando). Depois de encerrar: "O motorista já encerrou esta viagem". `fim_embarque()` dá o fim da janela para a tela do aluno.
39. **Motorista troca de ônibus pelo app (02/12/2026):** na tela da viagem, **Trocar de ônibus** (motivo obrigatório: defeito mecânico, pneu, ar-condicionado, acidente ou outro) escolhe outro ônibus ativo (`onibus_para_troca` mostra os lugares e se já está em outra viagem no horário). `trocar_onibus_motorista` troca o ônibus no trecho escolhido e nos **seguintes do dia** do mesmo motorista com o mesmo ônibus (e nas linhas que dividem o ônibus compartilhado); os alunos continuam no trecho (a lista vai junto), o QR do ônibus novo passa a valer e o do antigo responde "Seu ônibus é o prefixo X"; conflito de horário é recusado; ônibus menor que a lista troca e avisa o motorista para chamar a logística. Alunos que já sabiam o ônibus e não embarcaram recebem "Seu ônibus mudou" (`onibus_alterado`). Fica gravado em `viagem_dia_onibus` (`onibus_trocado_de`, `troca_motivo`, `trocado_em`) e o Painel do dia mostra "trocado" com o ônibus anterior e o motivo. Durante a troca, `app.troca_onibus_de` faz o conflito de horário ignorar o ônibus antigo e o par ida/volta da linha não é refeito.
40. **Permissão para adiantar fica na volta das 22:00 (02/12/2026, ajusta o item 35):** `viagens_dia.adiantar_2030` é marcado na **volta das 22:00** da linha (marcar a ida continua aceito e vale para a volta dela; `volta_pode_adiantar`). O ônibus e o motorista que liberam a 20:30 são os **dessa volta** (`linha_adiantar_2030` devolve a volta; o nome mostrado é o da linha), então funciona também quando a logística põe o ônibus só na volta. No Painel do dia, as caixas (faixa do topo de Itaperuna e detalhe da viagem) ficam nas voltas das 22:00; o selo "adianta 20:30" aparece na volta.
41. **Troca da volta depois do prazo (02/12/2026):** o aluno com uma volta reservada hoje (ex.: ONIBUS IFF 18:30) pode trocar por uma **volta mais tarde do mesmo dia e cidade** (ex.: 22:00) **depois do prazo e até 30 min antes da saída da volta dele** (parâmetro `troca_volta_ate_min`), **se houver vaga** (lugares dos ônibus da volta nova menos os alunos; `lugares_livres` desconta as linhas do ônibus compartilhado). Na tela Hoje aparece o cartão "Vai ficar até mais tarde?" (só quando dá) que leva a **/app/trocar-volta**: escolhe o horário e o ponto de embarque, e o ponto decide a linha (a com mais vaga). `trocar_volta_tardia` cancela a reserva antiga (sem falta), cria a nova já no ônibus com mais lugar (de preferência um que já pare no ponto) e avisa "Seu ônibus". Sem vaga: recusa e o aluno continua na volta dele. Opções em `voltas_para_troca()`; não vale para a 20:30 condicional nem depois de embarcar. Antes do prazo, a troca é a normal (cancelar e reservar).
42. **Mensagem do motorista para os alunos (03/12/2026):** no app do motorista, em **Notificações**, o "Enviar teste" deu lugar à caixa **Enviar mensagem** (o aluno continua com o teste). O motorista escolhe um trecho de hoje dele ainda não encerrado (`trechos_para_mensagem`, com quantos alunos), escreve até 300 letras (ou toca numa mensagem pronta) e envia: `mensagem_motorista` grava um aviso (`evento = mensagem_motorista`, título "Motorista do ônibus X (hh:mm)") para cada aluno com reserva ativa no ônibus dele naquele trecho (e nas linhas que dividem o ônibus compartilhado). Chega por push (urgente) e fica em Avisos. Só o motorista do trecho envia; espera de 20 s entre mensagens.
43. **Caixa de entrada do aluno em Notificações (03/12/2026):** o aluno não tem mais "Enviar teste". A tela **Notificações** do aluno tem **Mensagens**: abas Todas / Não lidas / Lidas, tocar numa mensagem abre o texto e marca como lida (`marcar_aviso_lido`), **Marcar lidas** (`marcar_avisos_lidos`) e **Limpar caixa** (`limpar_avisos`: preenche `notificacoes.oculta_em`; o registro continua guardado, só some da caixa e do contador). A antiga tela /app/avisos redireciona para /app/notificacoes (o item Avisos saiu do menu; o contador de não lidas fica em Notificações e no sininho); as notificações push e o atalho do app abrem Notificações.
44. **Alunos: cidade e relatório (04/12/2026):** a lista de Alunos (Educação) mostra a **Cidade** depois de Instituição/curso: Campos, Itaperuna ou Ambos, pelas **rotas liberadas** do aluno (sem rota, pela cidade da instituição do curso; `cidadeDoAluno` em `src/app/painel/alunos/consulta.ts`), e tem o filtro de cidade (Campos e Itaperuna incluem quem usa as duas). **Gerar relatório (Excel)** baixa os alunos da busca atual (nome/CPF, situação, cidade) por /api/alunos/relatorio: nome, CPF, telefone, e-mail, cidade, instituição, curso, turno, período, dias com transporte, rotas liberadas, validade da matrícula e situação (aluno com dois cursos = duas linhas). A planilha usa o mesmo padrão dos relatórios (`respostaExcel` em `src/lib/excel.ts`).
45. **Busca e filtros sem botão (14/12/2026):** nas telas do painel com busca ou filtro (Alunos, Pedidos de passe, Faltas, Auditoria, Relatórios e a data do Painel do dia) a lista muda enquanto se digita ou ao escolher uma opção (`FiltroAutomatico` em `src/components/filtro-automatico.tsx`: 0,3 s depois da última letra; data só com o ano completo). Não há mais "Buscar", "Filtrar", "Aplicar" nem "Ver". O /continuar do aluno segue com botão (as buscas sem resultado são limitadas por conexão).
46. **Troca de página que travava (14/12/2026):** no Next 15.5, uma resposta grande que chega em pedaços às vezes deixava a troca "carregando" para sempre (apagar a busca não voltava a lista; abas não abriam). `src/instrumentation-client.ts` entrega as respostas de navegação (`text/x-component`) só inteiras. Ao atualizar para o Next 16, testar sem esse arquivo.

47. **Renovação da matrícula pelo app (14/12/2026):** a partir de `renovacao_antecedencia_dias` (30) dias antes do vencimento, ou depois de vencida, o aluno envia o comprovante novo em **Renovar matrícula** (/app/renovar-matricula; cartão na tela Hoje e item do menu), com observação opcional do que mudou. Arquivo no bucket `documentos`, pasta do aluno, `renovacao-*`; um pedido pendente por vez (`renovacoes_matricula`, `enviar_renovacao`). A SEMEDUC analisa em **Solicitações dos alunos** (antiga "Justificativas e trocas", /painel/solicitacoes, aba Renovação de matrícula): aprovar pede a **nova validade** (depois da atual e em até 2 anos), troca o comprovante do cadastro e apaga o antigo; recusar pede motivo e apaga o arquivo enviado (`analisar_renovacao`). O aluno é avisado no celular e pode enviar outro. Os avisos de vencimento (15 e 5 dias antes e no dia seguinte) abrem essa tela e não vão para quem já enviou. Curso, dias e rotas que mudaram são ajustados pela SEMEDUC na ficha do aluno.
48. **Aulas Excepcionais (14/12/2026):** as linhas ficam só de segunda a sexta; em /painel/aulas-excepcionais a SEMTRANSP libera **sábados e domingos** avulsos (calendário do ano, vários de uma vez; sábado letivo, ENEM, provas), com motivo, as idas e voltas que vão rodar e **quem reserva**: só quem já tem a rota (padrão) ou todos os alunos com rota na mesma cidade (`para_todos`). Tabela `aulas_excepcionais` (uma linha por data, `viagens` = ids das viagens modelo); `viagem_opera_em(modelo, data)` substitui a conferência do dia da semana em `gerar_viagens_dia`, `sincronizar_viagens_do_modelo`, `minhas_viagens` e `pedir_excecao`. Na data liberada os "dias com transporte" do aluno não impedem (`motivo_bloqueio`). Até 7 dias à frente a viagem nasce ao liberar; depois, pela rotina. Reserva, prazo e pontos são os normais da linha; o ônibus é escolhido no Painel do dia (a escala semanal não tem esse dia). Alterar/retirar cancela as reservas das viagens que saíram, sem falta, com aviso; liberar de novo reabre. Feriado ou recesso geral não pode ser liberado. A volta 20:30 não funciona nesses dias.
49. **Pedido aprovado pode voltar para análise (29/12/2026):** quem aprova é a **Educação**. Um pedido com `status = pendente` e `aluno_id` preenchido é de aluno que já tem login (selo "já tem acesso"); enquanto isso `alunos.situacao = pendente` (entra no app, mas não reserva). Aprovar de novo só reativa e atualiza validade/e-mail: mantém senha, documentos, curso e rotas; quem já entrou é avisado no app, quem nunca entrou recebe o e-mail do primeiro acesso. Recusar deixa o aluno inativo, sem apagar o login. Os 42 pedidos aprovados pelo Admin até 28/12/2026 voltam para análise por `scripts/voltar-pedidos-para-analise.mjs` (simula por padrão; `--gravar`; `--desfazer <arquivo>`).
