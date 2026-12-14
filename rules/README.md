# 開発の共通の決まり

SilMo さんの開発リポジトリが共通で守る決まり。各リポジトリに写さず、ここを `v1` の版で指す。各リポジトリには、技術で違うところ（検査のコマンド、データベースの変更の手順、部品の名前など）と、そのリポジトリだけの決まりだけを置く。

infra（silmo-yokohama/infra）は性質が違うので、この決まりを使わず、自分のリポジトリに個別の決まりを持つ。

## 一覧

| 文書                       | 中身                                                                     |
| -------------------------- | ------------------------------------------------------------------------ |
| [roles.md](roles.md)       | 役割と決定権。SilMo さん、作業する AI、AI レビューがそれぞれ何を決めるか |
| [approval.md](approval.md) | SilMo さんの OK が要る範囲と、OK の頼み方                                |
| [workflow.md](workflow.md) | ブランチ、コミット、PR、マージの流れ、部品の更新の PR の扱い             |
| [docs.md](docs.md)         | 文書の置き方、仕様書の決まり、決定記録の決まり                           |
| [safety.md](safety.md)     | 秘密と個人情報、お金、部品の取り込みの守り                               |
| [quality.md](quality.md)   | 自動の検査、テスト、書き方、部品を足すときの共通の部分                   |

AI レビューの指摘への応え方は [指摘を受けたとき](../docs/handling-findings.md) にある。新しいプロジェクトの始め方は [templates/project/](../templates/project/README.md) にある。

## 各リポジトリとの関係

- 各リポジトリの決まりは、この決まりに足して、きびしくすることだけができる。ゆるめることはできない。食い違ったら、きびしいほうに従う。例外は、この決まりが SilMo さんの OK を条件に認めたものだけ
- 各リポジトリは、この決まりを技術に当てはめたもの（たとえば「画面を描く部品」がどの部品か、データベースの変更がどのフォルダか）を自分の文書に書く。書いていないところは、この決まりの言葉のまま当てはめ、迷ったらきびしいほうに取る
- 各リポジトリの文書からは、この決まりを `https://github.com/silmo-yokohama/ai-review/blob/v1/rules/…` で指す。中身は写さない
- AI レビューは、[approval.md](approval.md) と [safety.md](safety.md) で PR に SilMo さんの OK が要るかを判断する。仕組みは [README の動き方](../README.md#動き方) にある

## 読み方

このリポジトリは非公開なので、作業する AI は GitHub に入れる道具で読む。

```bash
gh api "repos/silmo-yokohama/ai-review/contents/rules/workflow.md?ref=v1" -H "Accept: application/vnd.github.raw"
```

`v1` の進め方と、版を上げるときの扱いは [版の決まり](../README.md#版の決まり) にある。まだ `v1` に入っていない変更は、各リポジトリには効いていない。
