# Formulário de anotação por rótulo

Site em que pessoas validam **descrições de rótulos de classificação** e **mensagens de chat da Twitch** (português). Cada rótulo tem uma página: contexto, descrição original e expandida lado a lado, seis critérios de comparação (−2 a +2) e a lista de mensagens do rótulo (escala de concordância de −2 a +2).

## Como funciona

- **Site estático**: um único `index.html` (CSS e JS embutidos, sem build), publicado no GitHub Pages. O TCLE fica em `conteudo/tcle.html`.
- **Banco no Supabase**: o site só chama três funções RPC com a chave anon: `listar_anotadores`, `entrar` e `salvar`. Todas as tabelas têm RLS ligado e nenhum acesso direto para o anon. As mensagens ficam **só no banco**: `entrar` devolve apenas os itens atribuídos à pessoa.
- **Uma página por rótulo**, de cima para baixo:
  1. **Contexto** do domínio de origem e do domínio de destino (em português).
  2. **Descrição original e descrição expandida**, lado a lado e identificadas.
  3. **Seis critérios** que comparam as duas descrições, numa escala de −2 (original muito superior) a +2 (expandida muito superior).
  4. **Mensagens** do rótulo, reanotadas com a descrição expandida como definição, na escala de −2 a +2 (−2 Discordo totalmente … +2 Concordo totalmente), com a mesma pergunta das rodadas anteriores.
- **Fluxo**: TCLE → escolha do nome (sem senha) → uma página por rótulo → página final com o que ficou sem resposta. Cada resposta é salva na hora. Se a internet cair, as respostas ficam guardadas no navegador e são reenviadas sozinhas. Se o servidor recusar uma resposta, aparece o erro real (status HTTP e mensagem) e as outras continuam sendo salvas.
- **Textos editáveis no banco, sem mexer no código**: descrições, critérios, contexto, instruções, a pergunta das mensagens e os textos das escalas.

## Arquivos

| Arquivo | Para que serve |
|---|---|
| `index.html` | o site (edite só `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `VERSAO`) |
| `conteudo/tcle.html` | texto do TCLE (**provisório**: troque pelo aprovado) |
| `scripts/importar.py` | gera o SQL de carga a partir dos CSVs |
| `data/rotulos.csv` | rótulos de exemplo, com descrição original e expandida (**fictícios**) |
| `data/mensagens.exemplo.csv` | 16 linhas fictícias (15 mensagens e 1 repetição) para teste |
| `tests/` | testes do importador e roteiro Playwright (os testes SQL ficam com o guia privado) |

## Como colocar no ar (resumo)

1. Criar um projeto novo no Supabase (um projeto por rodada).
2. Criar o banco pelo SQL Editor, com os arquivos SQL do guia privado da equipe.
3. Cadastrar os anotadores, importar rótulos e mensagens (`scripts/importar.py`) e distribuir as mensagens.
4. Conferir a integridade e as permissões.
5. Preencher `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `VERSAO` no `index.html`, trocar o TCLE provisório e publicar no GitHub Pages (branch `main`, pasta raiz).

Os comandos de administração (cadastro, distribuição, conferência, troca de textos e exportação) ficam no guia privado da equipe, fora deste repositório.

## Testes
```bash
tests/rodar_tudo.sh                 # tudo
python3 -m unittest discover -s tests   # importador
node tests/e2e/roteiro.mjs          # navegador, com RPC simulada (precisa de: npm i playwright && npx playwright install chromium)
```

## Premissas
- Os mesmos anotadores avaliam todos os rótulos. Cada pessoa avalia as descrições (critérios) somente nos rótulos em que tem mensagens atribuídas. Com dois anotadores, cada mensagem vai para os dois.
- Todas as mensagens de um rótulo aparecem na mesma página, com rolagem. Se uma pessoa tiver mais de 30 mensagens num rótulo, elas são paginadas de 30 em 30 dentro da página do rótulo, e o cabeçalho continua no topo da página.
- Não há mensagens de controle nem rodadas por sufixo de tabela. Um projeto Supabase novo atende uma rodada.
- A ordem das mensagens é embaralhada de forma fixa **por pessoa**: `md5(item || 'ordem' || anotador)`. Incluir o anotador faz as duas pessoas que leem o mesmo item o verem em posições diferentes.
- O equilíbrio do sorteio é pelo total de itens de cada pessoa, não por rótulo.
- O anon só tem execute nas três funções do site. O papel `authenticated` não recebe nada, porque o site não tem login.
- A tabela `configuracao` (fora do modelo original) guarda a pergunta padrão das mensagens e os extremos da escala delas, para que fiquem editáveis num único lugar.
- Respostas não são obrigatórias. Ao entrar, o site abre no primeiro rótulo que ainda tem item sem resposta.
