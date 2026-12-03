# Correção do salvamento de banners — 03/12/2026

Base: versão com edição e exclusão da Biblioteca VIP.

O código anterior só configurava o MIME `application/json` quando criava o bucket `site-assets`. Um bucket existente restrito a imagens podia aceitar o envio das fotos e rejeitar `home-banners/config.json` no salvamento. Agora o servidor acrescenta apenas `application/json` quando necessário, mantendo os demais tipos, a visibilidade e o limite de tamanho existente. Não torna um bucket privado público. A validação de gerente continua obrigatória. Nenhuma migração SQL é necessária.

A API distingue falhas de leitura, preparação do bucket, autorização do envio e gravação. Falhas reais de acesso não são tratadas como arquivo ausente. O painel impede alterações quando não consegue carregar a configuração atual, permite tentar novamente e conserva o rascunho quando o salvamento falha. O banner anterior permanece como contingência.

Após publicar na Vercel, abrir Administração > Banners do site, escolher imagens para computador e celular, salvar, recarregar o painel e conferir a home nos dois tamanhos de tela. Se houver falha, conferir a mensagem do painel, a aba Network > Response (não compartilhar cabeçalhos ou tokens) e os logs `[home-banner/admin]` da Vercel.

Validação: 38 testes direcionados aprovados (7 novos), usando clientes de Storage simulados e substituição temporária da importação SDK indisponível. Sintaxe dos módulos JS validada. Não executado build completo, teste visual nem conexão com Supabase de produção. A captura de tela não contém a resposta da API; a causa exata do 500 em produção ainda não foi confirmada.
