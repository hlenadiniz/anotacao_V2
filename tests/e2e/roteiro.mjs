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
function criarBackend({ mensagensNoPrimeiro = 5, semExpandida = false } = {}) {
  const criterios = [
    ['Adequação contextual', 'A definição é adequada ao ambiente de redes sociais, particularmente às características e interações da Twitch.'],
    ['Especificidade', 'A definição é suficientemente específica para identificar manifestações concretas do risco.'],
    ['Precisão conceitual', 'A definição estabelece limites claros sobre o que constitui ou não uma instância do risco.'],
    ['Cobertura', 'A definição contempla diferentes manifestações relevantes do risco na plataforma.'],
    ['Fidelidade conceitual', 'A definição preserva o significado essencial da definição original.'],
    ['Aplicabilidade operacional', 'A definição oferece elementos suficientemente claros para orientar a classificação.'],
  ].map(([nome, descricao], i) => ({ id: i + 1, nome, descricao }));
  let n = 100;
  const msgs = k => Array.from({ length: k }, () => ({ item: ++n, mensagem: `mensagem fictícia ${n} 😀` }));
  const exp = nome => semExpandida ? null : `EXPANDIDA de ${nome}`;
  const rotulos = [
    { id: 1, ordem: 1, nome: 'Elogio', descricao: 'ORIGINAL de Elogio', descricao_expandida: exp('Elogio'), itens: msgs(mensagensNoPrimeiro) },
    { id: 2, ordem: 2, nome: 'Pergunta sobre o jogo', descricao: 'ORIGINAL de Pergunta', descricao_expandida: exp('Pergunta'), itens: msgs(3) },
    { id: 3, ordem: 3, nome: 'Spam', descricao: 'ORIGINAL de Spam', descricao_expandida: exp('Spam'), itens: [
      { item: ++n, mensagem: '<img src=x onerror="window.__xss=1"> <b>negrito?</b> & "aspas" \'apóstrofo\'' },
      { item: ++n, mensagem: 'K'.repeat(400) },
      { item: ++n, mensagem: 'essa trilha sonora é linda, '.repeat(15) + '💜✨🔥' },
    ] },
  ];
  const config = {
    pergunta_mensagem: 'O rótulo acima classifica corretamente a mensagem apresentada.',
    contexto_origem: 'Domínio de origem: classificação indicativa brasileira de conteúdo audiovisual.',
    contexto_destino: 'Plataforma: Twitch\nIdioma: português brasileiro (pt-BR)',
    instrucao_criterios: 'Compare as duas descrições em cada critério abaixo.',
    instrucao_mensagens: 'Avalie as mensagens usando a descrição expandida acima como definição do rótulo.',
    escala_criterio_1: 'Original muito superior', escala_criterio_2: 'Original superior', escala_criterio_3: 'Equivalentes',
    escala_criterio_4: 'Expandida superior', escala_criterio_5: 'Expandida muito superior',
  };
  const b = {
    rotulos, criterios, config,
    anotadores: [{ id: 1, nome: 'Ana' }, { id: 2, nome: 'Bruno' }],
    respostasMensagem: new Map(), // `${anotador}:${item}` -> resposta
    respostasCriterio: new Map(), // `${anotador}:${rotulo}:${criterio}` -> resposta
    offline: false,
    falhas500: 0,
    chamadas: [],
  };
  const itensDe = () => new Set(rotulos.flatMap(r => r.itens.map(i => i.item)));
  b.tratar = (funcao, corpo) => {
    b.chamadas.push({ funcao, corpo });
    if (funcao === 'listar_anotadores') return [200, b.anotadores];
    if (funcao === 'entrar') {
      const a = b.anotadores.find(x => x.id === corpo.p_anotador);
      if (!a) return [200, null];
      return [200, {
        anotador: a, config, criterios, rotulos,
        respostas_mensagem: [...b.respostasMensagem].filter(([k]) => k.startsWith(a.id + ':'))
          .map(([k, v]) => ({ item: Number(k.split(':')[1]), resposta: v })),
        respostas_criterio: [...b.respostasCriterio].filter(([k]) => k.startsWith(a.id + ':'))
          .map(([k, v]) => ({ rotulo_id: Number(k.split(':')[1]), criterio_id: Number(k.split(':')[2]), resposta: v })),
      }];
    }
    if (funcao === 'salvar') {
      const erro = m => [400, { code: '22023', details: null, hint: null, message: m }];
      const ms = corpo.p_mensagens || [], cs = corpo.p_criterios || [];
      for (const x of ms) if (!Number.isInteger(x.resposta) || x.resposta < -2 || x.resposta > 2)
        return erro(`Resposta fora da escala -2 a +2 (item ${x.item}: resposta ${x.resposta})`);
      for (const x of cs) if (!Number.isInteger(x.resposta) || x.resposta < -2 || x.resposta > 2)
        return erro(`Resposta de critério fora da escala -2 a +2 (resposta ${x.resposta})`);
      const validos = itensDe();
      for (const x of ms) if (!validos.has(x.item)) return erro(`Item não atribuído a este anotador: ${x.item}`);
      for (const x of ms) b.respostasMensagem.set(`${corpo.p_anotador}:${x.item}`, x.resposta);
      for (const x of cs) b.respostasCriterio.set(`${corpo.p_anotador}:${x.rotulo_id}:${x.criterio_id}`, x.resposta);
      return [200, ms.length + cs.length];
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
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 29 respondidas');
  // ordem vertical: nome/contexto, descrições, critérios, mensagens
  const y = async sel => (await page.locator(sel).boundingBox()).y;
  const [yCab, yDesc, yCrit, yMsg] = [await y('.cabecalho-rotulo'), await y('#titulo-descricoes'), await y('#secao-criterios'), await y('#mensagens')];
  assert.ok(yCab < yDesc && yDesc < yCrit && yCrit < yMsg, 'ordem contexto < descrições < critérios < mensagens');
  await page.getByText('Plataforma: Twitch').waitFor();
  await page.getByRole('heading', { name: 'Contexto do domínio de origem' }).waitFor();
  // original e expandida lado a lado e identificadas
  const orig = await page.locator('.desc.original').boundingBox();
  const expa = await page.locator('#titulo-descricoes ~ .lado-a-lado .desc.expandida').boundingBox();
  assert.ok(Math.abs(orig.y - expa.y) < 2 && orig.x < expa.x, 'original à esquerda, expandida à direita');
  assert.equal(await page.locator('#r-original').textContent(), 'ORIGINAL de Elogio');
  assert.equal(await page.locator('#r-expandida').textContent(), 'EXPANDIDA de Elogio');
  await page.getByRole('heading', { name: 'Descrição original' }).waitFor();
  await page.getByRole('heading', { name: 'Descrição expandida' }).first().waitFor();
  assert.equal(await page.locator('#r-expandida-msgs').textContent(), 'EXPANDIDA de Elogio', 'mensagens mostram a expandida');
  assert.equal(await page.locator('#criterios .likert-item').count(), 6);
  assert.equal(await page.locator('#mensagens .likert-item').count(), 5);
  // escala dos critérios: −2 a +2 com os textos do banco
  const rotulosCrit = await item(page, 'c:1:1').locator('label').allTextContents();
  assert.deepEqual(rotulosCrit.map(x => x.replace(/\s+/g, ' ').trim()),
    ['\u22122 Original muito superior', '\u22121 Original superior', '0 Equivalentes', '+1 Expandida superior', '+2 Expandida muito superior']);
  await item(page, 'c:1:5').getByText('Fidelidade conceitual').waitFor();
  assert.equal(await page.getByText('Clareza').count(), 0, 'dimensão não aparece');
  // mensagens continuam na escala 1 a 5 de concordância
  const rotulosMsg = await item(page, 'm:101').locator('label').allTextContents();
  assert.deepEqual(rotulosMsg.map(x => x.replace(/\s+/g, ' ').trim()),
    ['\u22122 Discordo totalmente', '\u22121 Discordo parcialmente', '0 Nem concordo nem discordo', '+1 Concordo parcialmente', '+2 Concordo totalmente']);
  // Próximo com faltas: aviso e segue
  await page.getByRole('button', { name: 'Próximo' }).click();
  assert.equal(await page.locator('#dlg-faltam-texto').textContent(), 'Faltam 11 respostas neste rótulo. Avançar mesmo assim?');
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
  assert.equal(await page.evaluate(() => document.activeElement.closest('.likert-item').dataset.chave), 'c:1:1');
  assert.deepEqual(erros, []);
});

teste('teclas 1 a 5, salvamento automático e volta ao primeiro rótulo incompleto (mesmo aparelho e outro aparelho)', async nav => {
  const b = criarBackend();
  const { page, ctx, erros } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  // foca o primeiro item e responde tudo pelo teclado (foco avança sozinho)
  await item(page, 'c:1:1').locator('input').first().focus();
  // 6 critérios (1..5 = −2..+2) e depois 5 mensagens (1..5)
  for (const tecla of ['1', '2', '3', '4', '5', '3', '5', '4', '3', '1', '2']) await page.keyboard.press(tecla);
  assert.ok(await page.getByRole('button', { name: 'Próximo' }).evaluate(e => e === document.activeElement), 'foco vai para Próximo');
  await statusSalvo(page);
  assert.equal(b.respostasCriterio.get('1:1:1'), -2);
  assert.equal(b.respostasCriterio.get('1:1:2'), -1);
  assert.equal(b.respostasCriterio.get('1:1:3'), 0);
  assert.equal(b.respostasCriterio.get('1:1:4'), 1);
  assert.equal(b.respostasCriterio.get('1:1:5'), 2);
  assert.equal(b.respostasCriterio.get('1:1:6'), 0);
  assert.equal(b.respostasMensagem.get('1:101'), 2, 'tecla 5 = +2');
  assert.equal(b.respostasMensagem.get('1:103'), 0, 'tecla 3 = 0');
  assert.equal(b.respostasMensagem.get('1:104'), -2, 'tecla 1 = −2');
  assert.equal(b.respostasMensagem.get('1:105'), -1, 'tecla 2 = −1');
  assert.equal(await page.locator('#prog-geral').textContent(), '11 de 29 respondidas');
  // corrigir uma resposta com clique
  await responder(page, 'm:101', 2);
  await responder(page, 'c:1:2', 5);
  await statusSalvo(page);
  assert.equal(b.respostasMensagem.get('1:101'), -1, 'clique no 2º botão vale −1');
  assert.equal(b.respostasCriterio.get('1:1:2'), 2, 'clique no 5º botão do critério vale +2');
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
  assert.ok(await item(page, 'c:1:1').locator('input').nth(0).isChecked(), 'critério −2 marcado');
  assert.ok(await item(page, 'c:1:5').locator('input').nth(4).isChecked(), 'critério +2 marcado');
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
  await page.evaluate(() => { registrarResposta('m:101', 7); registrarResposta('m:999', 3); registrarResposta('c:1:2', 3); });
  await responder(page, 'm:102', 4);
  await responder(page, 'c:1:1', 5);
  await page.locator('#status-salvar', { hasText: 'recusada' }).waitFor();
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('anotacao:fila:1') || '{}')).length === 0);
  assert.equal(b.respostasMensagem.get('1:102'), 1, 'resposta válida foi salva');
  assert.equal(b.respostasCriterio.get('1:1:1'), 2, 'resposta válida de critério (+2) foi salva');
  assert.equal(b.respostasCriterio.has('1:1:2'), false);
  assert.equal(b.respostasMensagem.has('1:101'), false);
  const resumo = await page.locator('#erro-resumo').textContent();
  assert.match(resumo, /HTTP 400/);
  assert.doesNotMatch(resumo, /conexão/i, 'nunca diz "sem conexão" para 400');
  await page.locator('#area-erro summary').click();
  const det = await page.locator('#erro-detalhe').textContent();
  assert.match(det, /HTTP: 400/);
  assert.match(det, /código: 22023/);
  assert.match(det, /Resposta fora da escala|Item não atribuído|Resposta de critério fora da escala/);
  await item(page, 'm:101').getByText('Não salvo').waitFor();
  const falhas = await page.evaluate(() => JSON.parse(localStorage.getItem('anotacao:falhas:1')));
  assert.equal(falhas.length, 3);
  // depois disso a fila continua funcionando
  await responder(page, 'm:103', 3);
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('anotacao:fila:1') || '{}')).length === 0);
  assert.equal(b.respostasMensagem.get('1:103'), 0);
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
  assert.equal(b.respostasMensagem.get('1:101'), 2);
  assert.equal(b.respostasMensagem.get('1:102'), -2);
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
  assert.equal(b.respostasMensagem.get('1:101'), 0);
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
  await item(page, 'c:1:1').locator('input').first().focus();
  for (let i = 0; i < 11; i++) await page.keyboard.press('4');
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Próximo' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.getByRole('button', { name: 'Concluir' }).click();
  await page.getByRole('button', { name: 'Avançar mesmo assim' }).click();
  await page.locator('#titulo-final', { hasText: 'Obrigado' }).waitFor();
  assert.equal(await page.locator('#prog-rotulo').textContent(), 'Fim');
  const itens = await page.locator('.pendencias li').allTextContents();
  assert.equal(itens.length, 2);
  assert.match(itens[0], /Pergunta sobre o jogo — 9 respostas faltando/);
  assert.match(itens[1], /Spam — 9 respostas faltando/);
  await page.locator('.pendencias li').nth(1).getByRole('button', { name: 'Ir para este rótulo' }).click();
  await page.locator('#r-nome', { hasText: 'Spam' }).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.closest('.likert-item').dataset.chave), 'c:3:1');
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
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 29 respondidas');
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
  assert.equal(await page.locator('#prog-geral').textContent(), '0 de 59 respondidas');
});

teste('descrição expandida ainda não cadastrada: avisa em vez de mostrar vazio', async nav => {
  const b = criarBackend({ semExpandida: true });
  const { page } = await novaPagina(nav, b);
  await aceitarEEntrar(page);
  await page.locator('#r-expandida', { hasText: 'ainda não cadastrada' }).waitFor();
  assert.ok(await page.locator('#r-expandida').evaluate(e => e.classList.contains('sem-expandida')));
});

teste('no celular as descrições ficam uma abaixo da outra e os critérios em lista', async nav => {
  const b = criarBackend();
  const { page } = await novaPagina(nav, b, { largura: 360, altura: 740 });
  await aceitarEEntrar(page);
  const orig = await page.locator('.desc.original').boundingBox();
  const expa = await page.locator('#titulo-descricoes ~ .lado-a-lado .desc.expandida').boundingBox();
  assert.ok(expa.y > orig.y + orig.height - 1 && Math.abs(orig.x - expa.x) < 2, 'empilhadas no celular');
  const l = await item(page, 'c:1:1').locator('label').nth(4).boundingBox();
  assert.ok(l.width > 250 && l.height >= 44, 'opção de critério em linha inteira, com área de toque');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 360);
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
