# 新しいプロジェクトのひな形

新しい開発リポジトリを始めるときに写す文書の型。共通の決まり（[dev-guideline](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md)）は写さずに `v1` で指し、ここにある型には、そのリポジトリだけの部分を書く。

## 写すもの

| ファイル                                                             | 写したあとに書くこと                                                                                                |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| [AGENTS.md](AGENTS.md)、[CLAUDE.md](CLAUDE.md)                       | アプリの一行の説明、道案内の表のうち使う行、「いつでも守ること」のうちそのリポジトリだけのもの                      |
| [docs/README.md](docs/README.md)                                     | 一覧の表から使わない置き場所を消し、残した行の中身を書く                                                            |
| [docs/development/workflow.md](docs/development/workflow.md)         | 変更の入口、ラベル、OK が要る変更のうちファイルの場所で決まらない当てはめと足す項目、データベースの変更、部品の更新 |
| [docs/development/quality.md](docs/development/quality.md)           | 検査の表、言語ごとの書き方、テストのファイルの置き場所と名前、止めている検査の決まり                                |
| [docs/decisions/README.md](docs/decisions/README.md)                 | 分野の見出し。番号は 0001 から始める                                                                                |
| [.github/pull_request_template.md](.github/pull_request_template.md) | チェック欄の検査のコマンド                                                                                          |

仕様書（`docs/specs/`）、ロードマップ（`docs/roadmap.md`）、運用の文書（`docs/operations/`）は、[文書の置き方](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/docs.md#doc-02) を見て、要るものだけをそのアプリで書く。目的と全体の構成（`docs/specs/overview.md`）から書き始める。

## AI レビュー

AI レビューは [新しいリポジトリを足すとき](../../README.md#新しいリポジトリを足すとき) のとおりに、[呼び出し口](../ai-review.yml)、[リポジトリだけの部分](../ai-review.md)、[担当と OK の一覧](../ai-review-rules.yml) を写す。OK が要る変更のうちファイルの場所や部品の版で決まるものは、`docs/development/workflow.md` ではなく一覧に書く。

## 写したあと

- 書き換え忘れの `{…}` が残っていないかを確かめる
- 共通の決まりへのリンクが `blob/v1/` を指しているかを確かめる。ai-review の決定記録へのリンクだけは `blob/main/` にする。決定記録は決まりではなく経緯で、版によらず新しいものを読めばよいため
