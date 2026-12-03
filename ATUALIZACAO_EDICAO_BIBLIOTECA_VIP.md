# Edição e exclusão de peças VIP

Base: versão `cubo-criativo-galeria-vip-multiplas-fotos.zip`.

- Em Controle VIP > Biblioteca, todos os cards filtrados oferecem edição e exclusão; a lista duplicada de até 18 peças foi removida.
- A edição altera nome, descrição, categoria, ciclo, ordem de exibição e galeria de até 12 fotos em um único cadastro. O ID e o estado ativo são mantidos. O primeiro arquivo é a capa.
- A exclusão exige confirmação em modal e permissões de gerente. A API consulta `vip_mini_selections` antes de excluir ou alterar o ciclo/vaga de uma peça. Se já houver escolha registrada, bloqueia a operação; se a consulta falhar, não realiza a alteração. Os arquivos do Storage não são apagados, pois podem ser reutilizados em outros ciclos.
- A consulta e a mutação são operações separadas; não constitui uma proteção transacional contra escolhas simultâneas.
- Não há nova migração SQL; pressupõe a aplicação das migrações anteriores de Construção e Galeria VIP.

Validação local: 7 novos testes de edição/exclusão e 13 testes de categorias/galerias aprovados. A suíte direcionada ampliada teve 31 aprovações e duas falhas de ambiente/base (SQL_NIVEIS_ADMIN.sql ausente e dependências de teste de UI não instaladas). Não houve build, teste visual ou acesso à Supabase de produção.
