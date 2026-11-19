# SPEC.md

## Objetivo

Receber arquivos CSV de sismografia, validar os registros e gerar um relatório visual com exportação local no navegador.

## Entradas

- Um ou mais arquivos CSV enviados pelo usuário.
- Campos técnicos por ponto monitorado, conforme `DATA_SCHEMA.md`.

## Processamento

1. Ler os CSVs no navegador.
2. Normalizar campos numéricos e datas.
3. Validar presença de pelo menos um registro útil.
4. Calcular status de vibração e conformidade.
5. Renderizar a pré-visualização do report.
6. Permitir exportação de PDF, PNG, JSON e nota rápida.

## Saídas

- Relatório visual com a identidade do projeto.
- PDF exportável a partir da pré-visualização.
- PNG do report.
- JSON com os dados consolidados.
- Texto pronto para WhatsApp.

## Regras de Negócio

- A ordem dos registros segue a ordem do CSV e, quando houver múltiplos arquivos, a ordem de seleção.
- A validação falha explicitamente se não houver registros válidos.
- O status de vibração usa o limite configurado na própria interface.
- A conformidade normativa usa a curva NBR 9653 aplicada à frequência de cada eixo e o limite de PSPL (134 dB(L)). Cada ponto que ultrapassa um critério aparece explicitamente na nota WhatsApp, na conclusão e no cartão do ponto; o índice executivo configurado na interface não define conformidade normativa.
- PPV sem frequência do eixo ou PSPL ausente é dado ausente (`DADO AUSENTE`), nunca conformidade implícita.
- Os dados brutos são preservados no JSON exportado.

## Validações

- Campos numéricos são convertidos com tolerância para vírgula decimal.
- Campos ausentes viram `N/D` apenas na apresentação.
- Datas inválidas não interrompem a leitura, mas ficam assinaladas como ausentes.

## Decisões

- O produto ativo é uma aplicação estática para GitHub Pages.
- O fluxo legado em PDF não é mais o caminho principal.
- O processamento local no navegador evita dependência de IA e de backend.
- A identidade visual é resolvida em `branding.palette` dentro de `docs/js/config.js`.
- A série longitudinal usa Cinza Enaex `#38424B`, a série transversal usa Vermelho Enaex `#E20613`, a série vertical mantém o verde `#16A34A` e o verde `#67C70A` é reservado aos estados de conformidade; azul não faz parte do template.

## Visualização dos gráficos

Os gráficos aproveitam a altura e a largura disponíveis, com legendas abaixo e textos ampliados. A curva ABNT é desenhada por segmentos lineares nos vértices configurados; as medições independentes permanecem como pontos, sem interpolação entre locais. A quebra do eixo vertical mantém uma única escala horizontal.

## Apresentação do relatório

Os blocos do relatório são apresentados sem bordas externas. A pré-visualização é criada a partir dos mesmos artefatos gerados localmente e apresentada no site após a geração; uma alteração nas entradas ou opções invalida a visualização anterior.

### Proporção e acomodação dos gráficos

O canvas web usa `figure_width=9`, `figure_height=7`, `web_figure_width=6.5` e `figure_dpi=220`, com área de plotagem mais alta. Os cartões dos pontos mantêm 58 pt e usam espaçamento de 8 pt, com último cartão em y=45 pt. Os espaços do título dos pontos e dos gráficos são 12 e 8 pt. A primeira página mantém até três pontos e o PNG representa essa página.

Os estados de conformidade aparecem como texto em caixa alta na cor do estado, alinhado à direita da linha do nome, com um marcador quadrado vetorial da mesma cor. Não há caixa, contorno nem ícone. O motivo de uma ultrapassagem fica à esquerda desse texto. O PNG é derivado desse mesmo relatório.
