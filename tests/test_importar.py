"""Testes do importador. Rode: python3 -m unittest discover -s tests"""
import io
import os
import sys
import tempfile
import unittest

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(RAIZ, "scripts"))
import importar  # noqa: E402

ROTULOS = "ordem,nome,descricao,criterios_inclusao,criterios_exclusao\n1,A,d,i,e\n2,B,d,i,e\n"


class TesteImportar(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def arquivo(self, nome, conteudo):
        caminho = os.path.join(self.dir, nome)
        with open(caminho, "w", encoding="utf-8", newline="") as f:
            f.write(conteudo)
        return caminho

    def rodar(self, mensagens, rotulos=ROTULOS, bloco=300):
        r = self.arquivo("rotulos.csv", rotulos)
        m = self.arquivo("mensagens.csv", mensagens)
        log = io.StringIO()
        res = importar.importar(r, m, os.path.join(self.dir, "saida"), bloco, saida_log=log)
        res["log"] = log.getvalue()
        partes = []
        for a in res["arquivos"]:
            with open(a, encoding="utf-8") as f:
                partes.append(f.read())
        res["sql"] = "".join(partes)
        return res

    def test_virgula_e_aspas_nao_quebram_colunas(self):
        res = self.rodar('rotulo,message_content\nA,"olá, ""mundo"", tudo bem?"\n')
        self.assertEqual(res["mensagens"], 1)
        self.assertIn("'olá, \"mundo\", tudo bem?'", res["sql"])

    def test_ponto_e_virgula_pelo_cabecalho(self):
        res = self.rodar('label;text;extra\nA;"a, b, c";x\nB;oi;y\n')
        self.assertEqual(res["mensagens"], 2)
        self.assertIn("'a, b, c'", res["sql"])

    def test_tab_e_nomes_alternativos(self):
        res = self.rodar("class_name\texamples\nA\tum, dois\n")
        self.assertEqual(res["mensagens"], 1)

    def test_escapa_aspas_simples(self):
        res = self.rodar("rotulo,mensagem\nA,it's ok\n")
        self.assertIn("'it''s ok'", res["sql"])

    def test_remove_repeticoes_exatas(self):
        res = self.rodar("rotulo,mensagem\nA,oi\nA,oi\nB,oi\nA,Oi\n")
        self.assertEqual(res["mensagens"], 3)
        self.assertEqual(res["repetidas"], 1)
        self.assertIn("Repetições exatas removidas (mesmo rótulo e mesma mensagem): 1", res["log"])

    def test_rotulo_inexistente_para_com_erro(self):
        with self.assertRaises(importar.ErroImportacao) as ctx:
            self.rodar("rotulo,mensagem\nA,oi\nZ,tchau\n")
        self.assertIn("'Z'", str(ctx.exception))
        self.assertIn("linhas 3", str(ctx.exception))

    def test_coluna_ausente(self):
        with self.assertRaises(importar.ErroImportacao):
            self.rodar("categoria,mensagem\nA,oi\n")

    def test_alertas_mencao_e_url(self):
        res = self.rodar("rotulo,mensagem\nA,@user oi\nA,@fulano oi\nA,veja https://x.y\nA,www.site.com\n")
        self.assertEqual(res["mencoes"], 1)
        self.assertEqual(res["urls"], 2)
        self.assertIn("ALERTA", res["log"])
        self.assertEqual(res["mensagens"], 4)  # não bloqueia

    def test_blocos(self):
        linhas = "".join(f"A,mensagem {i}\n" for i in range(650))
        res = self.rodar("rotulo,mensagem\n" + linhas, bloco=300)
        nomes = [os.path.basename(a) for a in res["arquivos"]]
        self.assertEqual(nomes, ["10_rotulos.sql", "20_itens_001.sql", "20_itens_002.sql", "20_itens_003.sql"])
        self.assertIn("on conflict (rotulo_id, message_content) do nothing", res["sql"])
        self.assertIn("on conflict (nome) do update set", res["sql"])

    def test_emojis_e_multilinha(self):
        res = self.rodar('rotulo,mensagem\nA,"linha 1\nlinha 2 😀"\n')
        self.assertEqual(res["mensagens"], 1)
        self.assertIn("linha 2 😀", res["sql"])

    def test_bom_utf8(self):
        res = self.rodar("﻿rotulo,mensagem\nA,oi\n")
        self.assertEqual(res["mensagens"], 1)

    def test_campos_demais_avisam(self):
        with self.assertRaises(importar.ErroImportacao):
            self.rodar('rotulo,mensagem\nA,"oi",sobrando\n')

    def test_formato_da_taxonomia_e_descricao_expandida(self):
        tax = 'LABEL,DESCRIPTION,EXPANDED_DESCRIPTION\nA,orig a,\nB,"orig, b","exp b ""x"""\n'
        res = self.rodar("rotulo,mensagem\nA,oi\n", rotulos=tax)
        self.assertEqual(res["rotulos"], 2)
        self.assertIn("(1, 'A', 'orig a', null,", res["sql"])
        self.assertIn("(2, 'B', 'orig, b', 'exp b \"x\"',", res["sql"])
        self.assertIn("descricao_expandida = coalesce(excluded.descricao_expandida", res["sql"])

    def test_descricao_com_quebra_de_linha_e_aspas_simples(self):
        tax = 'nome,descricao\nA,"linha 1\nlinha 2 it\'s"\n'
        res = self.rodar("rotulo,mensagem\nA,oi\n", rotulos=tax)
        self.assertIn("'linha 1\nlinha 2 it''s'", res["sql"])

    def test_exemplo_do_repositorio(self):
        log = io.StringIO()
        res = importar.importar(os.path.join(RAIZ, "data", "rotulos.csv"),
                                os.path.join(RAIZ, "data", "mensagens.exemplo.csv"),
                                os.path.join(self.dir, "saida"), saida_log=log)
        self.assertEqual(res["rotulos"], 3)
        self.assertEqual(res["mensagens"], 15)
        self.assertEqual(res["repetidas"], 1)


if __name__ == "__main__":
    unittest.main()
