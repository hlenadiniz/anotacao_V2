// Roteiro Playwright com RPC do Supabase simulada (não precisa de rede nem de banco).
// Rodar:  node tests/e2e/roteiro.mjs
// Precisa do pacote "playwright" (npm i -D playwright && npx playwright install chromium).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = await import('playwright')); }

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ORIGEM = 'http://anotacao.test';
const API = 'https://projeto-teste.supabase.co';

// ---------------------------------------------------------------- backend simulado
function criarBackend({ mensagensNoPrimeiro = 5 } = {}) {
  const perguntas = [
    { id: 1, texto: 'Este rótulo é bom?', escala_min: 'Discordo totalmente', escala_max: 'Concordo totalmente' },
    { id: 2, texto: 'A descrição é clara, precisa e de fácil compreensão?', escala_min: 'Não atende ao critério.', escala_2: 'Atende pouco ao critério.', escala_3: 'Atende parcialmente ao critério.', escala_4: 'Atende satisfatoriamente ao critério.', escala_max: 'Atende plenamente ao critério.' },
    { id: 3, texto: 'Os critérios de inclusão e exclusão são suficientes?', escala_min: 'Discordo totalmente', escala_max: 'Concordo totalmente' },
  ];
  let n = 100;
  const msgs = k => Array.from({ length: k }, (_, i) => ({ item: ++n, mensagem: `mensagem fictícia ${n} 😀` }));
  const rotulos = [
    { id: 1, ordem: 1, nome: 'Elogio', descricao: 'Mensagem que elogia.', criterios_inclusao: 'Inclua elogios.', criterios_exclusao: 'Exclua ironia.', perguntas, itens: msgs(mensagensNoPrimeiro) },
    { id: 2, ordem: 2, nome: 'Pergunta sobre o jogo', descricao: 'Pergunta sobre o jogo.', criterios_inclusao: 'Inclua dúvidas.', criterios_exclusao: 'Exclua perguntas pessoais.', perguntas, itens: msgs(3) },
    { id: 3, ordem: 3, nome: 'Spam', descricao: 'Mensagem repetitiva.', criterios_inclusao: 'Inclua repetições.', criterios_exclusao: 'Exclua mensagens únicas.', perguntas, itens: [
      { item: ++n, mensagem: '<img src=x onerror="window.__xss=1"> <b>negrito?</b> & "aspas" \'apóstrofo\'' },
      { item: ++n, mensagem: 'K'.repeat(400) },
      { item: ++n, mensagem: 'essa trilha sonora é linda, '.repeat(15) + '💜✨🔥' },
    ] },
  ];
  const b = {
    rotulos,
    anotadores: [{ id: 1, nome: 'Ana' }, { id: 2, nome: 'Bruno' }],
    respostasMensagem: new Map(), // `${anotador}:${item}` -> resposta
    respostasRotulo: new Map(),   // `${anotador}:${rotulo}:${pergunta}` -> resposta
    offline: false,
    falhas500: 0,
    chamadas: [],
    config: { pergunta_mensagem: 'O rótulo acima classifica corretamente a mensagem apresentada.' },
  };
  const itensDe = () => new Set(rotulos.flatMap(r => r.itens.map(i => i.item)));
  b.tratar = (funcao, corpo) => {
    b.chamadas.push({ funcao, corpo });
    if (funcao === 'listar_anotadores') return [200, b.anotadores];
    if (funcao === 'entrar') {
      const a = b.anotadores.find(x => x.id === corpo.p_anotador);
      if (!a) return [200, null];
      return [200, {
        anotador: a, config: b.config, rotulos,
        respostas_mensagem: [...b.respostasMensagem].filter(([k]) => k.startsWith(a.id + ':'))
          .map(([k, v]) => ({ item: Number(k.split(':')[1]), resposta: v })),
        respostas_rotulo: [...b.respostasRotulo].filter(([k]) => k.startsWith(a.id + ':'))
          .map(([k, v]) => ({ rotulo_id: Number(k.split(':')[1]), pergunta_id: Number(k.split(':')[2]), resposta: v })),
      }];
    }
    if (funcao === 'salvar') {
      const erro = m => [400, { code: '22023', details: null, hint: null, message: m }];
      const ms = corpo.p_mensagens || [], rs = corpo.p_rotulos || [];
      for (const x of [...ms, ...rs]) if (!Number.isInteger(x.resposta) || x.resposta < 1 || x.resposta > 5)
        return erro(`Resposta fora da escala 1 a 5 (resposta ${x.resposta})`);
      const validos = itensDe();
      for (const x of ms) if (!validos.has(x.item)) return erro(`Item não atribuído a este anotador: ${x.item}`);
      for (const x of ms) b.respostasMensagem.set(`${corpo.p_anotador}:${x.item}`, x.resposta);
      for (const x of rs) b.respostasRotulo.set(`${corpo.p_anotador}:${x.rotulo_id}:${x.pergunta_id}`, x.resposta);
      return [200, ms.length + rs.length];
    }
    return [404, { message: 'função desconhecida' }];
  };
  return b;
}

async function novaPagina(navegador, backend, { largura = 1000, altura = 900, contexto } = {}) {
  const ctx = contexto || await navegador.newContext({ viewport: { width: largura, height: altura } });
  const page = await ctx.newPage();
  const erros = [];
  page.on('pageerror', e => erros.push(e));
  await page.route(`${ORIGEM}/**`, async route => {
    const url = new URL(route.request().url());
    let arq = url.pathname === '/' ? '/index.html' : url.pathname;
    try {
      let corpo = readFileSync(path.join(RAIZ, arq), 'utf8');
      if (arq === '/index.html') corpo = corpo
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

async function aceitarEEntrar(page, nome = 'Ana') {
  await page.goto(ORIGEM + '/');
  await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).click();
  await page.getByRole('button', { name: nome, exact: true }).click();
  await page.locator('#r-nome').waitFor();
}
const statusSalvo = page => page.locator('#status-salvar', { hasText: 'Tudo salvo' }).waitFor();
const item = (page, chave) => page.locator(`.likert-item[data-chave="${chave}"]`);
async function responder(page, chave, v) {
  await item(page, chave).locator('label').nth(v - 1).click();
}

// ---------------------------------------------------------------- testes
const testes = [];
const teste = (nome, fn) => testes.push({ nome, fn });

teste('TCLE, escolha do nome e 3 páginas na ordem certa, usando só o teclado', async nav => {
  const b = criarBackend();
  const { page, erros } = await novaPagina(nav, b);
  await page.goto(ORIGEM + '/');
  await page.getByText('TEXTO PROVISÓRIO').first().waitFor();
  await assert.ok(await page.locator('#versao').textContent().then(t => /^v\d{4}-\d{2}-\d{2}-\d+$/.test(t)), 'versão visível');
  // só teclado: Tab até o botão e Enter
  const btn = page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' });
  await btn.waitFor();
  for (let i = 0; i < 40 && !(await btn.evaluate(e => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Bruno', exact: true }).waitFor();
  const ana = page.getByRole('button', { name: 'Ana', exact: true });
  for (let i = 0; i < 40 && !(await ana.evaluate(e => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await page.locator('#r-nome', { hasText: 'Elogio' }).waitFor();
  assert.equal(await page.locator('#prog-rotulo').textContent(), 'Rótulo 1 de 3');
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 20 respondidas');
  // ordem vertical: cabeçalho, perguntas, mensagens
  const y = async sel => (await page.locator(sel).boundingBox()).y;
  const [yCab, yPerg, yMsg] = [await y('.cabecalho-rotulo'), await y('#secao-perguntas'), await y('#mensagens')];
  assert.ok(yCab < yPerg && yPerg < yMsg, 'ordem cabeçalho < perguntas < mensagens');
  assert.equal(await page.locator('#perguntas .likert-item').count(), 3);
  assert.equal(await page.locator('#mensagens .likert-item').count(), 5);
  await page.getByRole('heading', { name: 'Critérios de inclusão' }).waitFor();
  await page.getByText('Exclua ironia.').waitFor();
  // extremos configuráveis por pergunta
  await item(page, 'r:1:2').getByText('Atende satisfatoriamente ao critério.').waitFor();
  await item(page, 'r:1:2').getByText('Não atende ao critério.').waitFor();
  await item(page, 'r:1:1').getByText('Nem concordo nem discordo').waitFor();
  assert.equal(await page.getByText('Clareza').count(), 0, 'dimensão não aparece');
  // Próximo com faltas: aviso e segue
  await page.getByRole('button', { name: 'Próximo' }).click();
  assert.equal(await page.locator('#dlg-faltam-texto').textContent(), 'Faltam 8 respostas neste rótulo. Avançar mesmo assim?');
  await page.keyboard.press('Enter'); // foco está em "Avançar mesmo assim"
  await page.locator('#r-nome', { hasText: 'Pergunta sobre o jogo' }).waitFor();
  assert.equal(await page.locator('#prog-rotulo').textContent(), 'Rótulo 2 de 3');
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.locator('#r-nome', { hasText: 'Spam' }).waitFor();
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.locator('#r-nome', { hasText: 'Pergunta sobre o jogo' }).waitFor();
  await page.getByRole('button', { name: 'Anterior' }).click();
  await page.locator('#r-nome', { hasText: 'Elogio' }).waitFor();
  assert.ok(await page.getByRole('button', { name: 'Anterior' }).isDisabled());
  // "Ficar e responder" leva ao primeiro item sem resposta
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Ficar e responder' }).click();
  assert.equal(await page.evaluate(() => document.activeElement.closest('.likert-item').dataset.chave), 'r:1:1');
  assert.deepEqual(erros, []);
});

teste('teclas 1 a 5, salvamento automático e volta ao primeiro rótulo incompleto (mesmo aparelho e outro aparelho)', async nav => {
  const b = criarBackend();
  const { page, ctx, erros } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  // foca o primeiro item e responde tudo pelo teclado (foco avança sozinho)
  await item(page, 'r:1:1').locator('input').first().focus();
  for (const tecla of ['5', '4', '3', '1', '2', '3', '4', '5']) await page.keyboard.press(tecla);
  assert.ok(await page.getByRole('button', { name: 'Próximo' }).evaluate(e => e === document.activeElement), 'foco vai para Próximo');
  await statusSalvo(page);
  assert.equal(b.respostasRotulo.get('1:1:1'), 5);
  assert.equal(b.respostasRotulo.get('1:1:3'), 3);
  assert.equal(b.respostasMensagem.get('1:101'), 1);
  assert.equal(b.respostasMensagem.get('1:105'), 5);
  assert.equal(await page.locator('#prog-geral').textContent(), '8 de 20 respondidas');
  // corrigir uma resposta com clique
  await responder(page, 'm:101', 2);
  await statusSalvo(page);
  assert.equal(b.respostasMensagem.get('1:101'), 2);
  // Próximo sem faltas: não mostra aviso
  await page.getByRole('button', { name: 'Próximo' }).click();
  assert.equal(await page.locator('#dlg-faltam').evaluate(d => d.open), false);
  await responder(page, 'm:106', 4);
  await statusSalvo(page);
  // recarrega: entra sozinho e abre no rótulo 2 (primeiro incompleto)
  await page.reload();
  await page.locator('#r-nome', { hasText: 'Pergunta sobre o jogo' }).waitFor();
  assert.ok(await item(page, 'm:106').locator('input').nth(3).isChecked());
  await page.getByRole('button', { name: 'Anterior' }).click();
  assert.ok(await item(page, 'm:101').locator('input').nth(1).isChecked());
  assert.ok(await item(page, 'r:1:1').locator('input').nth(4).isChecked());
  // outro aparelho (contexto novo, sem localStorage)
  const outro = await novaPagina(nav, b);
  await aceitarEEntrar(outro.page);
  await outro.page.locator('#r-nome', { hasText: 'Pergunta sobre o jogo' }).waitFor();
  assert.ok(await item(outro.page, 'm:106').locator('input').nth(3).isChecked());
  await outro.ctx.close();
  assert.deepEqual(erros, []);
  await ctx.close();
});

teste('resposta 7 e item não atribuído: servidor recusa, erro real aparece, fila segue', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  // injeta respostas inválidas direto na fila, como se viessem de um bug
  await page.evaluate(() => { registrarResposta('m:101', 7); registrarResposta('m:999', 3); });
  await responder(page, 'm:102', 4);
  await responder(page, 'r:1:1', 5);
  await page.locator('#status-salvar', { hasText: 'recusada' }).waitFor();
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('anotacao:fila:1') || '{}')).length === 0);
  assert.equal(b.respostasMensagem.get('1:102'), 4, 'resposta válida foi salva');
  assert.equal(b.respostasRotulo.get('1:1:1'), 5, 'resposta válida do rótulo foi salva');
  assert.equal(b.respostasMensagem.has('1:101'), false);
  const resumo = await page.locator('#erro-resumo').textContent();
  assert.match(resumo, /HTTP 400/);
  assert.doesNotMatch(resumo, /conexão/i, 'nunca diz "sem conexão" para 400');
  await page.locator('#area-erro summary').click();
  const det = await page.locator('#erro-detalhe').textContent();
  assert.match(det, /HTTP: 400/);
  assert.match(det, /código: 22023/);
  assert.match(det, /Resposta fora da escala|Item não atribuído/);
  await item(page, 'm:101').getByText('Não salvo').waitFor();
  const falhas = await page.evaluate(() => JSON.parse(localStorage.getItem('anotacao:falhas:1')));
  assert.equal(falhas.length, 2);
  // depois disso a fila continua funcionando
  await responder(page, 'm:103', 3);
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('anotacao:fila:1') || '{}')).length === 0);
  assert.equal(b.respostasMensagem.get('1:103'), 3);
});

teste('offline: guarda no aparelho, diz "sem conexão" e reenvia quando volta', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  b.offline = true;
  await responder(page, 'm:101', 5);
  await responder(page, 'm:102', 1);
  await page.locator('#status-salvar', { hasText: 'Sem conexão' }).waitFor();
  assert.equal(await page.locator('#area-erro').isHidden(), true, 'offline não abre aviso de erro do servidor');
  const fila = await page.evaluate(() => JSON.parse(localStorage.getItem('anotacao:fila:1')));
  assert.equal(Object.keys(fila).length, 2);
  b.offline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await statusSalvo(page);
  assert.equal(b.respostasMensagem.get('1:101'), 5);
  assert.equal(b.respostasMensagem.get('1:102'), 1);
});

teste('erro 5xx: mostra status HTTP e tenta de novo sozinho', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  b.falhas500 = 1;
  await responder(page, 'm:101', 3);
  await page.locator('#erro-resumo', { hasText: 'HTTP 503' }).waitFor();
  await page.locator('#status-salvar', { hasText: 'Erro do servidor' }).waitFor();
  await statusSalvo(page); // nova tentativa automática em ~2 s
  assert.equal(b.respostasMensagem.get('1:101'), 3);
});

teste('mensagens com HTML, emojis e textos longos aparecem como texto puro; 360 px sem rolagem lateral', async nav => {
  const b = criarBackend();
  const { page, erros } = await novaPagina(nav, b, { largura: 360, altura: 740 });
  await page.goto(ORIGEM + '/');
  await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).waitFor();
  const larg = () => page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(await larg() <= 360, 'TCLE cabe em 360 px');
  await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).click();
  await page.getByRole('button', { name: 'Ana', exact: true }).click();
  await page.locator('#r-nome').waitFor();
  assert.ok(await larg() <= 360, 'rótulo cabe em 360 px');
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Próximo' }).click();
    await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  }
  await page.locator('#r-nome', { hasText: 'Spam' }).waitFor();
  assert.ok(await larg() <= 360, 'mensagens longas cabem em 360 px');
  const txt = await item(page, 'm:109').locator('.mensagem').textContent();
  assert.ok(txt.startsWith('<img src=x onerror='), 'HTML aparece como texto');
  assert.equal(await page.locator('#mensagens img, #mensagens b').count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  // botões da escala com área de toque razoável
  const caixa = await item(page, 'm:109').locator('label').first().boundingBox();
  assert.ok(caixa.height >= 44 && caixa.width >= 40, 'alvo de toque >= 44 px de altura');
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.locator('#titulo-final').waitFor();
  assert.ok(await larg() <= 360, 'página final cabe em 360 px');
  assert.deepEqual(erros, []);
});

teste('página final lista pendências e leva de volta ao rótulo', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  // responde todo o rótulo 1
  await item(page, 'r:1:1').locator('input').first().focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press('4');
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.locator('#titulo-final', { hasText: 'Obrigado' }).waitFor();
  assert.equal(await page.locator('#prog-rotulo').textContent(), 'Fim');
  const itens = await page.locator('.pendencias li').allTextContents();
  assert.equal(itens.length, 2);
  assert.match(itens[0], /Pergunta sobre o jogo — 6 respostas faltando/);
  assert.match(itens[1], /Spam — 6 respostas faltando/);
  await page.locator('.pendencias li').nth(1).getByRole('button', { name: 'Ir para este rótulo' }).click();
  await page.locator('#r-nome', { hasText: 'Spam' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.closest('.likert-item').dataset.chave), 'r:3:1');
});

teste('"Ver TCLE com instruções" não perde o progresso; "Trocar de pessoa" volta aos nomes', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await responder(page, 'm:106', 2);
  await page.getByRole('button', { name: 'Ver TCLE com instruções' }).click();
  await page.getByText('TEXTO PROVISÓRIO').first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).isHidden(), true);
  await page.getByRole('button', { name: 'Voltar à anotação' }).click();
  await page.locator('#r-nome', { hasText: 'Pergunta sobre o jogo' }).waitFor();
  assert.ok(await item(page, 'm:106').locator('input').nth(1).isChecked());
  await statusSalvo(page);
  await page.getByRole('button', { name: 'Trocar de pessoa' }).click();
  await page.getByRole('button', { name: 'Bruno', exact: true }).click();
  await page.locator('#r-nome', { hasText: 'Elogio' }).waitFor();
  assert.equal(await page.locator('#nome-atual').textContent(), 'Bruno');
  assert.equal(await item(page, 'm:106').count(), 0);
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 20 respondidas');
});

teste('rótulo com mais de 30 mensagens é paginado e mantém o cabeçalho', async nav => {
  const b = criarBackend({ mensagensNoPrimeiro: 35 });
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  assert.equal(await page.locator('#mensagens .likert-item').count(), 30);
  await page.locator('#pag-topo', { hasText: 'Mensagens 1–30 de 35' }).waitFor();
  await page.locator('#pag-base').getByRole('button', { name: 'Próximas mensagens' }).click();
  assert.equal(await page.locator('#mensagens .likert-item').count(), 5);
  await page.locator('#pag-topo', { hasText: 'Mensagens 31–35 de 35' }).waitFor();
  assert.equal(await page.locator('#r-nome').textContent(), 'Elogio');
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 50 respondidas');
});

teste('erro ao entrar (400) mostra status e mensagem, não "sem conexão"', async nav => {
  const b = criarBackend();
  const original = b.tratar;
  b.tratar = (f, c) => f === 'entrar' ? [400, { code: 'PGRST202', message: 'Could not find the function public.entrar(p_anotador) in the schema cache', hint: 'Rode o 01_schema.sql' }] : original(f, c);
  const { page } = await novaPagina(nav, b);
  await page.goto(ORIGEM + '/');
  await page.getByRole('button', { name: 'Concordo com o TCLE e desejo prosseguir' }).click();
  await page.getByRole('button', { name: 'Ana', exact: true }).click();
  await page.locator('#erro-resumo', { hasText: 'HTTP 400' }).waitFor();
  const resumo = await page.locator('#erro-resumo').textContent();
  assert.match(resumo, /Could not find the function/);
  assert.doesNotMatch(resumo, /conexão/i);
  await page.getByRole('button', { name: 'Tentar novamente' }).waitFor();
});

// ---------------------------------------------------------------- execução
const navegador = await chromium.launch();
let falhas = 0;
for (const t of testes) {
  try { await t.fn(navegador); console.log('  ok -', t.nome); }
  catch (e) { falhas++; console.log('  FALHOU -', t.nome, '\n', e); }
}
await navegador.close();
console.log(falhas ? `${falhas} de ${testes.length} testes falharam` : `TODOS OS ${testes.length} TESTES E2E PASSARAM`);
process.exit(falhas ? 1 : 0);
