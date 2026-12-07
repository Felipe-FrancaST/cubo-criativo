# Controle VIP — Prêmio D20 (07/12/2026)

## Instalação
1. Faça backup do banco de dados.
2. Execute `supabase/migrations/20261207_vip_premios.sql` no SQL Editor da Supabase (uma transação). A tabela existente `vip_present_rolls` e as colunas de escopo dos cupons devem estar instaladas. Caso o SQL falhe, não publique o código antes de resolver a migração.
3. Publique o projeto atualizado na Vercel.
4. Confira `RESEND_API_KEY`, `RESEND_FROM`, `ORDER_EMAIL_TO` nas variáveis de produção. A última aceita destinatários separados por vírgula/ponto e vírgula; são os mesmos usados nas notificações administrativas dos pedidos.

## Uso
- Administração > Controle VIP > Prêmio: configure faces 1–20, desconto percentual, valor fixo ou sem cupom, validade individual em dias, ou aplique o mesmo prazo a todos. O padrão conserva as recompensas anteriores e 45 dias de validade.
- O 20 sempre mantém a miniatura personalizada exclusiva, com cupom adicional opcional.
- Cupons de D20 são pessoais, de uso único (`max_uses = 1`), escopo `both`. Cupons antigos de D20 passam ao escopo total, sem alterar valor, validade ou histórico. O desconto incide no subtotal, não no frete; é mantido o mínimo de R$ 0,01 do pagamento.
- A emissão da rolagem e do cupom ocorre na mesma transação com trava por assinante/ciclo. Alterações administrativas afetam novas rolagens, não recompensas já registradas.
- Assinatura, renovação, upgrade (desconto sobre a diferença de preço), produtos e personalizados aceitam o cupom nos fluxos existentes de Pix e cartão. O servidor revalida o cupom no pagamento.
- Ao solicitar o prêmio físico, o servidor registra a solicitação e tenta enviar um e-mail pelo Resend. Administração > Pedidos > Prêmios VIP lista pedidos de prêmio pendentes, sem lançá-los como vendas. A navegação exibe a quantidade pendente (consulta a cada 45 segundos). O operador pode marcar atendido ou reenviar o aviso não confirmado. O registro permanece mesmo se o e-mail falhar.
- Não alteramos a lógica geral de consumo de cupons após pagamento; tentativas de pagamento concorrentes/repetidas seguem as regras preexistentes. O Resend usa uma chave de idempotência por solicitação; se o serviço confirmar o envio mas o banco não registrar a confirmação, uma repetição fora da janela de idempotência pode enviar outro e-mail.

## Validação
49 testes direcionados aprovados (9 novos). Sintaxe dos módulos JS e 8 componentes JSX validada. Não foram executados build Vite, navegação real, SQL em banco PostgreSQL/Supabase nem envio real de e-mail/pagamento. Verificar em ambiente de teste antes de usar com clientes.
