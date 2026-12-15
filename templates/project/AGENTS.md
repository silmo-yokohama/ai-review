# {リポジトリの名前}：AI が最初に読む案内

{アプリの一行の説明。何を作っていて、誰が使うか}

このファイルは道案内だけを書く。中身はリンク先が正本で、ここには写さない。

## 共通の決まり

SilMo さんの開発リポジトリで共通の決まりは、非公開のリポジトリ [silmo-yokohama/ai-review の rules/](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/README.md) にある。作業の前に読む。このリポジトリの決まりと共通の決まりの関係は、共通の [各リポジトリとの関係](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/README.md#各リポジトリとの関係) のとおり。

```bash
gh api "repos/silmo-yokohama/ai-review/contents/rules/README.md?ref=v1" -H "Accept: application/vnd.github.raw"
```

共通の決まりを読めないときは、作業を始めずに SilMo さんに伝える。決まりを知らないまま進めないため。

## 作業の前に読むもの

| 知りたいこと                                      | 正本                                                                                                         |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 役割と決定権                                      | [共通: roles.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/roles.md)                         |
| SilMo さんの OK が要る範囲と頼み方                | [共通: approval.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/approval.md)                   |
| PR、コミット、マージの流れ                        | [共通: workflow.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/workflow.md)                   |
| 文書と決定記録の決まり                            | [共通: docs.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/docs.md)                           |
| 安全とお金                                        | [共通: safety.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/safety.md)                       |
| 品質の共通の決まり                                | [共通: quality.md](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/quality.md)                     |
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

共通の決まりのうち、特に [変更の進め方](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/workflow.md)、[仕様書の決まり](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/docs.md#仕様書の決まり)、[安全とお金](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/safety.md) を守る。このリポジトリだけのものは次のとおり。

- {このリポジトリだけのもの}
