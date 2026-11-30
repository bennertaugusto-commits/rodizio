# Rodízio — estudos para residência no ritmo do internato

App de estudos com videoaulas do seu canal do Telegram, banco de questões de provas reais, questões originais comentadas, simulados, provas na íntegra, flashcards com revisão espaçada, mapas mentais e cronograma que acompanha o rodízio do internato.

## Para quem vai usar

| Aparelho | Como instalar |
|---|---|
| **Windows** | Abra `Rodizio.exe`. Se o Windows avisar “aplicativo não reconhecido”, clique em *Mais informações → Executar assim mesmo*. Se faltar o componente de janela (WebView2), o próprio Rodízio pergunta e instala. |
| **Mac** | Descompacte `Rodizio-mac.zip` e arraste `Rodizio.app` para Aplicativos. Na primeira vez, clique com o botão direito → *Abrir* (o app não é assinado pela Apple). |
| **Linux** | Dê permissão de execução (`chmod +x Rodizio`) e abra. Se faltar o WebKitGTK, o Rodízio pergunta e instala pelo gerenciador de pacotes; se você recusar, ele abre no navegador. |
| **iPad / iPhone** | Abra o endereço do Rodízio no Safari → *Compartilhar* → *Adicionar à Tela de Início*. |

Cada pessoa usa **a própria chave da API do Telegram** (o app ensina a criar) e, se quiser explicações por IA, **a própria chave da API do Claude**. As chaves e o progresso ficam só no aparelho de cada um. Para levar o progresso de um aparelho a outro, use *Ajustes → Exportar/Importar backup*.

## Para quem vai gerar as versões

Requisitos: Python 3.10+ e Node 18+.

```
pip install pywebview pyinstaller
python tools/build_app.py          # gera dist/ para o sistema atual
```

O `.exe` só é gerado no Windows, o `.app` só no Mac e o binário Linux só no Linux. O arquivo `.github/workflows/build.yml` faz os três automaticamente no GitHub e publica a versão para iPad no GitHub Pages.

Estrutura:
- `web/` — o app (HTML/JS); `web/src` é o código, `web/public` é o que é publicado.
- `desktop/launcher.py` — abre o app numa janela própria no Windows, Mac e Linux.
- `content/questions/` — questões originais comentadas.
- `tools/build_questions.py` — junta os bancos abertos + originais em `web/public/data/questions.json`.

## Créditos das questões

- **HealthQA-BR** — Revalida e ENARE, licença CC BY 4.0 (Larxel/healthqa-br, Hugging Face).
- **DrBodeBench** — Revalida e FUVEST, licença Apache 2.0 (recogna-nlp/drbodebench, Hugging Face).
- **medbench-brasil** — Revalida e ENAMED, licença Apache 2.0 (Precisa-Saude/medbench-brasil, GitHub).

As provas originais são do INEP, da Ebserh e da FUVEST/FMUSP. As licenças acima cobrem as compilações; o conteúdo das provas pertence às respectivas bancas. As questões “Original Rodízio” foram escritas para este app, no estilo das provas regionais, e não são questões oficiais.
