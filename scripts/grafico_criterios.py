#!/usr/bin/env python3
"""Gera o gráfico "Comparative evaluation of risk definitions" (barras empilhadas por critério).

Roda localmente; não acessa a internet nem o Supabase. Precisa de: pip install matplotlib

Entrada (um dos dois CSVs, exportados do SQL Editor / Table Editor do Supabase):
  1) respostas_criterio_pares.csv  (uma linha por rótulo x critério, com resposta_1 e resposta_2, de -2 a +2)
  2) resumo_criterios.csv          (já contado: criterio, original_muito_superior, ..., expandida_muito_superior)

Escala das respostas: -2 original muito superior, -1 original superior, 0 equivalentes,
+1 expandida superior, +2 expandida muito superior.

Uso:
  python3 scripts/grafico_criterios.py respostas_criterio_pares.csv
  python3 scripts/grafico_criterios.py resumo_criterios.csv --idioma pt --saida grafico.png
"""
import argparse
import csv
import sys
from collections import OrderedDict

CATEGORIAS = ['original_muito_superior', 'original_superior', 'equivalentes',
              'expandida_superior', 'expandida_muito_superior']
CORES = ['#a93a35', '#e8a39e', '#c5c8d0', '#97b7dc', '#31639c']
TEXTOS = {
    'en': {'titulo': 'Comparative evaluation of risk definitions',
           'cats': ['Original much better', 'Original better', 'Equivalent', 'Expanded better', 'Expanded much better'],
           'favor': '{p}% favor expanded', 'nota': 'n = {n} responses per criterion.'},
    'pt': {'titulo': 'Avaliação comparativa das definições de risco',
           'cats': ['Original muito melhor', 'Original melhor', 'Equivalentes', 'Expandida melhor', 'Expandida muito melhor'],
           'favor': '{p}% favorecem a expandida', 'nota': 'n = {n} respostas por critério.'},
}
NOMES_EN = {
    'adequação contextual': 'Contextual adequacy', 'especificidade': 'Specificity',
    'precisão conceitual': 'Conceptual precision', 'cobertura': 'Coverage', 'abrangência': 'Coverage',
    'fidelidade conceitual': 'Conceptual fidelity', 'aplicabilidade operacional': 'Operational applicability',
}


def ler_csv(caminho):
    with open(caminho, encoding='utf-8-sig', newline='') as f:
        cab = f.readline()
        f.seek(0)
        delim = ';' if cab.count(';') > cab.count(',') else ','
        return list(csv.DictReader(f, delimiter=delim, quotechar='"'))


def contar(linhas):
    """Devolve OrderedDict criterio -> [5 contagens], na ordem de aparição (ou de 'ordem')."""
    colunas = set(linhas[0].keys())
    res = OrderedDict()
    if set(CATEGORIAS) <= colunas:                     # resumo_criterios.csv
        if 'ordem' in colunas:
            linhas = sorted(linhas, key=lambda r: int(r['ordem']))
        for r in linhas:
            res[r['criterio'].strip()] = [int(r[c]) for c in CATEGORIAS]
        return res
    if {'criterio', 'resposta_1', 'resposta_2'} <= colunas:   # respostas_criterio_pares.csv
        for r in linhas:
            cont = res.setdefault(r['criterio'].strip(), [0] * 5)
            for col in ('resposta_1', 'resposta_2'):
                v = (r[col] or '').strip()
                if v == '':
                    continue
                v = int(float(v))
                if v not in (-2, -1, 0, 1, 2):
                    sys.exit(f'Resposta fora de -2..+2 em {r["criterio"]}: {v}')
                cont[v + 2] += 1
        return res
    sys.exit('CSV não reconhecido. Esperado: colunas criterio,resposta_1,resposta_2 ou '
             'criterio,' + ','.join(CATEGORIAS))


def desenhar(contagens, idioma, saida, dpi):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch, Patch

    t = TEXTOS[idioma]
    n_crit = len(contagens)
    fig, ax = plt.subplots(figsize=(11, 1.0 + 0.95 * n_crit + 1.3))
    ax.set_xlim(0, 100)
    ax.set_ylim(0, n_crit)
    ax.invert_yaxis()
    ax.axis('off')
    ax.set_title(t['titulo'], loc='left', fontsize=15, fontweight='bold', pad=14)
    ns = set()
    for i, (nome, cont) in enumerate(contagens.items()):
        total = sum(cont)
        ns.add(total)
        rotulo = NOMES_EN.get(nome.lower(), nome) if idioma == 'en' else nome
        ax.text(0, i + 0.18, rotulo, fontsize=12, va='center', ha='left')
        favor = round(100 * (cont[3] + cont[4]) / total) if total else 0
        ax.text(100, i + 0.18, t['favor'].format(p=favor), fontsize=12, va='center', ha='right')
        esq = 0.0
        for k, c in enumerate(cont):
            larg = 100 * c / total if total else 0
            if larg > 0:
                ax.barh(i + 0.62, larg, left=esq, height=0.34, color=CORES[k], edgecolor='white', linewidth=0.8)
                if larg >= 7:
                    ax.text(esq + larg / 2, i + 0.62, f'{round(larg)}%', ha='center', va='center', fontsize=10,
                            color='white' if k in (0, 4) else '#222222')
            esq += larg
    ax.legend(handles=[Patch(color=c, label=l) for c, l in zip(CORES, t['cats'])], loc='upper center',
              bbox_to_anchor=(0.5, -0.01), ncol=5, frameon=False, fontsize=10, handlelength=1, columnspacing=1.4)
    n_txt = ns.pop() if len(ns) == 1 else '/'.join(str(x) for x in sorted(ns))
    fig.text(0.01, 0.01, t['nota'].format(n=n_txt), fontsize=9, color='#555555')
    fig.savefig(saida, dpi=dpi, bbox_inches='tight', facecolor='white')
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('csv', help='respostas_criterio_pares.csv ou resumo_criterios.csv')
    ap.add_argument('--saida', default='grafico_criterios.png')
    ap.add_argument('--idioma', choices=['en', 'pt'], default='en', help='idioma do gráfico (padrão: en, como o modelo)')
    ap.add_argument('--dpi', type=int, default=200)
    a = ap.parse_args()
    linhas = ler_csv(a.csv)
    if not linhas:
        sys.exit('CSV vazio.')
    contagens = contar(linhas)
    print(f'{len(contagens)} critérios:')
    for nome, cont in contagens.items():
        print(f'  {nome}: ' + ', '.join(f'{c}={n}' for c, n in zip(CATEGORIAS, cont)))
    desenhar(contagens, a.idioma, a.saida, a.dpi)
    print('Gráfico salvo em', a.saida)


if __name__ == '__main__':
    main()
