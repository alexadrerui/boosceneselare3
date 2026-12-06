# Templo do Véu — cenário em Three.js r187

O cenário de [Templo do Véu](https://github.com/viktorkav/templo-do-veu), de viktorkav, recriado em Three.js r187 para rodar no navegador. Só o cenário: as mecânicas de jogo ficaram de fora.

**Online:** https://alexadrerui.github.io/boosceneselare3/

## Controles
- Mouse: olhar (clique para prender o cursor; Esc solta)
- W A S D: andar · Shift: correr · Espaço / C: subir e descer
- F: mede o desempenho numa volta roteirizada de 60 s

## Rodar localmente
```
npm install
npm run dev      # http://127.0.0.1:5180
```
Modos de página: `?mode=capture` (renders das poses e da volta, passo fixo de 1/60 s) e `?mode=perf` (volta em tempo real com consultas de tempo de GPU).

## Alvo e medição
Na máquina alvo (RTX 3060), em 2560×1440, o alvo é tempo de GPU médio ≤ 11 ms e nenhum quadro acima de 16,7 ms.
Última medição da volta de 60 s: média 9,33 ms, p99 10,75 ms e máximo 11,48 ms.

Os modelos, texturas e dados de luz vêm do original, sob licença MIT (ver `LICENSE-templo-do-veu.txt`).

`trabalho/scripts/` guarda os scripts de captura, comparação e medição usados na verificação.
