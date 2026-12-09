#!/usr/bin/env bash
# Roda todos os testes: importador (Python), SQL (se a pasta privada tests/sql existir) e navegador (Playwright).
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== Importador =="; python3 -m unittest discover -s tests
if [ -x tests/sql/rodar.sh ]; then echo "== SQL =="; tests/sql/rodar.sh; fi
echo "== Navegador ==";  node tests/e2e/roteiro.mjs
echo "== Navegador (pais) =="; node tests/e2e/pais.mjs
