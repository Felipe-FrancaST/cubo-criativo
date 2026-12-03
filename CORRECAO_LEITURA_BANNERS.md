# Correção de leitura dos banners — 03/12/2026

Base: cubo-criativo-correcao-salvar-banners.zip.

Sintoma: GET /api/admin?action=home-banner devolve 503 e mensagem terminada em `{}`. O bloqueio de edição da versão anterior impedia o acesso quando a leitura retornava um erro opaco. A causa exata no Storage de produção não foi observada.

- Leitura alternativa autenticada no servidor, via REST do Supabase Storage, quando o SDK não fornece diagnóstico confiável. Credenciais permanecem no servidor; sem redirecionamentos e com limite de tempo.
- Reconhecimento de respostas de arquivo ausente, incluindo HTTP 400 com status 404 no JSON. Quando a falha permanece ambígua, consulta o índice do Storage e só considera configuração ausente se a listagem concluir com sucesso e não contiver o arquivo.
- Mantém os banners cadastrados, a tabela legada e os padrões locais. Não transforma falha explícita de acesso ou indisponibilidade em autorização para sobrescrever.
- Mensagens de erro mais informativas (incluindo status/código quando disponíveis), em vez de `{}`.
- Mantém as correções de salvamento anteriores e a autorização de gerente.

Sem migração SQL. Publicar na Vercel; abrir Banners do site, conferir prévias, alterar e salvar; recarregar painel e página inicial. Caso persista, consultar Vercel Logs `[home-banner/admin]` ou DevTools > Network > home-banner > Response; não compartilhar tokens ou cabeçalhos de autorização.

Validação local: testes direcionados com Storage/HTTP simulados; importação do SDK substituída temporariamente para execução de testes, pois as dependências não estão disponíveis. Sem build, teste visual ou acesso à Supabase de produção.
