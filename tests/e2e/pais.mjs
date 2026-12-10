// Roteiro Playwright da avaliação dos pais (/pais/) com RPC do Supabase simulada.
// Rodar:  node tests/e2e/pais.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = await import('playwright')); }

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORIGEM = 'http://pais.test';
const API = 'https://projeto-teste.supabase.co';
const CAMPOS = ['falta_esquerda', 'falta_direita', 'excesso_esquerda', 'excesso_direita', 'observacao'];

function criarBackend() {
  const TITULOS = ['Combina com a plataforma', 'Vai direto ao ponto', 'Vai direto ao ponto', 'Deixa claro o limite', 'Deixa claro o limite',
    'Cobre diferentes situações', 'Mantém o sentido', 'Fácil de usar'];
  const criterios = TITULOS.map((nome, i) => ({ id: i + 1, nome, descricao: `Afirmação ${i + 1}.` }));
  // lados fixos por pessoa e rótulo (o servidor real sorteia; aqui basta ser fixo)
  const ladoOriginalEsq = (a, r) => (a + r) % 2 === 0;
  const textos = { 1: ['ORIG-1', 'EXPA-1'], 2: ['ORIG-2', 'EXPA-2'], 3: ['<img src=x onerror="window.__xss=1"> <b>negrito?</b> & "aspas"', 'EXPA-3 ' + 'longo '.repeat(200)] };
  const nomes = { 1: 'APOLOGIA', 2: 'EROTIZAÇÃO', 3: 'VULGARIDADE' };
  const config = {
    contexto: 'Considere o contexto da plataforma Twitch.\n\nNeste contexto, buscamos identificar conteúdos.\n\nNesta avaliação, apresentaremos categorias.\n\nAo realizar a avaliação, considere memes, gírias e ironia.',
    escala_1: 'A descrição da esquerda é muito superior', escala_2: 'A descrição da esquerda é superior', escala_3: 'Ambas são equivalentes',
    escala_4: 'A descrição da direita é superior', escala_5: 'A descrição da direita é muito superior',
    instrucao_criterios: 'Para cada pergunta abaixo, escolha uma das opções.',
    instrucao_abertas: 'As perguntas abaixo são opcionais.',
    pergunta_falta_esquerda: 'Você sentiu falta de algo na descrição da esquerda?',
    pergunta_falta_direita: 'Você sentiu falta de algo na descrição da direita?',
    pergunta_excesso_esquerda: 'Tem algo que não deveria estar na descrição da esquerda?',
    pergunta_excesso_direita: 'Tem algo que não deveria estar na descrição da direita?',
    pergunta_observacao: 'Alguma outra observação?',
  };
  const b = { criterios, config, criterioRecusado: null, offline: false, falhas500: 0, chamadas: [],
              criterio: new Map(), aberta: new Map() };
  b.tratar = (funcao, corpo) => {
    b.chamadas.push({ funcao, corpo });
    if (funcao === 'pais_listar') return [200, [1, 2, 3, 4, 5].map(i => ({ id: i, nome: `Pai/Mãe ${i}` }))];
    if (funcao === 'pais_entrar') {
      const a = corpo.p_avaliador;
      if (!(a >= 1 && a <= 5)) return [200, null];
      return [200, {
        avaliador: { id: a, nome: `Pai/Mãe ${a}` }, config, criterios,
        rotulos: [1, 2, 3].map(r => {
          const [o, e] = textos[r];
          return { id: r, ordem: r, nome: nomes[r], esquerda: ladoOriginalEsq(a, r) ? o : e, direita: ladoOriginalEsq(a, r) ? e : o };
        }),
        respostas_criterio: [...b.criterio].filter(([k]) => k.startsWith(a + ':')).map(([k, v]) => { const p = k.split(':'); return { rotulo_id: +p[1], criterio_id: +p[2], resposta: v }; }),
        respostas_abertas: [...b.aberta].filter(([k]) => k.startsWith(a + ':')).map(([k, v]) => { const p = k.split(':'); return { rotulo_id: +p[1], campo: p[2], texto: v }; }),
      }];
    }
    if (funcao === 'pais_salvar') {
      const erro = m => [400, { code: '22023', details: null, hint: null, message: m }];
      for (const x of corpo.p_criterios) {
        if (!Number.isInteger(x.resposta) || x.resposta < -2 || x.resposta > 2) return erro('Resposta de critério fora da escala -2 a +2 (resposta ' + x.resposta + ')');
        if (b.criterioRecusado && x.rotulo_id === b.criterioRecusado[0] && x.criterio_id === b.criterioRecusado[1]) return erro('Critério recusado de propósito (teste)');
      }
      for (const x of corpo.p_abertas) if (!CAMPOS.includes(x.campo)) return erro('Campo aberto desconhecido: ' + x.campo);
      for (const x of corpo.p_criterios) b.criterio.set(`${corpo.p_avaliador}:${x.rotulo_id}:${x.criterio_id}`, x.resposta);
      for (const x of corpo.p_abertas) {
        const k = `${corpo.p_avaliador}:${x.rotulo_id}:${x.campo}`;
        if (x.texto.trim() === '') b.aberta.delete(k); else b.aberta.set(k, x.texto.trim());
      }
      return [200, corpo.p_criterios.length + corpo.p_abertas.length];
    }
    return [404, { message: 'função desconhecida' }];
  };
  return b;
}

async function novaPagina(nav, backend, { largura = 1000, altura = 900, contexto } = {}) {
  const ctx = contexto || await nav.newContext({ viewport: { width: largura, height: altura } });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', e => erros.push(e));
  await page.route(`${ORIGEM}/**`, async route => {
    const url = new URL(route.request().url());
    let arq = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname;
    try {
      let corpo = readFileSync(path.join(RAIZ, arq), 'utf8');
      if (arq === '/pais/index.html') corpo = corpo
        .replace(/const SUPABASE_URL = '[^']*'/, `const SUPABASE_URL = '${API}'`)
        .replace(/const SUPABASE_ANON_KEY = '[^']*'/, "const SUPABASE_ANON_KEY = 'chave-anon-de-teste'");
      await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: corpo });
    } catch { await route.fulfill({ status: 404, body: 'não encontrado' }); }
  });
  await page.route(`${API}/**`, async route => {
    const req = route.request();
    const m = new URL(req.url()).pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (!m || req.method() !== 'POST') return route.fulfill({ status: 404, json: { message: 'só RPC' } });
    assert.equal(req.headers()['apikey'], 'chave-anon-de-teste');
    if (backend.offline) return route.abort('internetdisconnected');
    if (backend.falhas500 > 0) { backend.falhas500--; return route.fulfill({ status: 503, json: { message: 'Serviço indisponível (simulado)' } }); }
    const [status, json] = backend.tratar(m[1], JSON.parse(req.postData() || '{}'));
    await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(json) });
  });
  return { page, ctx, erros };
}
const concordar = page => page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).click();
async function entrarComo(page, n = 1, { comecar = true } = {}) {
  await page.goto(ORIGEM + '/pais/');
  await concordar(page);
  await page.getByRole('button', { name: `Pai/Mãe ${n}`, exact: true }).click();
  if (comecar) { await page.getByRole('button', { name: 'Começar a avaliação' }).click(); await page.locator('#r-nome').waitFor(); }
}
const statusSalvo = page => page.locator('#status-salvar', { hasText: 'Tudo salvo' }).waitFor();
const item = (page, chave) => page.locator(`.likert-item[data-chave="${chave}"]`);

const TITULOS_ESPERADOS = ['Combina com a plataforma', 'Vai direto ao ponto', 'Deixa claro o limite', 'Cobre diferentes situações', 'Mantém o sentido', 'Fácil de usar'];
const testes = [];
const teste = (nome, fn) => testes.push({ nome, fn });

teste('TCLE, nomes Pai/Mãe 1 a 5, página Avaliação e página do rótulo na ordem certa', async nav => {
  const b = criarBackend();
  const { page, erros } = await novaPagina(nav, b);
  await page.goto(ORIGEM + '/pais/');
  await page.getByText('Questionário 3 - Avaliação da qualidade da descrição de rótulos da taxonomia').waitFor();
  await page.getByText('Você está sendo convidado(a)').waitFor();
  await page.getByText('Esta avaliação é direcionada para pais de crianças e adolescentes de até 13 anos. Todo o contexto aqui deve ser avaliado considerando este público acessando a plataforma Twitch.').waitFor();
  assert.equal(await page.getByText('TEXTO PROVISÓRIO').count(), 0);
  assert.match(await page.locator('#versao').textContent(), /^v\d{4}-\d{2}-\d{2}-\d+$/);
  assert.ok(await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).isVisible());
  await concordar(page);
  const nomes = await page.locator('#lista-nomes button').allTextContents();
  assert.deepEqual(nomes, ['Pai/Mãe 1', 'Pai/Mãe 2', 'Pai/Mãe 3', 'Pai/Mãe 4', 'Pai/Mãe 5']);
  await page.getByRole('button', { name: 'Pai/Mãe 1', exact: true }).click();
  // contexto em página separada, antes dos rótulos
  await page.getByRole('heading', { name: 'Avaliação' }).waitFor();
  assert.equal(await page.locator('#texto-contexto p').count(), 4);
  await page.getByText('Considere o contexto da plataforma Twitch').waitFor();
  assert.equal(await page.locator('#tela-rotulo').isVisible(), false);
  await page.getByRole('button', { name: 'Começar a avaliação' }).click();
  await page.locator('#r-nome', { hasText: 'APOLOGIA' }).waitFor();
  assert.equal(await page.locator('#prog-rotulo').textContent(), 'Rótulo 1 de 3');
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 24 respondidas');
  // pai 1, rótulo 1: (1+1)%2==0 => original à esquerda
  assert.equal(await page.locator('#r-esquerda').textContent(), 'ORIG-1');
  assert.equal(await page.locator('#r-direita').textContent(), 'EXPA-1');
  await page.getByRole('heading', { name: 'Descrição da esquerda' }).waitFor();
  await page.getByRole('heading', { name: 'Descrição da direita' }).waitFor();
  const e = await page.locator('.desc.esq').boundingBox(), d = await page.locator('.desc.dir').boundingBox();
  assert.ok(Math.abs(e.y - d.y) < 2 && e.x < d.x, 'esquerda e direita lado a lado');
  // nada revela original/expandida em lugar nenhum da página
  for (const n of [0, 1, 2]) {
    const t = (await page.locator('body').innerText()).toLowerCase();
    assert.ok(!/original|expandida/.test(t.replace(/orig-\d|expa-\d/g, '')), 'a tela não menciona original/expandida');
    if (n < 2) { await page.getByRole('button', { name: 'Próximo' }).click(); await page.getByRole('button', { name: 'Avançar mesmo assim' }).click(); await page.waitForTimeout(50); }
  }
  assert.equal(await page.evaluate(() => window.__xss), undefined, 'HTML do banco não é interpretado');
  assert.equal(await page.locator('#r-esquerda img').count() + await page.locator('#r-direita img').count(), 0);
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.locator('#r-nome', { hasText: 'APOLOGIA' }).waitFor();
  // ordem vertical: descrições < comparação < comentários
  const y = async s => (await page.locator(s).boundingBox()).y;
  assert.ok(await y('.cabecalho-rotulo') < await y('#secao-criterios') && await y('#secao-criterios') < await y('#abertas'));
  // 6 critérios com os 5 textos de Kênia; 5 campos abertos opcionais
  assert.equal(await page.locator('#criterios .likert-item').count(), 8);
  const nomesCrit = await page.locator('#criterios .criterio-nome').allTextContents();
  assert.deepEqual(nomesCrit, TITULOS_ESPERADOS);
  assert.equal(await item(page, 'c:1:3').locator('.enunciado').innerText(), 'Afirmação 3.', 'cada afirmação tem a sua escala');
  assert.equal(await page.locator('#criterios .grupo-criterio').count(), 6, 'seis títulos agrupando as afirmações');
  const ops = (await item(page, 'c:1:1').locator('label').allTextContents()).map(x => x.replace(/\s+/g, ' ').trim());
  assert.deepEqual(ops, ['A descrição da esquerda é muito superior', 'A descrição da esquerda é superior', 'Ambas são equivalentes',
    'A descrição da direita é superior', 'A descrição da direita é muito superior']);
  const perguntas = await page.locator('#abertas label').allTextContents();
  assert.deepEqual(perguntas, ['Você sentiu falta de algo na descrição da esquerda?', 'Você sentiu falta de algo na descrição da direita?',
    'Tem algo que não deveria estar na descrição da esquerda?', 'Tem algo que não deveria estar na descrição da direita?', 'Alguma outra observação?']);
  assert.equal(await page.locator('#abertas textarea').count(), 5);
  assert.equal(await page.getByText('Mensagem 1').count(), 0, 'sem mensagens');
  assert.deepEqual(erros, []);
});

teste('o TCLE é sempre a primeira página, mesmo para quem já concordou antes; opções sem números', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await entrarComo(page, 1);
  await page.reload();
  await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).waitFor();
  assert.equal(await page.locator('#tela-rotulo').isVisible(), false);
  await concordar(page);
  await page.getByRole('button', { name: 'Começar a avaliação' }).click();   // já tinha nome salvo: segue sem pedir o nome
  await page.locator('#r-nome').waitFor();
  assert.equal(await page.locator('#criterios .escala .n').count(), 0, 'botões sem número');
});

teste('só teclado: teclas 1 a 5, tradução −2..+2, texto aberto salvo e retomada no primeiro rótulo incompleto', async nav => {
  const b = criarBackend();
  const { page, ctx, erros } = await novaPagina(nav, b);
  await entrarComo(page, 1);
  await item(page, 'c:1:1').locator('input').first().focus();
  for (const k of ['1', '2', '3', '4', '5', '5', '3', '1']) await page.keyboard.press(k);   // 8 afirmações, avança sozinho
  await statusSalvo(page);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TEXTAREA', 'após o último critério o foco vai aos comentários');
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(c => b.criterio.get(`1:1:${c}`)), [-2, -1, 0, 1, 2, 2, 0, -2]);
  assert.equal(await page.locator('#prog-geral').textContent(), '8 de 24 respondidas');
  await page.locator('#abertas textarea').nth(0).fill('Faltou falar de   bebidas  ');
  await page.locator('#abertas textarea').nth(4).fill('Sem observações 😀 <b>x</b>');
  await statusSalvo(page);
  await page.waitForFunction(() => document.querySelectorAll('.estado-item').length > 0);
  assert.equal(b.aberta.get('1:1:falta_esquerda'), 'Faltou falar de   bebidas');
  assert.equal(b.aberta.get('1:1:observacao'), 'Sem observações 😀 <b>x</b>');
  // outra sessão (mesmo "aparelho" novo): volta ao primeiro rótulo incompleto, sem a página Avaliação
  const ctx2 = await nav.newContext({ viewport: { width: 1000, height: 900 } });
  const p2 = (await novaPagina(nav, b, { contexto: ctx2 })).page;
  await entrarComo(p2, 1, { comecar: false });
  await p2.locator('#r-nome', { hasText: 'EROTIZAÇÃO' }).waitFor();
  assert.equal(await p2.locator('#prog-geral').textContent(), '8 de 24 respondidas');
  await p2.getByRole('button', { name: 'Anterior' }).click();
  assert.ok(await item(p2, 'c:1:2').locator('label.marcado').count() === 1, 'resposta marcada ao voltar');
  assert.equal(await p2.locator('#abertas textarea').nth(0).inputValue(), 'Faltou falar de   bebidas');
  assert.equal(await p2.locator('#abertas textarea').nth(4).inputValue(), 'Sem observações 😀 <b>x</b>');
  assert.deepEqual(erros, []);
});

teste('Próximo avisa das faltas e deixa seguir; página final lista pendências com link', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await entrarComo(page, 2);
  await page.getByRole('button', { name: 'Próximo' }).click();
  assert.equal(await page.locator('#dlg-faltam-texto').textContent(), 'Faltam 8 respostas neste rótulo. Avançar mesmo assim?');
  await page.getByRole('button', { name: 'Ficar e responder' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.closest('.likert-item').dataset.chave), 'c:1:1');
  await item(page, 'c:1:1').locator('label').nth(2).click();
  await page.getByRole('button', { name: 'Próximo' }).click();
  assert.match(await page.locator('#dlg-faltam-texto').textContent(), /^Faltam 7 respostas/);
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('button', { name: 'Próximo' }).click(); await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('button', { name: 'Concluir' }).click(); await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('heading', { name: 'Obrigado pela sua participação!' }).waitFor();
  assert.match(await page.locator('#final-resumo').textContent(), /1 de 24 itens de comparação/);
  assert.equal(await page.locator('#final-pendencias li').count(), 3);
  await page.locator('#final-pendencias li').nth(1).getByRole('button').click();
  await page.locator('#r-nome', { hasText: 'EROTIZAÇÃO' }).waitFor();
});

teste('TCLE e contexto reabrem durante a avaliação sem perder o progresso', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await entrarComo(page, 3);
  await item(page, 'c:1:1').locator('label').nth(0).click();
  await page.getByRole('button', { name: 'Ver TCLE com instruções' }).click();
  await page.getByRole('heading', { name: 'TERMO DE CONSENTIMENTO LIVRE E ESCLARECIDO (TCLE)' }).waitFor();
  await page.getByRole('button', { name: 'Voltar à avaliação' }).click();
  assert.equal(await item(page, 'c:1:1').locator('label.marcado').count(), 1);
  await page.getByRole('button', { name: 'Ver contexto da avaliação' }).click();
  await page.getByText('Considere o contexto da plataforma Twitch').waitFor();
  await page.getByRole('button', { name: 'Voltar à avaliação' }).click();
  assert.equal(await item(page, 'c:1:1').locator('label.marcado').count(), 1);
  assert.equal(await page.locator('#prog-geral').textContent(), '1 de 24 respondidas');
});

teste('sem conexão guarda no aparelho e reenvia; erro 4xx não trava a fila e mostra o erro real', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await entrarComo(page, 4);
  b.offline = true;
  await item(page, 'c:1:1').locator('label').nth(1).click();
  await page.locator('#status-salvar', { hasText: 'Sem conexão' }).waitFor();
  assert.equal(b.criterio.size, 0);
  b.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await statusSalvo(page);
  assert.equal(b.criterio.get('4:1:1'), -1);
  // recusa 4xx de um item: o resto segue
  b.criterioRecusado = [1, 3];
  await item(page, 'c:1:2').locator('label').nth(4).click();
  await item(page, 'c:1:3').locator('label').nth(0).click();
  await item(page, 'c:1:4').locator('label').nth(2).click();
  await page.locator('#erro-resumo', { hasText: 'HTTP 400' }).waitFor();
  const resumo = await page.locator('#erro-resumo').textContent();
  assert.match(resumo, /Critério recusado de propósito/);
  assert.doesNotMatch(resumo, /conexão/i);
  await page.locator('#status-salvar', { hasText: '1 resposta recusada' }).waitFor();
  assert.equal(b.criterio.get('4:1:2'), 2); assert.equal(b.criterio.get('4:1:4'), 0); assert.equal(b.criterio.has('4:1:3'), false);
  assert.match(await item(page, 'c:1:3').locator('.estado-item').textContent(), /Não salvo\. Erro do servidor \(HTTP 400\)/);
  // erro 503: tenta de novo sozinho
  b.criterioRecusado = null; b.falhas500 = 1;
  await item(page, 'c:1:5').locator('label').nth(3).click();
  await page.locator('#status-salvar', { hasText: 'Erro do servidor' }).waitFor();
  assert.match(await page.locator('#erro-resumo').textContent(), /HTTP 503/);
});

teste('erro ao entrar (400) mostra status e mensagem, não "sem conexão"', async nav => {
  const b = criarBackend();
  const orig = b.tratar;
  b.tratar = (f, c) => f === 'pais_entrar' ? [404, { code: 'PGRST202', message: 'Could not find the function public.pais_entrar(p_avaliador) in the schema cache' }] : orig(f, c);
  const { page } = await novaPagina(nav, b);
  await page.goto(ORIGEM + '/pais/');
  await concordar(page);
  await page.getByRole('button', { name: 'Pai/Mãe 1', exact: true }).click();
  await page.locator('#erro-resumo', { hasText: 'HTTP 404' }).waitFor();
  assert.doesNotMatch(await page.locator('#erro-resumo').textContent(), /conexão/i);
});

teste('funciona a 360 px sem rolagem horizontal, com descrições longas', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b, { largura: 360, altura: 740 });
  await entrarComo(page, 2);
  await page.getByRole('button', { name: 'Próximo' }).click(); await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('button', { name: 'Próximo' }).click(); await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.locator('#r-nome', { hasText: 'VULGARIDADE' }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 360, 'sem rolagem horizontal');
  const e = await page.locator('.desc.esq').boundingBox(), d = await page.locator('.desc.dir').boundingBox();
  assert.ok(d.y > e.y, 'empilhadas no celular, esquerda primeiro');
  const l = await item(page, 'c:3:1').locator('label').nth(4).boundingBox();
  assert.ok(l.height >= 44 && l.width > 250);
});

const nav = await chromium.launch();
let falhas = 0;
for (const t of testes) {
  try { await t.fn(nav); console.log('  ok -', t.nome); }
  catch (e) { falhas++; console.log('  FALHOU -', t.nome, '\n', e); }
}
await nav.close();
console.log(falhas ? `${falhas} de ${testes.length} testes falharam` : `TODOS OS ${testes.length} TESTES E2E DOS PAIS PASSARAM`);
process.exit(falhas ? 1 : 0);
