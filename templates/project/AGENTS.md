# {リポジトリの名前}：AI が最初に読む案内

{アプリの一行の説明。何を作っていて、誰が使うか}

このファイルは道案内だけを書く。中身はリンク先が正本で、ここには写さない。

## 共通の決まり

SilMo さんの開発リポジトリで共通の決まりは、非公開のリポジトリ [silmo-yokohama/dev-guideline](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md) にある。ルールには変わらない ID（例: `AGT-03`）と強さ（必須・標準・推奨）が付いていて、一覧は [INDEX.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/INDEX.md) にある。作業の前に読む。このリポジトリの決まりと共通の決まりの関係は、共通の [各リポジトリとの関係](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md#各リポジトリとの関係) のとおり。

```bash
gh api "repos/silmo-yokohama/dev-guideline/contents/README.md?ref=v1" -H "Accept: application/vnd.github.raw"
```

共通の決まりを読めないときは、作業を始めずに SilMo さんに伝える。決まりを知らないまま進めないため。

## 作業の前に読むもの

| 知りたいこと                                      | 正本                                                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| ルールの形、強さ、上書き | [共通: README.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md) |
| 役割と決定権 | [共通: roles.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/roles.md) |
| SilMo さんの OK が要る範囲と頼み方 | [共通: approval.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md) |
| PR、コミット、マージの流れ | [共通: workflow.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md) |
| 作業する AI の決まり（権限、テスト、止まる条件） | [共通: agent.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/agent.md) |
| 秘密と個人的なこと | [共通: secrets.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/secrets.md) |
| 部品の取り込み | [共通: supply-chain.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/supply-chain.md) |
| 品質の共通の決まり | [共通: quality.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/quality.md) |
| 文書と決定記録の決まり | [共通: docs.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/docs.md) |
| お金 | [共通: cost.md](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/cost.md) |
| AI レビューの指摘を受けたとき                     | [共通: handling-findings.md](https://github.com/silmo-yokohama/ai-review/blob/v1/docs/handling-findings.md)  |
| PR を出す、指摘に返信する、マージする道具         | [共通: 作業する AI の道具](https://github.com/silmo-yokohama/ai-review/blob/v1/README.md#作業する-ai-の道具) |
| 何を作っているか、全体の構成                      | [docs/specs/overview.md](docs/specs/overview.md)                                                             |
| このリポジトリの進め方（入口、OK の当てはめなど） | [docs/development/workflow.md](docs/development/workflow.md)                                                 |
| このリポジトリの品質の決まり（検査、書き方）      | [docs/development/quality.md](docs/development/quality.md)                                                   |
| このリポジトリだけのレビューの観点                | [.github/ai-review.md](.github/ai-review.md)                                                                 |
| OK が要るファイルと部品、回す担当                 | [.github/ai-review-rules.yml](.github/ai-review-rules.yml)                                                   |
| なぜそう決めたか                                  | [docs/decisions/](docs/decisions/README.md)                                                                  |

文書の一覧は [docs/README.md](docs/README.md) にある。

## いつでも守ること

共通の決まりのうち、特に [変更の進め方](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md)、[仕様書の決まり](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/docs.md#doc-04)、[作業する AI の決まり](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/agent.md)、[秘密](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/secrets.md)、[お金](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/cost.md) を守る。このリポジトリだけのものは次のとおり。

- {このリポジトリだけのもの}
