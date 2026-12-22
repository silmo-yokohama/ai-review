# AI レビューへの案内（{リポジトリの名前}）

AI レビューのまとめ役が、共通の手順のあとに読むファイル。このリポジトリだけの前提と観点を書く。共通の手順と全体の流れは [silmo-yokohama/ai-review](https://github.com/silmo-yokohama/ai-review) にある。

## 先に読む文書

1. レビューの前提（技術と版、使う人、安全の前提）を書いた文書。当てはまる指摘かどうかは、ここを基準に判断する
2. `AGENTS.md` か `CLAUDE.md`
3. 品質の決まり、変更の進め方、コードの作りの文書。SilMo さんの OK が要る変更の当てはめは、ファイルの場所や部品の版で決まるものが [担当と OK の一覧](ai-review-rules.yml) にある。それで決まらないものは、変更の進め方の文書にある（例: `docs/development/workflow.md` の「OK が要る変更の当てはめ」）

## 担当を回すとき

[担当と OK の一覧](ai-review-rules.yml) の `reviewers` が正本。形は ai-review の [ひな形](https://github.com/silmo-yokohama/ai-review/blob/v1/templates/ai-review-rules.yml) にある。

## このリポジトリだけの観点

まとめ役が自分で見る。

- （例）仕様書に過去の仕様が残っている、は警告

## 検査のコマンド

```bash
npm ci --ignore-scripts
npm run test:coverage
```

ここに書いたコマンドを流すには、`.github/workflows/ai-review.yml` の `extra-allowed-tools` に同じコマンドを足す。

ほかの検査（書式、Lint、型、ビルド、秘密の混入）は CI が回す。結果は PR の check run で見る。
