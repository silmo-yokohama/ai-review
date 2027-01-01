# ai-review

SilMo さんの開発リポジトリで共有する AI レビューの仕組み。

- **AI レビュー:** PR を、GitHub Actions で動く Claude Code の公式の Action が、まとめ役 1 人と観点ごとの担当 5 人でレビューし、反証役が指摘をもう一度確かめる。共通の手順とワークフローはこのリポジトリで一元管理し、リポジトリごとの前提と観点は各リポジトリの `.github/ai-review.md` に書く
- **開発の共通の決まり:** 役割と決定権、SilMo さんの OK が要る範囲、PR とマージの流れなどは、リポジトリ [silmo-yokohama/dev-guideline](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md) にある。AI レビューは、その決まりをコミットで固定した版で読み、まとめ役に全文を渡す。このリポジトリの `rules/` は、移った先を示すだけ

infra（silmo-yokohama/infra）は性質が違うので、どちらも使わず、自分のリポジトリに個別の手順と決まりを持つ。マージしたブランチを消す部品だけは、dev-guideline のものを使う。

## 外から読む方へ

このリポジトリの仕組みは、SilMo さんが個人で持つ開発リポジトリのためのもの。ほかのプロジェクトでの使い方は考えていない。

- 公開しているのは、公開のリポジトリからも AI レビューを呼べるようにするため（[決定記録 0009](docs/decisions/ai-review/0009-make-public.md)）
- 外からの PR と issue には対応しない。外からの PR で動く AI レビューは、AWS へのログインで止まる（[トークンと AWS の役割](#トークンと-aws-の役割)）

## 作り

| 部分                             | 置き場所                                                       | 中身                                                                                                                                       |
| -------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 共通の手順                       | [prompt/review-prompt.md](prompt/review-prompt.md)             | 指摘のレベル、マージ可かどうか、担当と観点、手順、出力の形                                                                                 |
| 手順を渡す action                | [prompt/action.yml](prompt/action.yml)                         | 共通の手順に、対象のリポジトリ、PR の番号、機械の判定、開発の共通の決まり（INDEX と `rules/approval.md`）を添え、全文をファイルに置く                                                           |
| 判定のスクリプト                 | [scripts/judge-review.mjs](scripts/judge-review.mjs)           | 担当と OK の一覧から、OK が要るかと回す担当を決める（[担当と OK の一覧](#担当と-ok-の一覧)）                                               |
| 省けるかを確かめる action       | [release-check/action.yml](release-check/action.yml)           | release から main への PR で、中身が全部レビュー済みなら AI レビューを省くと決める（[省く条件](#release-から-main-の-pr-で省く条件)）。中身は [scripts/release-check.mjs](scripts/release-check.mjs) |
| 判定を伝える action | [verdict/action.yml](verdict/action.yml) | AI レビューの判定を、PR の最新のコミットに合否の印で付ける（[判定を main の守りに伝える](#判定を-main-の守りに伝える)）。中身は [scripts/verdict.mjs](scripts/verdict.mjs) |
| 動かす設定（再利用ワークフロー） | [.github/workflows/review.yml](.github/workflows/review.yml)   | レビューするかどうか、権限、AWS へのログイン、使ってよい道具                                                                               |
| 版を配るワークフロー             | [.github/workflows/release.yml](.github/workflows/release.yml) | main へのマージで、版のタグを付け、`v1` を進める                                                                                           |
| 使い終わったブランチを消すワークフロー | [.github/workflows/branches.yml](.github/workflows/branches.yml) | PR をマージすると、使い終わったブランチ（マージ済みのものなど。条件は部品の説明にある）を消す。前の残りも一緒に消える。条件に当たらないものは、OK をもらってから手で動かして消す。中身は dev-guideline の [branches/](https://github.com/silmo-yokohama/dev-guideline/blob/v1/branches/README.md) |
| 指摘を受けた AI の応え方         | [docs/handling-findings.md](docs/handling-findings.md)         | 妥当かどうかの確かめ方、返信の形、手で流す再レビュー、提案の issue と棚卸し                                                                |
| 作業する AI の道具               | [tools/](tools/)                                               | PR を出す、指摘に返信して畳む、提案を issue に回す、PR の状態を見る、条件を確かめてマージする（[作業する AI の道具](#作業する-ai-の道具)） |
| 開発の共通の決まり               | [dev-guideline](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md)                               | 役割、OK が要る範囲、流れ、作業する AI、安全、品質、文書、お金。まとめ役に全文を渡す                                                       |
| 呼び出し口のひな形               | [templates/ai-review.yml](templates/ai-review.yml)             | 各リポジトリの `.github/workflows/ai-review.yml`                                                                                           |
| 判定を伝えるワークフローのひな形 | [templates/ai-review-verdict.yml](templates/ai-review-verdict.yml) | 各リポジトリの `.github/workflows/ai-review-verdict.yml`。main の守りを置いたリポジトリだけ |
| 担当と OK の一覧のひな形         | [templates/ai-review-rules.yml](templates/ai-review-rules.yml) | 各リポジトリの `.github/ai-review-rules.yml`                                                                                               |
| リポジトリだけの部分のひな形     | [templates/ai-review.md](templates/ai-review.md)               | 各リポジトリの `.github/ai-review.md`                                                                                                      |
| 決定記録                         | [docs/decisions/](docs/decisions/README.md)                    | なぜこの形にしたか                                                                                                                         |

各リポジトリに置くのは、呼び出し口の `.github/workflows/ai-review.yml`、担当と OK の一覧の `.github/ai-review-rules.yml`、`.github/ai-review.md`（先に読む文書、リポジトリだけの観点、検査のコマンド）と、main の守りを置いたリポジトリの `.github/workflows/ai-review-verdict.yml` だけ。レビューの前提を書いた文書など、`.github/ai-review.md` が指す文書は、そのリポジトリに置く。

## 動き方

- 呼び出し口が、PR を作ったとき、開き直したとき、下書きを外したとき、push したとき、ラベルを付けたときに、このリポジトリの再利用ワークフローを呼ぶ
- `label` を渡したリポジトリでは、そのラベル（例: `app-change`）が付いた下書きでない PR だけをレビューする。空なら下書きでない PR すべて
- 同じ PR で新しく始まると、前のレビューは止まり、新しいほうだけが動く。同じコミットをもう一度レビューすることはしない
- 指摘に理由を返しただけのときや、PR の本文だけを直したときなど、push する直しがないときは、呼び出し口の Actions を、PR の番号を渡して main から手で流す（[指摘を受けたとき](docs/handling-findings.md)）。このときだけは、同じコミットでも、返した理由と今の本文を読んでレビューし直す
- Dependabot が自分で push したとき（ほかの PR とぶつかって作り直したとき、まとめた PR に新しい版を足したとき）は動かない。マージの条件は最新のコミットへのレビューなので、マージの前にラベルを外して付け直す
- release のブランチから main への PR で、中身が全部レビュー済みのときは、レビューを省き、そのことと理由を PR に残す（[省く条件](#release-から-main-の-pr-で省く条件)）
- 対象のリポジトリの担当と OK の一覧（`.github/ai-review-rules.yml`）を、PR の base のコミットから読み、このリポジトリの呼ばれた版のスクリプトで、OK が要る項目と回す担当を決めて、まとめ役に渡す。まとめ役は、そこから外せず、足すことだけができる。判定できなかったときは、今までどおり AI が判断し、そのことをレビュー本文に書く（[担当と OK の一覧](#担当と-ok-の一覧)）
- 共通の手順は、このリポジトリの呼ばれた版から読む。開発の共通の決まり（dev-guideline の README、INDEX、`rules/` の全文）は、再利用ワークフローの `guideline` ジョブが、コミットで固定した版の dev-guideline から読む。どちらも PR のブランチからは読まないので、PR が自分のレビューの手順や OK の判断を緩められない。`guideline` ジョブは、中身を確かめられない別のリポジトリの action を動かすので、読む権限だけで動かし、AWS へのログインと PR への書き込みの権限を持つ `review` ジョブから切り離している。dev-guideline を取り込めないとき（dev-guideline の review-input は、文書が 1 つでも欠ければ失敗する）と、手順を渡す action（[prompt/action.yml](prompt/action.yml)）が README、INDEX、`rules/approval.md` の見出しを見つけられない、文書の中身が空、文書の顔ぶれが INDEX の一覧と合わないときは、ジョブが止まってレビューが出ない。決まりを読めないまま OK が要らないと見なさないため。dev-guideline を取り込めたかは、Actions の `guideline` ジョブ（review-input が文書を読めたか）と、`review` ジョブの「レビューの手順を読む」ステップ（見出し、中身、文書の顔ぶれ、大きさの確かめ）の両方が成功したかで分かる。手順を渡す action は、全文を `runner.temp` の下のファイルに置いてまとめ役が読めるようにし（[scripts/guideline.mjs](scripts/guideline.mjs)）、手順には INDEX と `rules/approval.md` だけを入れる。環境変数は 1 つ 128KiB（131,072 バイト）までで、全文は今も `guideline` ジョブから action へ環境変数で渡り、手順は claude-code-action へ環境変数で渡る。そのため、全文が 110,000 バイトを超えたとき、手順が 110,000 バイトを超えたときは、上限の手前で分かる理由で止める。`.github/ai-review.md` と、各リポジトリが文書に書いた OK の範囲の当てはめは、まとめ役が PR のブランチのものを読み、共通の範囲と一覧に足すものとしてだけ使う
- まとめ役は、担当の指摘を反証役（サブエージェント）に渡し、正しいか、レベルは妥当か、提案なら言う価値があるか、直したときの恩恵と範囲を確かめさせてから、最後の判断をする。外した指摘とレベルを変えた指摘は、理由付きでレビュー本文に残す
- 提案は 1 回目のレビューでだけ出し、作業する AI はその PR では直さずに issue に回す。issue は週 1 回の定期の作業で棚卸しし、直すものは 1 本の PR にまとめる（[指摘を受けたとき](docs/handling-findings.md)）
- AI レビューは、[作業する AI の道具](#作業する-ai-の道具) の「AI レビューの見分け方」のとおりに見分ける（作者と見出しで決め、取り下げたものは数えない）
- 指摘への返事として読むのは、書き込める人のコメントとレビューだけ。PR の本文の `Closes #番号` の issue（同じリポジトリのもの）は、書き込める人が立てたものだけを、確かめる観点の材料に読む。書き込める人の見分け方は [review-prompt.md の「守ること」](prompt/review-prompt.md#守ること) にある。今は SilMo さんと、SilMo さんのアカウントで書く作業する AI。ほかの人のコメントは、指摘を外す、レベルを下げる、出し直さない理由にしない

## release から main の PR で省く条件

大きい変更は、`release/v2` のような release のブランチに、レビュー済みの PR をためてから main へ入れる（dev-guideline の [FLOW-14](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-14)）。ためるときに見た中身を main へ入れるときにもう一度見ないよう、次の全部に当たるときだけ AI レビューを省く。決めるのは [scripts/release-check.mjs](scripts/release-check.mjs) で、AI は判断しない。

- **PR の形:** 同じリポジトリの `release/名前`（名前に `/` を含まない）から、既定のブランチへの PR
- **中身:** main にまだないコミットが、どれも次のどちらか
  - その release に squash で入った PR のコミットで、PR の最後のコミットへの AI レビューが「マージ可」。次の PR は当てない
    - main を取り込んだ PR。squash で入れると、ぶつかりを直した分がふつうの変更と見分けられなくなるため
    - 入れ先（base）が変わったことのある PR。同じコミットでも差分が変わり、レビューが全部を見ていないことがあるため
  - main をぶつかりなく取り込んだマージのコミット。git が自動でするマージ（`git merge-tree`）と、中身が同じかどうかで見る
- **release のブランチを、force push したことも、消したこともない:** あとで捨てたコミットの中身が、レビューで見られないまま、中の PR の squash に混ざることがあるため。同じ名前のブランチを消して作り直したときも省かない
- **この PR に、AI レビューがまだ出ていない:** 一度でもレビューしたら、最後まで AI レビューで見る。「マージ不可」を、あとから省いて消せないようにするため

release へ直接入れたコミット、ぶつかりを直した取り込み、手で変えたものを混ぜた取り込み、main のほかのブランチの取り込みが 1 つでもあれば、省かずにふつうにレビューする。コミットが 100 個を超えるとき、GitHub の API を呼ぶ回数が 500 回を超えるとき、GitHub や git から読めなかったとき、知らせを PR に残せなかったときも省かない。省かなかった理由は、Actions の実行のまとめに出る。

省いたときは、`github-actions[bot]` が「## AI レビューを省いた」で始まるレビューを PR に残す。書くのは、対象のコミット、中の PR の番号、main を取り込んだ回数、SilMo さんの OK が要るか。手元で `scripts/release-check.mjs` に `--dry-run` を付けて動かしたときは、省くかを決めて出すだけで、PR には何も残さない。

- **OK が要るか:** 次のどれかに当たれば「要る」とする。省いた PR では AI が見ないので、スクリプトが書く。担当と OK の一覧の機械の判定で当たるか、判定できない。中の PR の本文か AI レビューが「要る」か、読めない。中の PR がワークフローに触れる（[AI レビューの見分け方](#作業する-ai-の道具)）
- **自動の検査は省かない:** 省くのは AI レビューだけ。CI は今までどおり動き、マージの道具も合格を確かめる
- **check run は飛ばさない:** 省けるかは `review` ジョブの中で決める。ジョブごと飛ばすと check run が skipped になり、このジョブを必須の検査にしているリポジトリで、確かめないまま通ってしまうため
- **省かずにレビューしたいとき:** 手で流せるリポジトリなら、手で流す。手で流したときは省かない

## 判定を main の守りに伝える

AI レビューの `review` ジョブは、動き終われば、判定が「マージ不可」でも成功で終わる。Dependabot の作り直しなどで飛ばされたときも、GitHub は必須の検査を合格と同じに扱う。そのままでは、main の守りで `review / review` を必須にしても、どちらも止まらない。

そこで、各リポジトリの `.github/workflows/ai-review-verdict.yml`（[ひな形](templates/ai-review-verdict.yml)）が、AI レビューが始まったときと終わったときに [scripts/verdict.mjs](scripts/verdict.mjs) を動かし、開いている PR の最新のコミットに、同じ名前 `review / review` の印（commit status）を付ける。同じ名前の check run と印が両方あるとき、GitHub は [両方の合格を求める](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks) ので、main の守りの設定は変えなくてよい。

| 最新のコミットへの AI レビュー                                        | 印                 |
| --------------------------------------------------------------------- | ------------------ |
| 「マージ可」。release から main の PR では、省いた知らせでもよい      | 合格（success）    |
| 「マージ不可」「レビューできなかった」など、「マージ可」と読めないもの | 不合格（failure）  |
| まだない、前のコミットへのものしかない                                | 待ち（pending）    |

- **効くのは main の守りがあるリポジトリだけ:** 守りがなければ、印は付いても止まらない。作業する AI は、今までどおり `merge-pr.mjs` で条件を確かめてからマージする
- **PR からは変えられない:** ワークフローは既定のブランチのもので動き、PR のコードは取り出さない。AI レビューの見分け方の弱さ（[作業する AI の道具](#作業する-ai-の道具) の「AI レビューの見分け方」）と、PR に足したワークフローが同じ名前の印を付けられることは残る。ワークフローに触れる PR は OK が要る
- **止まらない間がある:** push から印が付くまでの数十秒は、印がない。その間に check run が飛ばされると、GitHub の上では通る。`merge-pr.mjs` は最新のコミットへのレビューを自分で見るので、ここでも止まる
- **レビューのあとすぐマージできないとき:** 印は、レビューが出てから数十秒遅れて付く。`merge-pr.mjs` が「待ち」か「不合格」に `review / review` を挙げ、AI レビューの条件は合っているときは、少し待ってからもう一度流す
- **印はコミットに 1 つ:** 同じコミットを先頭にする PR が何本かあれば、いちばん止まる側の判定を付ける
- **SilMo さんの OK は見ない:** OK が要る PR かどうかは、この印では止めない

## 担当と OK の一覧

ファイルの場所や部品の版のように機械で決められることは、各リポジトリの `.github/ai-review-rules.yml` にデータで書き、[scripts/judge-review.mjs](scripts/judge-review.mjs) で判定する。AI に文章から判断させると、回ごとにぶれるため。ひな形は [templates/ai-review-rules.yml](templates/ai-review-rules.yml)。

- **一覧が正本:** 担当を回すときと、SilMo さんの OK が要る変更のうちファイルの場所や部品の版で決まるもの（共通の [各リポジトリが書くこと](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md#apv-13) の技術への当てはめ）は、この一覧に書く。ファイルの場所で決まらないものだけを、変更の進め方の文書に書く
- **base から読む:** スクリプトは、一覧を PR の base のコミットから読む。PR が自分の一覧をゆるめても、その PR の判定は変わらない。base が既定のブランチでないときは、既定のブランチの一覧でも当て、どちらかで当たれば当たるとする。既定のブランチの一覧は必ず読み、base の一覧はないとき、大きすぎるとき、読めない形のときは使わず、そのことを判定に書く（GitHub から読めなかったときは、判定できなかったにする）。守られていないブランチに一覧をゆるめて置いたり、消したり壊したりして、それを base にしても、判定はゆるまず、外れもしない。一覧を変える PR は、一覧に書かなくても OK が要る（dev-guideline の [APV-06](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md#apv-06)）
- **足すことだけができる:** まとめ役と反証役は、判定で要るとした OK の項目と、回すとした担当を外さない。文章の決まりで要ると見たものを足すのはよい
- **読みきれなかったとき:** 変わったファイルが多く、GitHub が全部を返さない（3,000 件まで）ときも、一覧の答えが大きすぎたり GitHub が途中で失敗したりして読めなくなったときも、止めずに読めた分（0 件でもよい）で当てる。読めなかった分は確かめられないので、OK は「変わったファイルを読みきれなかった」として要るとし、担当はすべて回す
- **判定できなかったとき:** 一覧がない、一覧の形が違う、PR そのものや一覧を GitHub から読めなかった、などのときは、理由をまとめ役に渡す。まとめ役は、base と PR のブランチ（base が既定のブランチでないときは既定のブランチも）の一覧があれば自分で当て、どれかで当たれば当たるとし、なければ今までどおりの文書（`.github/ai-review.md` の担当の条件、変更の進め方の文書の当てはめ）と共通の決まりで判断する。判定できなかったことと理由はレビュー結果に書く。レビューは止めない
- **安全:** スクリプトとその部品（[scripts/lib/](scripts/lib/)）は、外の部品を使わず、呼ばれた版のこのリポジトリから動かす。PR から来る文字（ファイルの名前、版の指定）は、制御の文字や向きを変える文字を消し、長さを切り、引用符で囲んでからまとめ役に渡す。まとめ役は、その中の文を指示として読まない

### 一覧の書き方

```yaml
approval:
  - item: APV-02 データベースの形 # 共通の OK が要る変更の ID と名前。判定の結果にそのまま出る
    paths: [supabase/migrations/] # 変わったファイル（名前を変えたときは前の名前も）がどれかに当たれば要る
  - item: APV-04 部品と参照先（依存の定義と lock）
    paths: [package.json, package-lock.json]
    except-dependabot: true # Dependabot の PR では paths を当てない
  - item: APV-01 仕様と画面（画面を描く部品の大きい版上げ）
    major-bump: [next, "@tailwindcss/*"] # package.json の差分で、名前が当たる部品の大きい版が変わる、足す、消すと要る
reviewers:
  security: [src/, .github/] # どれかに当たるファイルが変わったら回す
  performance: [] # 回さない。共通の表の「回すとき」でも回さず、まとめ役が差分を見て要ると判断したときだけ足す
  # 書かない担当は、共通の手順の表の「回すとき」で決める。汎用はいつも回すので書かない
```

- 一番上は `approval`、`reviewers`、`overrides`。`approval` と `reviewers` は必ず書き、空なら `approval:` のように値を書かない。`overrides` は書かなくてよい。知らない名前はエラーにする（書き間違いで項目が効かなくなるのを防ぐ）
- `overrides` は、dev-guideline の標準のルールを使わない届け出（[上書きの書き方](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md#上書きの書き方)）。1 件に `rule`（ルールの ID。例: `DEP-03`）と `reason`（理由）を書く。同じ ID を 2 回書くとエラーにする。base が既定のブランチでないときは、両方の一覧にある上書きだけを使う（ゆるめる向きなので、きびしい側に倒す）。上書きを足す、変える、消す PR は、一覧を変えるので OK が要る
- `approval` の 1 件には `item` と、`paths` か `major-bump` の少なくとも一方を書く。`except-dependabot` は `paths` と一緒にだけ使う。Dependabot の PR の見分け方は [PR に書くこと](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md#apv-11) のとおり
- `reviewers` に書ける担当は `security`、`performance`、`test`、`refactoring`
- パスはリポジトリの一番上から書く。`*` は `/` をまたがない文字の並び、`**` は `/` をまたぐ文字の並び、`?` は `/` でない 1 文字。`/` で終わるパターンは、そのフォルダの下のすべて。ワイルドカードも終わりの `/` もないパターンは、そのファイルと、同じ名前のフォルダの下のすべてに当たる（`/` を書き忘れても、当たらない側にずれないため）
- `{`、`}`、`[`、`]`、`!` を含むパターンはエラーにする。ほかの道具（gitignore など）では意味を持つが、ここでは文字そのものになり、黙って何にも当たらなくなるため
- `major-bump` は、どのフォルダの `package.json` でも見る。0.x の部品は、2 つ目の数が変わるのも大きい版上げとして扱う。差分が大きく GitHub が中身を返さないとき、版の指定が範囲（`||`、`<`、ハイフン）や `*`、タグで大きい版を読みきれないときは、指定が変われば当たったものとする
- 読める YAML は一部だけ。空白の字下げのブロックの対応と並び、一行の `[a, b]` の並び、引用符あり・なしの文字列、`true` と `false`、コメント。`*`、`@`、`!` などで始まる文字列と、数、日付、`yes`・`no`・`on`・`off` のように YAML で文字列にならない値に見える文字列は、引用符で囲む（ほかの道具と型が食い違わないため）。`[ ]` の中の引用符なしの値には `[`、`]`、`{`、`}` を書けない。64 KB（65,536 バイト、UTF-8 で数える）を超える文と、16 段より深い入れ子もエラーにする。それ以外の書き方はエラーにする。実行環境に YAML を読む部品を入れずに済ませるため

### 今あるリポジトリが移るとき

一覧を置く前から ai-review を使っているリポジトリは、次の順で移る。置くまでのあいだも、まとめ役は今までどおりの文書で判断するので、レビューは止まらない。

1. [templates/ai-review-rules.yml](templates/ai-review-rules.yml) を `.github/ai-review-rules.yml` に写す
2. 変更の進め方の文書にある、ファイルの場所や部品の版で決まる OK の当てはめを `approval` に、`.github/ai-review.md` の担当を回す条件を `reviewers` に移す。リポジトリで回さないと決めている担当は `[]` と書く
3. 移したものは、文書から消して一覧を指すようにする。同じ PR で消してよい。一覧は base から読むので、この PR のレビューは base の文書で判断される
4. この PR は一覧を変えるので、SilMo さんの OK が要る（dev-guideline の [APV-06](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md#apv-06)）。マージした次の PR から、判定が効く

## 作業する AI の道具

各リポジトリの作業する AI が、PR の流れでよく使う手順を、共通の決まりのとおりに 1 回で呼べるようにした道具。手順を毎回文書から組み立てると、書き違いと読み込みの手間が出るため（recipe-book の課題 #29）。Node の標準と `gh api` だけで動き、外の部品は使わない。

道具は `v1` のものを取って、対象のリポジトリのフォルダで動かす。リポジトリは git の origin から読む（`--repo owner/name` でも渡せる）。

```bash
d="$(mktemp -d)" && gh api repos/silmo-yokohama/ai-review/tarball/v1 | tar -xz -C "$d" --strip-components=1
node "$d/tools/pr-status.mjs" --pr 12
```

| 道具                    | すること                                                                                                                                                                                                         | 決まり                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `open-pr.mjs`           | 本文の「SilMo さんの OK」の書き出しが「要る」か「要らない」になっているかを確かめて、PR を出す。下書きで出し、`--label` のラベルを付けてから下書きを外す（`--draft` なら下書きのまま）                           | [PR の流れ](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-08)                                                      |
| `reply-findings.mjs`    | JSON のファイル（`[{"comment": 番号, "body": "返信"}]`）の返信を指摘のコメントに付け、スレッドを畳む。畳むのだけ失敗したら `--only-resolve` でやり直す                                                           | [指摘を受けたとき](docs/handling-findings.md) の 5 と 6                                       |
| `proposal-to-issue.mjs` | 提案を 1 件、ラベル「AI レビューの提案」の issue にし、提案のコメントに返信して畳む。同じファイルの issue があれば止まって一覧を出すので、読んで、同じ趣旨なら `--append 番号`、違うか、「完了」で閉じてあれば `--new` を付けて流し直す  | [提案を issue に回す](docs/handling-findings.md#提案を-issue-に回す)                          |
| `pr-status.mjs`         | 最新の AI レビュー、自動の検査、畳んでいない指摘、SilMo さんの OK、マージの条件を出す（`--json` も）。何も書き込まない                                                                                           | [マージの条件](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-11)                                                |
| `merge-pr.mjs`          | マージの条件を確かめ、全部そろえば、確かめた先頭のコミットを指定して squash でマージする。main のコミットは、題を「PR のタイトル (#番号)」、本文を PR のコミットの題の箇条書きにする。`--dry-run` は確かめるだけ | [マージの条件](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-11)、[PR の流れ](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-08) の 5 |

- **マージの条件は変えない:** `merge-pr.mjs` が確かめるのは、共通のマージの条件のうち機械で確かめられるもの（検査が全部合格、最新のコミットへの AI レビューがマージ可、ぶつかりがない）と、OK の条件。release から main への PR では、最新のコミットへの省いた知らせを、マージ可の AI レビューの代わりにする（[省く条件](#release-から-main-の-pr-で省く条件)）。仕様書、設計書、決定記録の条件は機械では確かめられないので、マージの前に作業する AI が見る。道具はそのことを出力に書く
- **OK がないとマージしない:** 本文の「SilMo さんの OK」か最新の AI レビューが「要る」とする PR（欄がない、はっきりしないとき、AI レビューの OK の行を読めないときも要るとする）と、「受け入れる警告」がある PR は、`--ok` に SilMo さんの OK（言葉か、それがある場所）を渡さないとマージしない。渡した OK はマージのコミットに残す。道具は OK の言葉が本物かを確かめられないので、`--ok` に書けるのは SilMo さん本人から受けた OK だけ
- **release への PR だけの引数:** 画面の OK（APV-01）だけが要る PR は、`--screen-later` を付けると、OK を main へ入れる PR でもらうことにして、先に release へ入れられる。プレビューは release に入ってから出るため。本文の欄と AI レビューの OK の行の両方が、APV-01 だけを挙げているときに限る。本文の欄は「要る: APV-01（理由）」の形で書く。ほかの項目がある（ID のないものも含む）、ID が書いていない、この形で読めない、ワークフローに触れる、のどれかなら断る。画面の変わらない仕様だけの変更かは道具では見分けられないので、画面が変わる PR にだけ使う。`--merge-commit` は、main の取り込みでぶつかりを直した PR を、squash ではなくマージのコミットで入れる（dev-guideline の [FLOW-11](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-11)、[FLOW-14](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/workflow.md#flow-14)）
- **OK の読み方:** 本文の「SilMo さんの OK」は、欄の最初の中身のある行の書き出しの語（「要る」「要らない」）だけで、要るかを読む。後ろの理由は、`--screen-later` のときに、画面だけかを見るほかは読まない。AI レビューは、結果の形の「概要」の `SilMo さんの OK:` の行の頭の語で読む（[AI レビューの手順](prompt/review-prompt.md) の結果の形）
- **AI レビューの見分け方:** AI レビューとして数えるのは、書いた人が `github-actions[bot]`（GitHub Actions が `GITHUB_TOKEN` で書いたもの）で、本文が「## レビュー結果」で始まり、取り下げられていないもの。ほかの人やほかのアプリが同じ見出しで出したレビューは数えない。「## AI レビューを省いた」で始まる知らせも、同じ見分け方で読む。ただし、これは書いた人の名前を見るだけで、AI レビューのワークフローが出した証明にはならない。同じリポジトリのほかのワークフローや、PR が足したり変えたりしたワークフローも、同じ名前で出せる。そのため、PR が `.github/workflows/` か `.github/actions/` の下に触れる（最後の差分のほか、PR のどれかのコミットで足す、変える、消す、名前を変えるのも含む。base を取り込んだマージのコミットで入ったものも含む）とき、または変わったファイルやコミットを読みきれないときは、AI レビューが何と言っても OK が要るとする。見るのは、今の PR のコミットの一覧にあるコミットだけ。force push で履歴から外したコミットで足したワークフローや、別のブランチの push で動くワークフローは見分けられないので、この守りの外になる。この守りは、書き込みの権限で PR のファイルを動かすワークフローが、この 2 つの場所のほかにないリポジトリでだけ効く（ai-review はそう）。たとえば `pull-requests: write` を持つ CI が PR の `npm test` を流すリポジトリでは、PR が `package.json` を変えるだけで同じ名前のレビューを出せるので、名前での見分けは守りにならない。道具を使うリポジトリは、自分の CI がこの前提を崩していないかを確かめる
- **終わりのコード:** うまくいけば 0、エラーは 1、`merge-pr.mjs` が条件不足でマージしなかったときは 2、`proposal-to-issue.mjs` が同じファイルの issue を見つけて止まったときは 3
- **署名:** コメントや issue の後ろに足す文（署名など）は、`--footer-file` にファイルで渡す
- **スレッドと下書き:** スレッドを畳むのと下書きを外すのは REST に道がないので、GraphQL を使う。クラウドの Claude Code の環境は GraphQL を通さないかわりに `pulls/{番号}/ccr/` の道を用意しているので、そちらを先に試し、GitHub が 404 を返したら GraphQL に切り替える
- **権限:** 道具は、動かした人の `gh` の権限で書き込む（PR、コメント、issue、ラベル、マージ）。権限を足すことはしない
- **テスト:** 偽物の GitHub を使ったテストを、[.github/workflows/check.yml](.github/workflows/check.yml) で PR ごとに回す

## 版の決まり

- 呼び出し口は `@v1` のような大きい版のタグで呼ぶ。main にマージすると、[.github/workflows/release.yml](.github/workflows/release.yml) が `v1` のタグを main の新しいコミットに進め、すべてのリポジトリに一度に効かせる。`v1.0.1` のような小さい版で呼ばないのは、このリポジトリを直すたびに全リポジトリの呼び出し口を書き換えずに済ませるため
- 同じワークフローが、`v1` が指したコミットに、変わらない版のタグ（`v1.0.0`、`v1.0.1`…）を付ける。いつ何を配ったかを残し、戻す先を名前で言えるようにするため。`v1` が指すコミットに版のタグがなければ（PC から進めたときなど）、次に動いたときに付ける。版のタグは付けたら動かさない。続けてマージされると、間のマージのコミットには付かないことがある（待っている実行が、あとの実行に置き換わるため）
- ワークフローが `v1` を進めるのは、今の main の先頭で、今の `v1` からそこまでのコミットが、どれも main にマージされた PR に入っているときだけ。直接 push したコミットがあるとエラーで止まり、そのあとの PR のマージでも、その範囲を含むかぎり止まる。直接 push のエラーが出たら、SilMo さんが確かめるまでほかの PR をマージしない。確かめて配ってよければ、SilMo さんが PC から `v1` を main の先頭へ進め、版のタグも付ける。まずければ、取り消す PR をマージしてから、同じように PC から進める。古い実行を Re-run しても、main の先頭でなければ何もしない。main にブランチの守りを設定していないので、PR のブランチをそのまま main へ push すると、GitHub がその PR をマージ済みにし、この確かめを通ることがある
- ワークフローは、`v1` を今の `v1` の後ろ（main の流れの上）へだけ進める
- **PC から `v1` を動かすとき:** 同じコミットに版のタグがなければ、次の版のタグ（`v1.0.N`、N は一番大きい番号に 1 を足したもの）も一緒に付ける。戻したことを見つけるのに版のタグを使うため。`v1` も版のタグも、注釈なしのタグにする（`git tag v1.0.N <コミット>`。`-a` は付けない）。注釈付きのタグがあると、ワークフローはエラーで止まる
- **前の版へ戻すとき:** SilMo さんが手元の PC から `v1` を戻したい版のタグのコミットへ動かす。ワークフローは、`v1` が一番大きい版のタグより前にあるのを見て、そのあとのマージでは `v1` を動かさずにエラーで止まる。まずい変更を取り消す PR をマージしたら、SilMo さんが PC から `v1` をそのマージコミットへ進め、版のタグも付ける。次のマージから、また自動で進む
- **ワークフローのファイルを変えるマージ:** このジョブのトークンでは、GitHub が `.github/workflows/` を変えるコミットへのタグの移動を拒むことがある。そのときはジョブがエラーで止まり、`v1` も版のタグも動かない。SilMo さんが PC から `v1` をそのマージコミットへ進め、版のタグも付ける
- 再利用ワークフローは、手順を渡す action と省けるかを確かめる action も同じタグ（`silmo-yokohama/ai-review/prompt@v1` と `release-check@v1`）で呼ぶ。タグを進めると、ワークフローと手順が同じコミットにそろう
- 呼び出し口の書き換えが要る変更（入力の名前を変える、権限を足すなど）は、`v2` のタグを作る。直すものは下の「`v2` に移るとき」にある
- このリポジトリを変える PR は、[OK が要る範囲](https://github.com/silmo-yokohama/dev-guideline/blob/v1/rules/approval.md#ok-required) のとおり、すべてマージの前に SilMo さんの OK を待つ
- 開発の共通の決まりは dev-guideline の版で配る。レビューは [review.yml](.github/workflows/review.yml) で固定した SHA の版を、作業する AI と人は dev-guideline の `v1` のタグを読む。dev-guideline を変えるときは次の順に進める
  1. dev-guideline の PR をマージすると、dev-guideline のワークフローが `v1` を進め、動かさない版のタグ（`v1.0.N`）を付ける（[dev-guideline の版の決まり](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md#版の決まり)）。ここから 3 までの間は、作業する AI が新しい版を、レビューが前の版を読む（呼び出し口が `@v1` で、このリポジトリの `v1` は 3 のマージまで進まないため。2 の PR のレビューも前の版を読む）
  2. このリポジトリで、review.yml と [branches.yml](.github/workflows/branches.yml) の SHA と版の注記を直す PR を出す。新しい SHA には、dev-guideline の版のタグ（`v1.0.N`）が付いていることを（`gh api repos/silmo-yokohama/dev-guideline/git/ref/tags/v1.0.N` の指すコミットと比べて）確かめ、注記にその版を書く。公開のリポジトリでは、フォークに push したコミットも同じ `owner/repo@SHA` の形で呼べてしまうため。dev-guideline の差分（review-input の中身を含む）は、このリポジトリの AI レビューでは読めないので、作業する AI が読んで PR の本文に書き、SilMo さんが OK の前に確かめる。review-input の出力の形（見出しの行、見出しの前の区切りの空行・`---`・空行、文書の名前の README.md・INDEX.md・`rules/*.md` の形）と、INDEX.md の分野の見出しの形（`## [分野](rules/文書.md)`）が [scripts/guideline.mjs](scripts/guideline.mjs) の確かめと合うか、全文と手順の大きさが 110,000 バイトに収まるかも確かめる。上限を超える全文は、dev-guideline の `npm run check` もマージの前に止める。全文が上限に近づいたら、全文を環境変数で渡さない作り（dev-guideline の側でファイルにして渡すなど）に変える（[#53](https://github.com/silmo-yokohama/ai-review/issues/53)）
  3. その PR をマージすると、このリポジトリの `v1` が進み、全リポジトリのレビューが新しい版で動く。2 の PR は、版のずれを短くするため、ほかの PR より先に進める
  4. 新しい版を取り込めたかは、3 のマージで `v1` が進んだあと、最初に動いた AI レビューで確かめる。`guideline` ジョブと「レビューの手順を読む」ステップが通り、まとめ役が新しい版の決まり（変わったルールの題など）で判断していれば取り込めている。失敗したときは、上の「前の版へ戻すとき」のとおり SilMo さんが PC から `v1` を前の版のタグのコミットへ戻し、そのあとで SHA を戻す PR か直す PR を出す。取り込めない版のままでは、その PR にもレビューが出ないため
- **`v2` に移るとき:** `v1` のタグを進め続けるか止めるか、移り終わるまでに OK が要る範囲や安全の決まりをきびしくするときにどう届けるかは、`v2` を作る PR で SilMo さんが決める。決まるまでは `v2` を作らない。そのうえで、次の 2 つを直す。作業する AI とまとめ役が、違う版の決まりで判断しないようにするため
  1. このリポジトリでは、`v2` のタグを作る PR で、このリポジトリの中で ai-review の版を指す `v1`（`@v1`、`blob/v1/`、`?ref=v1`、版の名前として書いた `v1`。再利用ワークフローの中の `prompt@v1` と `release-check@v1`、`templates/` のリンクや説明を含む）をすべて `v2` に直す。silmo-yokohama/dev-guideline を指す `v1`（`rules/` と `templates/project/` の移った先の案内など）は dev-guideline の版なので直さない。外の部品の版の注記（`# v1.0.298` など）、この「`v2` に移るとき」の文、`docs/decisions/`（当時の記録）は直さない。`git grep -n v1 -- . ':!docs/decisions'` の結果を一つずつ見て、直すものを選ぶ。このリポジトリ自身の呼び出し口（`.github/workflows/ai-review.yml`）は、出ている版でレビューするため、`v2` のタグができたあとの PR で移す
  2. 各リポジトリでは、呼び出し口と同じ PR で、共通の決まりへのリンクと読み方を直す（形は [各リポジトリとの関係](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md#各リポジトリとの関係) と [読み方](https://github.com/silmo-yokohama/dev-guideline/blob/v1/README.md#読み方) のとおり）

## トークンと AWS の役割

Claude のサブスクのトークンは、GitHub の秘密には置かず、AWS の Systems Manager のパラメータストアに 1 つだけ置く。ワークフローは、動くたびに合言葉なしで AWS にログインし（OIDC）、そのパラメータを読む。すべてのリポジトリで同じトークンを使い、入れ替えるときも AWS の 1 か所を直すだけで済む。

AWS のログインの入口と役割（`github-actions-claude-code`）、トークンの置き方と入れ替え方は、infra が持つ（`terraform/foundation/github-actions.tf`、`docs/runbooks/claude-code-oauth-token.md`）。役割はそのパラメータを読むことしかできない。

- PR のイベントで動く実行は、SilMo さんのアカウントのどのリポジトリからでも使える。新しいリポジトリでも、自動のレビューは infra を変えずに動く
- フォークから出た PR では、GitHub がジョブの書き込みの権限を読むだけに落とし、AWS へのログイン（`id-token: write`）も渡さない。公開のリポジトリに知らない人が PR を出しても、ログインで止まり、Claude のトークンは読めない。非公開のリポジトリでは、Settings の Actions の「Send write tokens to workflows from pull requests」をオンにするとこの守りが外れうるので、オンにしない（役割の条件では、フォークの PR を見分けられない）
- main のブランチで動く実行（手で流す再レビュー）は、infra の役割の条件にリポジトリの名前が載っているときだけ使える。main で動く実行は、手で流したとき以外（schedule、コメントのイベントなど）も区別できないので、リポジトリを名指しする
- main 以外のブランチで動く実行からは使えない。ワークフローの if は、そのブランチのワークフローを書き換えれば効かず、守りにならないため

## 権限

- Action は、Claude の GitHub アプリではなく、このジョブだけの GitHub のトークンで動く。ジョブの権限は、コードを読む、PR に書き込む、検査の結果を読む、AWS にログインする、の 4 つだけで、push はできない
- issue を読む権限（`issues: read`）は付けていない。公開のリポジトリの issue は、権限がなくても読める。非公開では読めない。読めなかったときの扱いは [review-prompt.md の「2. 読む」](prompt/review-prompt.md#2-読む) にある
- 判定のスクリプトは、このジョブの GitHub のトークンで、対象の PR と、変わったファイル、コミット、base の一覧を読むだけで、書き込まない
- 省けるかを確かめるスクリプトは、同じトークンで、release から main への PR と、中の PR、コミット、レビューを読む。書き込むのは、省いた知らせのレビュー 1 つだけ
- ワークフローのうち、タグを書き換えるのは main への push で動く [.github/workflows/release.yml](.github/workflows/release.yml) だけにする。権限は `contents: write` と、PR を読むための `pull-requests: read`。`contents: write` はブランチへの push もできるが、スクリプトはコードを取り出さず、タグの ref を作る・動かすことだけを書き込みに使う。タグの守り（ルールセット）は設定していないので、push できる人と、`contents: write` を持つワークフローをブランチに足した push からは、タグを動かせる。`.github/` の変更はセキュリティの担当が見る
- ほかに `contents: write` を渡すのは、PR のマージのあとと、手で動かしたとき（`workflow_dispatch`）に動く [.github/workflows/branches.yml](.github/workflows/branches.yml) だけにする。権限の上では release.yml と同じことができるが、SHA で固定した dev-guideline の部品がブランチを消すことだけに使う。このリポジトリのファイルは動かさない。消すものと戻し方は [部品の説明](https://github.com/silmo-yokohama/dev-guideline/blob/v1/branches/README.md) にある
- 判定を伝えるスクリプトは、各リポジトリの `ai-review-verdict.yml` のトークンで、開いている PR とそのレビューを読む。書き込むのは、コミットの印（`statuses: write`）だけ。AI は動かさない
- 使ってよい道具は、ファイルを読む道具、結果の `review.json` を書く `Write`、担当を回す `Agent` と `Task`、`gh api`、読むための `git` に、呼び出し口の `extra-allowed-tools` で足した検査のコマンドだけ
- 検査のコマンドは PR のコードを動かすので、PR のコードからは、このジョブの GitHub のトークン（PR に書き込める）、Claude のトークン、AWS の一時的な鍵（1 時間で切れ、トークンのパラメータを読むことしかできない）が見える。PR を出すのは SilMo さんと作業する AI と Dependabot だけなので、これを受け入れている。フォークから出た PR は AWS へのログインで止まり、検査のコマンドまで進まない
- PR の中で呼び出し口を書き換えると、その PR のレビューは書き換えた設定で動く。これを止める設定はないので、`.github/` の変更はセキュリティの担当が見る

## 新しいリポジトリを足すとき

1. [templates/ai-review.yml](templates/ai-review.yml) を `.github/workflows/ai-review.yml` に写し、`label` と `extra-allowed-tools` を決める
2. [templates/ai-review.md](templates/ai-review.md) を `.github/ai-review.md` に写し、中身を書く
3. [templates/ai-review-rules.yml](templates/ai-review-rules.yml) を `.github/ai-review-rules.yml` に写し、OK が要るファイルと部品、担当を回すときを書く。main に入るまでは、そのリポジトリの PR では判定できず、AI の判断で続く
4. main の守りで `review / review` を必須にするなら、[templates/ai-review-verdict.yml](templates/ai-review-verdict.yml) を `.github/workflows/ai-review-verdict.yml` に写す
5. `label` を使うなら、そのラベルをリポジトリに作る。提案の issue に付ける「AI レビューの提案」のラベルは、作業する AI が最初の提案のときに作る
6. 手で流す再レビューも使うなら、infra の役割の条件にリポジトリを足す PR を出し、SilMo さんが apply する。役割の権限を広げる変更なので、先に SilMo さんに相談する
7. 作業する AI の決まりから [指摘を受けたとき](docs/handling-findings.md) にリンクする。新しいプロジェクトの文書の型と検査の一式は、dev-guideline の [templates/](https://github.com/silmo-yokohama/dev-guideline/blob/v1/templates/README.md) を写す
8. 提案の issue の棚卸し（[提案の棚卸し](docs/handling-findings.md#提案の棚卸し)）を、週 1 回の定期の作業に足すよう SilMo さんに頼む

## 最初に一度だけする設定

SilMo さんが行う。

1. このリポジトリと silmo-yokohama/dev-guideline を公開する。公開のリポジトリの再利用ワークフローと action は、呼ぶ側の公開・非公開によらず、Access の設定なしで呼べる
2. GitHub に支払い方法を登録しているときは、Settings > Billing and licensing > Budgets and alerts で、Actions の予算を $0 にし、超えたら止める設定にする。登録していなければ、無料の枠を使い切ると止まるだけで請求はない

## 使用量

- レビューは、SilMo さんのサブスクの使用量から引かれる。担当はサブエージェントで並べて回すので、回す担当の数だけ多く使う。指摘があるときは反証役のサブエージェントも 1 つ回すので、1 回のレビューが 1〜2 分ほど延びる。そのかわり、提案を直すための回がなくなるので、PR あたりの回数は減る。提案の棚卸しの定期の作業も、動くたびに使用量を使う。使用量の上乗せ（usage credits）をオンにしていなければ、上限に当たっても止まるだけで請求はない
- GitHub Actions の実行時間は、呼び出し元のリポジトリで数える。公開のリポジトリから呼ぶ分はかからない。非公開リポジトリの無料の枠は、アカウント全体で月 2,000 分ほど。1 回のレビューは 2〜6 分ほどで、30 分で打ち切る
- AWS（OIDC の入口、IAM の役割、標準のパラメータ）は無料
