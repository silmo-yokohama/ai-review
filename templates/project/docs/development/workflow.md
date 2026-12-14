# 変更の進め方（{リポジトリの名前}）

このリポジトリだけの進め方。ブランチ、コミット、PR、マージの流れは、共通の [変更の進め方](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/workflow.md) に従う。ここには、技術で違うところと、このリポジトリだけの決まりを書く。

## 変更の入口

| 変えるもの | 入口                         | 確かめ方                   |
| ---------- | ---------------------------- | -------------------------- |
| アプリ     | `{ラベル}` ラベルを付けた PR | 自動の検査と AI のレビュー |

<!-- データの登録など、PR を通らない入口があれば足す -->

## OK が要る変更の当てはめ

共通の [OK が要る変更](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/approval.md#ok-が要る変更) が、このリポジトリでどれに当たるか。読み方は共通の [各リポジトリが書くこと](https://github.com/silmo-yokohama/ai-review/blob/v1/rules/approval.md#各リポジトリが書くこと) のとおり（足すものだけで、ゆるめられない）。

- **画面を描く部品:** {例: `next`、`react`、`tailwindcss`}
- **migration:** {例: `supabase/migrations/`}
- **依存の定義と lock、取り込みの設定:** {例: `package.json` の依存、`package-lock.json`、`.npmrc`}
- **アプリの設定:** {例: `next.config.ts`}
- **守りが書いてある文書:** {例: `docs/specs/architecture.md`、`docs/development/review-context.md`}
- **このリポジトリだけで足す項目:** {なければ「なし」}

## データベースの変更

<!-- データベースがなければ節ごと消す。migration の名前、足し方、仕様書と型の直し方、適用の手順 -->

## 部品の更新

<!-- Dependabot の設定のファイル、更新する部品の種類 -->

### 大きい版上げを止めている部品

| 部品 | 止めている理由 | 戻す条件 |
| ---- | -------------- | -------- |

<!-- なければ表ごと消す -->
