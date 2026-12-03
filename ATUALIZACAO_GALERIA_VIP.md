# Galeria dos planos VIP — várias fotos por peça

Base: versão `cubo-criativo-correcao-console.zip`.

## Publicação
1. Faça backup da base de produção.
2. Execute `supabase/migrations/20261202_vip_galeria.sql` no SQL Editor. A migração cria `gallery_images` apenas se não existir e não altera o tipo nem as fotos de uma coluna existente.
3. Publique o projeto na Vercel.
4. No painel Controle VIP → Biblioteca, crie uma peça com pelo menos duas fotos ou use **Editar fotos** em uma peça existente. Confirme a capa, recarregue e abra a coleção pública em desktop e celular. Repita para miniatura, boss e construção.

## Comportamento
- Cada peça aceita até 12 fotos de até 10 MB cada. A primeira é a capa; é possível adicionar em lotes, remover e reordenar com mouse ou teclado (Alt + setas). O banco guarda a lista em ordem; registros antigos que só possuem capa continuam funcionando.
- A API não salva mais somente a capa se a coluna de galeria estiver indisponível. Um erro explícito permite corrigir a configuração sem falsa confirmação.
- A edição de fotos não altera o identificador da peça, ciclo, tipo, atividade ou limites do plano. Arquivos antigos não são apagados fisicamente do Storage, pois outros ciclos podem compartilhar URLs.
- Coleção acima dos planos, filtros por categoria, uma peça por card, navegação de fotos no card, visualizador com miniaturas laterais no desktop e tela cheia no celular. Troca de fotos e de peças independentes na galeria pública.

## Validação local
43 testes direcionados aprovados (7 novos), sintaxe JSX e JavaScript conferida. Sem acesso ao registro npm, ao banco de produção ou ao navegador com o aplicativo executando; build e testes de interação visual pendentes.
