# ai-review

SilMo さんの開発リポジトリで共有する AI レビューの仕組みと、開発の共通の決まり。

- **AI レビュー:** PR を、GitHub Actions で動く Claude Code の公式の Action が、まとめ役 1 人と観点ごとの担当 5 人でレビューし、反証役が指摘をもう一度確かめる。共通の手順とワークフローはこのリポジトリで一元管理し、リポジトリごとの前提と観点は各リポジトリの `.github/ai-review.md` に書く
- **開発の共通の決まり:** 役割と決定権、SilMo さんの OK が要る範囲、PR とマージの流れ、文書と決定記録、安全とお金、品質の共通の部分を [rules/](rules/README.md) に置く。各リポジトリは写さずに `v1` で指し、技術で違うところとそのリポジトリだけの決まりだけを持つ

infra（silmo-yokohama/infra）は性質が違うので、どちらも使わず、自分のリポジトリに個別の手順と決まりを持つ。

## 作り

| 部分                             | 置き場所                                                       | 中身                                                                        |
| -------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 共通の手順                       | [prompt/review-prompt.md](prompt/review-prompt.md)             | 指摘のレベル、マージ可かどうか、担当と観点、手順、出力の形                  |
| 手順を渡す action                | [prompt/action.yml](prompt/action.yml)                         | 共通の手順に、対象のリポジトリ、PR の番号、OK が要る範囲を添えて出す        |
| 動かす設定（再利用ワークフロー） | [.github/workflows/review.yml](.github/workflows/review.yml)   | レビューするかどうか、権限、AWS へのログイン、使ってよい道具                |
| 版を配るワークフロー             | [.github/workflows/release.yml](.github/workflows/release.yml) | main へのマージで、版のタグを付け、`v1` を進める                            |
| 指摘を受けた AI の応え方         | [docs/handling-findings.md](docs/handling-findings.md)         | 妥当かどうかの確かめ方、返信の形、手で流す再レビュー、提案の issue と棚卸し |
| 開発の共通の決まり               | [rules/](rules/README.md)                                      | 役割、OK が要る範囲（まとめ役にも渡す）、流れ、文書、安全、品質             |
| 呼び出し口のひな形               | [templates/ai-review.yml](templates/ai-review.yml)             | 各リポジトリの `.github/workflows/ai-review.yml`                            |
| リポジトリだけの部分のひな形     | [templates/ai-review.md](templates/ai-review.md)               | 各リポジトリの `.github/ai-review.md`                                       |
| 新しいプロジェクトのひな形       | [templates/project/](templates/project/README.md)              | AGENTS.md、文書の地図、リポジトリだけの決まりの型、PR のひな形              |
| 決定記録                         | [docs/decisions/](docs/decisions/README.md)                    | なぜこの形にしたか                                                          |

各リポジトリに置くのは、呼び出し口の `.github/workflows/ai-review.yml` と、`.github/ai-review.md`（先に読む文書、担当を回すとき、リポジトリだけの観点、検査のコマンド）だけ。レビューの前提を書いた文書など、`.github/ai-review.md` が指す文書は、そのリポジトリに置く。

## 動き方

- 呼び出し口が、PR を作ったとき、開き直したとき、下書きを外したとき、push したとき、ラベルを付けたときに、このリポジトリの再利用ワークフローを呼ぶ
- `label` を渡したリポジトリでは、そのラベル（例: `app-change`）が付いた下書きでない PR だけをレビューする。空なら下書きでない PR すべて
- 同じ PR で新しく始まると、前のレビューは止まり、新しいほうだけが動く。同じコミットをもう一度レビューすることはしない
- 指摘に理由を返しただけで push する直しがないときは、呼び出し口の Actions を、PR の番号を渡して main から手で流す（[指摘を受けたとき](docs/handling-findings.md)）。このときだけは、同じコミットでも、返した理由を読んでレビューし直す
- Dependabot が自分で push したとき（ほかの PR とぶつかって作り直したとき、まとめた PR に新しい版を足したとき）は動かない。マージの条件は最新のコミットへのレビューなので、マージの前にラベルを外して付け直す
- 共通の手順と、SilMo さんの OK が要る範囲（[rules/approval.md](rules/approval.md) と、そこで指す [rules/safety.md](rules/safety.md)。添える文書の名前は、文書ではここだけに書く。実際に添えるのは [prompt/action.yml](prompt/action.yml) の `for` の並びで、変えるときは両方を同じ PR で直す）は、このリポジトリの呼ばれた版から読む。PR のブランチからは読まないので、PR が自分のレビューの手順や OK の判断を緩められない。`.github/ai-review.md` と、各リポジトリが書いた OK の範囲の当てはめは、まとめ役が PR のブランチのものを読み、共通の範囲に足すものとしてだけ使う
- まとめ役は、担当の指摘を反証役（サブエージェント）に渡し、正しいか、レベルは妥当か、提案なら言う価値があるか、直したときの恩恵と範囲を確かめさせてから、最後の判断をする。外した指摘とレベルを変えた指摘は、理由付きでレビュー本文に残す
- 提案は 1 回目のレビューでだけ出し、作業する AI はその PR では直さずに issue に回す。issue は週 1 回の定期の作業で棚卸しし、直すものは 1 本の PR にまとめる（[指摘を受けたとき](docs/handling-findings.md)）
- AI のレビューは、本文が `## レビュー結果` で始まることで見分ける。GitHub の上では `github-actions[bot]` から出たように見える

## 版の決まり

- 呼び出し口は `@v1` のような大きい版のタグで呼ぶ。main にマージすると、[.github/workflows/release.yml](.github/workflows/release.yml) が `v1` のタグを main の新しいコミットに進め、すべてのリポジトリに一度に効かせる。`v1.0.1` のような小さい版で呼ばないのは、このリポジトリを直すたびに全リポジトリの呼び出し口を書き換えずに済ませるため
- 同じワークフローが、マージのたびに、そのコミットに変わらない版のタグ（`v1.0.0`、`v1.0.1`…）を付ける。いつ何を配ったかを残し、戻す先を名前で言えるようにするため。版のタグは付けたら動かさない
- ワークフローは、`v1` を今の `v1` の後ろ（main の流れの上）へだけ進める。前の版へ戻すときは、SilMo さんが手元の PC から `v1` を戻したい版のタグのコミットへ動かす
- 再利用ワークフローは、手順を渡す action も同じタグ（`silmo-yokohama/ai-review/prompt@v1`）で呼ぶ。タグを進めると、ワークフローと手順が同じコミットにそろう
- 呼び出し口の書き換えが要る変更（入力の名前を変える、権限を足すなど）は、`v2` のタグを作る。直すものは下の「`v2` に移るとき」にある
- このリポジトリを変える PR は、[OK が要る範囲](rules/approval.md#ok-が要る変更) のとおり、すべてマージの前に SilMo さんの OK を待つ
- 共通の決まり（`rules/`）も同じタグで配る。`rules/` だけの変更では版を上げない
- **`v2` に移るとき:** `v1` のタグを進め続けるか止めるか、移り終わるまでに OK が要る範囲や安全の決まりをきびしくするときにどう届けるかは、`v2` を作る PR で SilMo さんが決める。決まるまでは `v2` を作らない。そのうえで、次の 2 つを直す。作業する AI とまとめ役が、違う版の決まりで判断しないようにするため
  1. このリポジトリでは、`v2` のタグを作る PR で、このリポジトリの中で ai-review の版を指す `v1`（`@v1`、`blob/v1/`、`?ref=v1`、版の名前として書いた `v1`。再利用ワークフローの中の `prompt@v1`、`rules/` と `templates/` のリンクや説明を含む）をすべて `v2` に直す。外の部品の版の注記（`# v1.0.298` など）、この「`v2` に移るとき」の文、`docs/decisions/`（当時の記録）は直さない。`git grep -n v1 -- . ':!docs/decisions'` の結果を一つずつ見て、直すものを選ぶ。このリポジトリ自身の呼び出し口（`.github/workflows/ai-review.yml`）は、出ている版でレビューするため、`v2` のタグができたあとの PR で移す
  2. 各リポジトリでは、呼び出し口と同じ PR で、共通の決まりへのリンクと読み方を直す（形は [各リポジトリとの関係](rules/README.md#各リポジトリとの関係) と [読み方](rules/README.md#読み方) のとおり）

## トークンと AWS の役割

Claude のサブスクのトークンは、GitHub の秘密には置かず、AWS の Systems Manager のパラメータストアに 1 つだけ置く。ワークフローは、動くたびに合言葉なしで AWS にログインし（OIDC）、そのパラメータを読む。すべてのリポジトリで同じトークンを使い、入れ替えるときも AWS の 1 か所を直すだけで済む。

AWS のログインの入口と役割（`github-actions-claude-code`）、トークンの置き方と入れ替え方は、infra が持つ（`terraform/foundation/github-actions.tf`、`docs/runbooks/claude-code-oauth-token.md`）。役割はそのパラメータを読むことしかできない。

- PR のイベントで動く実行は、SilMo さんのアカウントのどのリポジトリからでも使える。新しいリポジトリでも、自動のレビューは infra を変えずに動く
- main のブランチで動く実行（手で流す再レビュー）は、infra の役割の条件にリポジトリの名前が載っているときだけ使える。main で動く実行は、手で流したとき以外（schedule、コメントのイベントなど）も区別できないので、リポジトリを名指しする
- main 以外のブランチで動く実行からは使えない。ワークフローの if は、そのブランチのワークフローを書き換えれば効かず、守りにならないため

## 権限

- Action は、Claude の GitHub アプリではなく、このジョブだけの GitHub のトークンで動く。ジョブの権限は、コードを読む、PR に書き込む、検査の結果を読む、AWS にログインする、の 4 つだけで、push はできない
- タグを書き換えられるのは、main へのマージで動く [.github/workflows/release.yml](.github/workflows/release.yml) だけ。権限は、タグを作って動かすための `contents: write` だけで、コードは取り出さない。PR やほかのブランチからは動かない
- 使ってよい道具は、ファイルを読む道具、結果の `review.json` を書く `Write`、担当を回す `Agent` と `Task`、`gh api`、読むための `git` に、呼び出し口の `extra-allowed-tools` で足した検査のコマンドだけ
- 検査のコマンドは PR のコードを動かすので、PR のコードからは、このジョブの GitHub のトークン（PR に書き込める）、Claude のトークン、AWS の一時的な鍵（1 時間で切れ、トークンのパラメータを読むことしかできない）が見える。PR を出すのは SilMo さんと作業する AI と Dependabot だけなので、これを受け入れている
- PR の中で呼び出し口を書き換えると、その PR のレビューは書き換えた設定で動く。GitHub の無料プランの非公開リポジトリではこれを止められないので、`.github/` の変更はセキュリティの担当が見る

## 新しいリポジトリを足すとき

1. [templates/ai-review.yml](templates/ai-review.yml) を `.github/workflows/ai-review.yml` に写し、`label` と `extra-allowed-tools` を決める
2. [templates/ai-review.md](templates/ai-review.md) を `.github/ai-review.md` に写し、中身を書く
3. `label` を使うなら、そのラベルをリポジトリに作る。提案の issue に付ける「AI レビューの提案」のラベルは、作業する AI が最初の提案のときに作る
4. 手で流す再レビューも使うなら、infra の役割の条件にリポジトリを足す PR を出し、SilMo さんが apply する。役割の権限を広げる変更なので、先に SilMo さんに相談する
5. 作業する AI の決まりから [指摘を受けたとき](docs/handling-findings.md) にリンクする。新しいプロジェクトなら、[templates/project/](templates/project/README.md) の型を写し、[共通の決まり](rules/README.md) を指す
6. 提案の issue の棚卸し（[提案の棚卸し](docs/handling-findings.md#提案の棚卸し)）を、週 1 回の定期の作業に足すよう SilMo さんに頼む

## 最初に一度だけする設定

SilMo さんが行う。

1. このリポジトリの Settings > Actions > General > Access で「Accessible from repositories owned by the user」を選ぶ。ほかの非公開リポジトリから、再利用ワークフローと action を使えるようになる
2. GitHub に支払い方法を登録しているときは、Settings > Billing and licensing > Budgets and alerts で、Actions の予算を $0 にし、超えたら止める設定にする。登録していなければ、無料の枠を使い切ると止まるだけで請求はない

## 使用量

- レビューは、SilMo さんのサブスクの使用量から引かれる。担当はサブエージェントで並べて回すので、回す担当の数だけ多く使う。指摘があるときは反証役のサブエージェントも 1 つ回すので、1 回のレビューが 1〜2 分ほど延びる。そのかわり、提案を直すための回がなくなるので、PR あたりの回数は減る。提案の棚卸しの定期の作業も、動くたびに使用量を使う。使用量の上乗せ（usage credits）をオンにしていなければ、上限に当たっても止まるだけで請求はない
- GitHub Actions の実行時間は、呼び出し元のリポジトリで数える。非公開リポジトリの無料の枠は、アカウント全体で月 2,000 分ほど。1 回のレビューは 2〜6 分ほどで、30 分で打ち切る
- AWS（OIDC の入口、IAM の役割、標準のパラメータ）は無料
