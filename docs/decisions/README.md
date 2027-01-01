# 決定記録

共通の AI レビューと開発の共通の決まりについて、なぜそう決めたかを、1 つの決定につき 1 つのファイルで残す。書く基準、置き方、決まり、書き方は dev-guideline の [DOC-10〜DOC-14](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/docs.md#doc-10) にある。

## 一覧

今どうなっているかは「今の形」の文書を読む。決定記録は、なぜそうなったかを追うときに読む。

### AI レビュー

| 番号                                                  | 題                                                   | 状態             | 今の形                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| [0001](ai-review/0001-shared-ai-review-repository.md) | 共通の AI レビューをこのリポジトリで一元管理する     | 一部変更（0009） | [README](../../README.md)                                                                |
| [0003](ai-review/0003-stop-review-loop.md)            | 提案は issue に回し、反証役が指摘を確かめる          | 決定             | [共通の手順](../../prompt/review-prompt.md)、[指摘を受けたとき](../handling-findings.md) |
| [0004](ai-review/0004-release-v1-on-merge.md)         | main へのマージで v1 を進め、版のタグを付ける        | 一部変更（0005） | [README の版の決まり](../../README.md#版の決まり)                                        |
| [0005](ai-review/0005-release-v1-reads-pulls.md)      | v1 を配るワークフローに PR を読む権限を足す          | 決定             | [README の権限](../../README.md#権限)                                                    |
| [0006](ai-review/0006-judge-with-rules-list.md)       | 担当と OK の一覧をデータで持ち、スクリプトで判定する | 決定             | [README の担当と OK の一覧](../../README.md#担当と-ok-の一覧)                            |
| [0007](ai-review/0007-tools-for-working-ai.md)        | 作業する AI の道具を、このリポジトリの tools/ に置く | 決定             | [README の作業する AI の道具](../../README.md#作業する-ai-の道具)                        |
| [0008](ai-review/0008-read-dev-guideline.md)          | 開発の共通の決まりを dev-guideline から固定した版で読む | 決定           | [README の動き方](../../README.md#動き方)                                                |
| [0009](ai-review/0009-make-public.md)                 | ai-review を公開する                                 | 決定             | [README の外から読む方へ](../../README.md#外から読む方へ)                                |
| [0010](ai-review/0010-move-project-templates.md)     | 新しいプロジェクトのひな形を dev-guideline に移す    | 決定             | [README の新しいリポジトリを足すとき](../../README.md#新しいリポジトリを足すとき)        |
| [0011](ai-review/0011-skip-reviewed-release.md)      | release から main の PR は、中身が全部レビュー済みなら省く | 決定         | [README の省く条件](../../README.md#release-から-main-の-pr-で省く条件)                 |
| [0012](ai-review/0012-verdict-status.md)            | 判定を、必須の検査と同じ名前の印で main の守りに伝える | 決定             | [README の判定を main の守りに伝える](../../README.md#判定を-main-の守りに伝える)         |

### 開発の決まり

| 番号                                                       | 題                                                                   | 状態 | 今の形                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------- | ---- | ------------------------------- |
| [0002](development-rules/0002-shared-development-rules.md) | 開発の共通の決まりをこのリポジトリに置き、まとめ役に OK の範囲を渡す | 一部変更（0008、0010） | [dev-guideline](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md) |
