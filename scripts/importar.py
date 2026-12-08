#!/usr/bin/env python3
"""Gera arquivos .sql para carregar rótulos e mensagens no Supabase.

Uso:
    python3 scripts/importar.py
    python3 scripts/importar.py --rotulos data/rotulos.csv \
        --mensagens data/mensagens.csv --saida saida_sql --bloco 300

Lê:
  - rotulos.csv: nome (ou LABEL), descricao (ou DESCRIPTION), descricao_expandida
    (opcional; também EXPANDED_DESCRIPTION), ordem (opcional: se faltar vale a
    ordem do arquivo). Colunas criterios_inclusao/criterios_exclusao são opcionais.
  - mensagens.csv: coluna do rótulo (rotulo/label/class_name) e coluna da
    mensagem (message_content/mensagem/text/examples). Coluna opcional
    persona. Outras colunas são ignoradas.

Gera, na pasta de saída, arquivos para colar no SQL Editor, nesta ordem:
  10_rotulos.sql, 20_itens_001.sql, 20_itens_002.sql, ...

Só usa a biblioteca padrão do Python 3.
"""
from __future__ import annotations

import argparse
import csv
import os
import re
import sys

COLUNAS_ROTULO = ("rotulo", "rótulo", "label", "class_name")
COLUNAS_MENSAGEM = ("message_content", "mensagem", "text", "examples")
ALIAS_NOME = ("nome", "label", "rotulo", "rótulo")
ALIAS_DESCRICAO = ("descricao", "descrição", "description")
ALIAS_EXPANDIDA = ("descricao_expandida", "descrição_expandida", "expanded_description", "expanded",
                   "descricao_refinada")
DELIMITADORES = (",", ";", "\t", "|")

RE_MENCAO = re.compile(r"@(?!user\b)\w+", re.IGNORECASE)
RE_URL = re.compile(r"(https?://|www\.)\S+", re.IGNORECASE)

csv.field_size_limit(10 * 1024 * 1024)


class ErroImportacao(Exception):
    pass


def detectar_delimitador(cabecalho: str) -> str:
    """Escolhe o delimitador pelo cabeçalho (não usa csv.Sniffer)."""
    contagens = {d: cabecalho.count(d) for d in DELIMITADORES}
    melhor = max(contagens, key=lambda d: contagens[d])
    return melhor if contagens[melhor] > 0 else ","


def ler_csv(caminho: str) -> tuple[list[str], list[tuple[int, dict]]]:
    """Devolve (colunas, [(linha_no_arquivo, registro), ...])."""
    if not os.path.exists(caminho):
        raise ErroImportacao(f"Arquivo não encontrado: {caminho}")
    with open(caminho, encoding="utf-8-sig", newline="") as f:
        cabecalho = f.readline()
        if not cabecalho.strip():
            raise ErroImportacao(f"{caminho} está vazio.")
        delim = detectar_delimitador(cabecalho)
        f.seek(0)
        leitor = csv.DictReader(f, delimiter=delim, quotechar='"')
        colunas = [c.strip() for c in (leitor.fieldnames or [])]
        leitor.fieldnames = colunas
        registros = []
        for reg in leitor:
            if None in reg:  # campos a mais que o cabeçalho
                raise ErroImportacao(
                    f"{caminho}, linha {leitor.line_num}: mais campos do que colunas no "
                    f"cabeçalho. Confira as aspas dessa linha.")
            registros.append((leitor.line_num, reg))
    return colunas, registros


def escolher_coluna(colunas: list[str], candidatas: tuple[str, ...], caminho: str, papel: str) -> str:
    minusculas = {c.lower(): c for c in colunas}
    for cand in candidatas:
        if cand in minusculas:
            return minusculas[cand]
    raise ErroImportacao(
        f"{caminho}: não achei a coluna de {papel}. Use uma destas: "
        f"{', '.join(candidatas)}. Colunas encontradas: {', '.join(colunas)}")


def sql_texto(valor: str | None) -> str:
    if valor is None:
        return "null"
    return "'" + valor.replace("\x00", "").replace("'", "''") + "'"


def _coluna_opcional(colunas: list[str], candidatas: tuple[str, ...]) -> str | None:
    minusculas = {c.lower(): c for c in colunas}
    return next((minusculas[c] for c in candidatas if c in minusculas), None)


def ler_rotulos(caminho: str) -> list[dict]:
    colunas, registros = ler_csv(caminho)
    col_nome = escolher_coluna(colunas, ALIAS_NOME, caminho, "nome do rótulo")
    col_desc = escolher_coluna(colunas, ALIAS_DESCRICAO, caminho, "descrição")
    col_exp = _coluna_opcional(colunas, ALIAS_EXPANDIDA)
    col_ordem = _coluna_opcional(colunas, ("ordem",))
    col_inc = _coluna_opcional(colunas, ("criterios_inclusao",))
    col_exc = _coluna_opcional(colunas, ("criterios_exclusao",))
    rotulos, nomes = [], set()
    for posicao, (linha, reg) in enumerate(registros, start=1):
        nome = (reg[col_nome] or "").strip()
        if not nome:
            continue  # linha em branco no fim do arquivo
        if nome in nomes:
            raise ErroImportacao(f"{caminho}, linha {linha}: rótulo repetido: {nome!r}.")
        if col_ordem and (reg[col_ordem] or "").strip():
            try:
                ordem = int(reg[col_ordem].strip())
            except ValueError:
                raise ErroImportacao(f"{caminho}, linha {linha}: ordem inválida: {reg[col_ordem]!r}.")
        else:
            ordem = posicao
        nomes.add(nome)
        expandida = ((reg[col_exp] or "").strip() if col_exp else "") or None
        rotulos.append({
            "ordem": ordem,
            "nome": nome,
            "descricao": (reg[col_desc] or "").strip(),
            "descricao_expandida": expandida,
            "criterios_inclusao": ((reg[col_inc] or "").strip() if col_inc else ""),
            "criterios_exclusao": ((reg[col_exc] or "").strip() if col_exc else ""),
        })
    if not rotulos:
        raise ErroImportacao(f"{caminho}: nenhum rótulo encontrado.")
    return rotulos


def ler_mensagens(caminho: str, nomes_rotulos: set[str]) -> dict:
    colunas, registros = ler_csv(caminho)
    col_rot = escolher_coluna(colunas, COLUNAS_ROTULO, caminho, "rótulo")
    col_msg = escolher_coluna(colunas, COLUNAS_MENSAGEM, caminho, "mensagem")
    col_persona = next((c for c in colunas if c.lower() == "persona"), None)

    vistas, mensagens = set(), []
    repetidas, vazias = 0, 0
    desconhecidos: dict[str, list[int]] = {}
    mencoes, urls = [], []
    for linha, reg in registros:
        rotulo = (reg[col_rot] or "").strip()
        msg = reg[col_msg] or ""
        if not msg.strip():
            vazias += 1
            continue
        if rotulo not in nomes_rotulos:
            desconhecidos.setdefault(rotulo, []).append(linha)
            continue
        chave = (rotulo, msg)
        if chave in vistas:
            repetidas += 1
            continue
        vistas.add(chave)
        persona = (reg[col_persona] or "").strip() if col_persona else ""
        mensagens.append({"rotulo": rotulo, "mensagem": msg, "persona": persona or None})
        if RE_MENCAO.search(msg):
            mencoes.append((linha, msg))
        if RE_URL.search(msg):
            urls.append((linha, msg))

    if desconhecidos:
        detalhes = "; ".join(
            f"{nome!r} (linhas {', '.join(map(str, linhas[:5]))}{'...' if len(linhas) > 5 else ''})"
            for nome, linhas in desconhecidos.items())
        raise ErroImportacao(
            f"{caminho}: há rótulos que não existem em rotulos.csv: {detalhes}. "
            f"Corrija o nome ou acrescente o rótulo em rotulos.csv.")
    return {"mensagens": mensagens, "repetidas": repetidas, "vazias": vazias,
            "mencoes": mencoes, "urls": urls}


def gerar_sql_rotulos(rotulos: list[dict]) -> str:
    linhas = ",\n".join(
        f"  ({r['ordem']}, {sql_texto(r['nome'])}, {sql_texto(r['descricao'])}, "
        f"{sql_texto(r['descricao_expandida'])}, "
        f"{sql_texto(r['criterios_inclusao'])}, {sql_texto(r['criterios_exclusao'])})"
        for r in rotulos)
    return ("-- Gerado por scripts/importar.py. Cole no SQL Editor.\n"
            "-- Rodar de novo ATUALIZA as descrições; a expandida só é trocada se vier preenchida.\n"
            "insert into public.rotulos (ordem, nome, descricao, descricao_expandida, criterios_inclusao, criterios_exclusao)\n"
            f"values\n{linhas}\n"
            "on conflict (nome) do update set\n"
            "  ordem = excluded.ordem,\n"
            "  descricao = excluded.descricao,\n"
            "  descricao_expandida = coalesce(excluded.descricao_expandida, public.rotulos.descricao_expandida),\n"
            "  criterios_inclusao = excluded.criterios_inclusao,\n"
            "  criterios_exclusao = excluded.criterios_exclusao;\n")


def gerar_sql_itens(bloco: list[dict], numero: int, total: int) -> str:
    linhas = ",\n".join(
        f"  ({sql_texto(m['rotulo'])}, {sql_texto(m['mensagem'])}, {sql_texto(m['persona'])})"
        for m in bloco)
    return (f"-- Gerado por scripts/importar.py. Bloco {numero} de {total}. Cole no SQL Editor.\n"
            "insert into public.itens (rotulo_id, message_content, persona)\n"
            "select r.id, v.mensagem, v.persona\n"
            f"from (values\n{linhas}\n"
            ") as v(rotulo, mensagem, persona)\n"
            "join public.rotulos r on r.nome = v.rotulo\n"
            "on conflict (rotulo_id, message_content) do nothing;\n")


def importar(rotulos_csv: str, mensagens_csv: str, saida: str, tamanho_bloco: int = 300,
             saida_log=sys.stdout) -> dict:
    def log(txt=""):
        print(txt, file=saida_log)

    rotulos = ler_rotulos(rotulos_csv)
    res = ler_mensagens(mensagens_csv, {r["nome"] for r in rotulos})
    mensagens = res["mensagens"]

    os.makedirs(saida, exist_ok=True)
    for nome in os.listdir(saida):  # limpa saídas antigas deste script
        if re.fullmatch(r"(10_rotulos|20_itens_\d{3})\.sql", nome):
            os.remove(os.path.join(saida, nome))

    arquivos = []
    caminho = os.path.join(saida, "10_rotulos.sql")
    with open(caminho, "w", encoding="utf-8") as f:
        f.write(gerar_sql_rotulos(rotulos))
    arquivos.append(caminho)

    blocos = [mensagens[i:i + tamanho_bloco] for i in range(0, len(mensagens), tamanho_bloco)]
    for n, bloco in enumerate(blocos, start=1):
        caminho = os.path.join(saida, f"20_itens_{n:03d}.sql")
        with open(caminho, "w", encoding="utf-8") as f:
            f.write(gerar_sql_itens(bloco, n, len(blocos)))
        arquivos.append(caminho)

    log(f"Rótulos: {len(rotulos)} ({sum(1 for r in rotulos if r['descricao_expandida'])} com descrição expandida)")
    log(f"Mensagens únicas: {len(mensagens)}")
    log(f"Repetições exatas removidas (mesmo rótulo e mesma mensagem): {res['repetidas']}")
    if res["vazias"]:
        log(f"Linhas com mensagem vazia ignoradas: {res['vazias']}")
    por_rotulo: dict[str, int] = {}
    for m in mensagens:
        por_rotulo[m["rotulo"]] = por_rotulo.get(m["rotulo"], 0) + 1
    for r in rotulos:
        log(f"  {r['nome']}: {por_rotulo.get(r['nome'], 0)} mensagens")
    for titulo, lista in (("ALERTA: menções com @ diferente de @user", res["mencoes"]),
                          ("ALERTA: mensagens com URL", res["urls"])):
        if lista:
            log(f"{titulo}: {len(lista)} (não bloqueia; confira a anonimização)")
            for linha, msg in lista[:10]:
                log(f"  linha {linha}: {msg[:120]}")
            if len(lista) > 10:
                log(f"  ... e mais {len(lista) - 10}")
    log("Arquivos gerados (cole no SQL Editor nesta ordem):")
    for a in arquivos:
        log(f"  {a}")

    return {"rotulos": len(rotulos), "mensagens": len(mensagens), "repetidas": res["repetidas"],
            "vazias": res["vazias"], "mencoes": len(res["mencoes"]), "urls": len(res["urls"]),
            "arquivos": arquivos}


def main(argv=None) -> int:
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rotulos", default=os.path.join(raiz, "data", "rotulos.csv"))
    ap.add_argument("--mensagens", default=os.path.join(raiz, "data", "mensagens.csv"))
    ap.add_argument("--saida", default=os.path.join(raiz, "saida_sql"))
    ap.add_argument("--bloco", type=int, default=300, help="linhas por arquivo de itens")
    args = ap.parse_args(argv)
    if args.bloco < 1:
        ap.error("--bloco precisa ser maior que zero")
    try:
        importar(args.rotulos, args.mensagens, args.saida, args.bloco)
    except ErroImportacao as e:
        print(f"ERRO: {e}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
