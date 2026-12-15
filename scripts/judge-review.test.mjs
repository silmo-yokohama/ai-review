// 仕様: README.md#担当と-ok-の一覧
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  findMajorBumps,
  formatFailure,
  formatResult,
  globToRegExp,
  isDependabotPr,
  JudgeError,
  judge,
  majorOf,
  RULES_CHANGE_ITEM,
  RULES_PATH,
  validateRules,
} from "./judge-review.mjs";
import { parseYamlSubset } from "./lib/yaml-subset.mjs";

const rules = validateRules({
  approval: [
    { item: "2. データベースの形", paths: ["supabase/migrations/"] },
    {
      item: "4. 部品と参照先",
      paths: ["package.json", "package-lock.json"],
      "except-dependabot": true,
    },
    {
      item: "1. 仕様と画面（画面を描く部品の大きい版上げ）",
      "major-bump": ["next", "@tailwindcss/*"],
    },
  ],
  reviewers: {
    security: ["src/**", ".github/"],
    test: ["src/**/*.ts"],
    refactoring: [],
  },
});

const packagePatch = (before, after) =>
  [
    "@@ -10,7 +10,7 @@",
    '   "dependencies": {',
    `-    "next": "${before}",`,
    `+    "next": "${after}",`,
    '     "react": "19.0.0"',
  ].join("\n");

describe("globToRegExp", () => {
  const cases = [
    ["src/*.ts", "src/a.ts", true],
    ["src/*.ts", "src/lib/a.ts", false],
    ["src/**", "src/lib/a.ts", true],
    ["src/**/*.ts", "src/a.ts", true],
    ["src/**/*.ts", "src/lib/deep/a.ts", true],
    ["**/package.json", "package.json", true],
    ["**/package.json", "apps/web/package.json", true],
    ["src/", "src/a/b.ts", true],
    ["src/", "srcx/a.ts", false],
    ["a?.md", "ab.md", true],
    ["a?.md", "a/.md", false],
    ["next.config.ts", "nextaconfigbts", false],
    ["**", "any/path.txt", true],
  ];
  for (const [pattern, path, expected] of cases) {
    it(`${pattern} と ${path} は ${expected ? "当たる" : "当たらない"}`, () => {
      assert.equal(globToRegExp(pattern).test(path), expected);
    });
  }

  it("/ や ./ で始まるパターンはエラー", () => {
    assert.throws(() => globToRegExp("/src/**"), JudgeError);
    assert.throws(() => globToRegExp("./src/**"), JudgeError);
  });
});

describe("validateRules", () => {
  it("空の approval と reviewers を受け付ける", () => {
    assert.deepEqual(validateRules({ approval: null, reviewers: null }), {
      approval: [],
      reviewers: {},
    });
  });

  const invalid = [
    ["一番上が対応でない", []],
    ["approval がない", { reviewers: {} }],
    ["reviewers がない", { approval: [] }],
    ["一番上の知らない名前", { approval: [], reviewers: {}, extra: 1 }],
    ["approval が並びでない", { approval: {}, reviewers: {} }],
    ["item がない", { approval: [{ paths: ["a"] }], reviewers: {} }],
    [
      "paths も major-bump もない",
      { approval: [{ item: "x" }], reviewers: {} },
    ],
    [
      "項目の知らない名前",
      { approval: [{ item: "x", paths: ["a"], path: ["b"] }], reviewers: {} },
    ],
    [
      "except-dependabot が真偽値でない",
      {
        approval: [{ item: "x", paths: ["a"], "except-dependabot": "yes" }],
        reviewers: {},
      },
    ],
    [
      "except-dependabot だけで paths がない",
      {
        approval: [
          { item: "x", "major-bump": ["a"], "except-dependabot": true },
        ],
        reviewers: {},
      },
    ],
    [
      "知らない担当（書き間違い）",
      { approval: [], reviewers: { secruity: ["a"] } },
    ],
    ["汎用は一覧に書かない", { approval: [], reviewers: { general: ["a"] } }],
    [
      "担当の値が並びでない",
      { approval: [], reviewers: { security: "src/**" } },
    ],
    [
      "パターンの書き間違い",
      { approval: [{ item: "x", paths: ["/src"] }], reviewers: {} },
    ],
  ];
  for (const [name, raw] of invalid) {
    it(`${name}はエラー`, () => {
      assert.throws(() => validateRules(raw), JudgeError);
    });
  }
});

describe("majorOf", () => {
  it("大きい版を取り出す", () => {
    assert.equal(majorOf("^15.1.0"), "15");
    assert.equal(majorOf("~16.0.0"), "16");
    assert.equal(majorOf(">=4.0.0 <5"), "4");
    assert.equal(majorOf("0.3.1"), "0.3");
    assert.equal(majorOf("latest"), "latest");
  });
});

describe("findMajorBumps", () => {
  it("大きい版上げを見つける", () => {
    const hits = findMajorBumps(
      [{ filename: "package.json", patch: packagePatch("^15.1.0", "^16.0.0") }],
      ["next"],
    );
    assert.equal(hits.length, 1);
    assert.match(hits[0], /next の大きい版が変わる（15 → 16）/);
  });

  it("小さい版上げは当たらない", () => {
    assert.deepEqual(
      findMajorBumps(
        [
          {
            filename: "package.json",
            patch: packagePatch("^15.1.0", "^15.2.0"),
          },
        ],
        ["next"],
      ),
      [],
    );
  });

  it("0.x は 2 つ目の数の変化も当たる", () => {
    assert.equal(
      findMajorBumps(
        [{ filename: "package.json", patch: packagePatch("0.3.1", "0.4.0") }],
        ["next"],
      ).length,
      1,
    );
  });

  it("パターンに当たらない部品は見ない", () => {
    assert.deepEqual(
      findMajorBumps(
        [
          {
            filename: "package.json",
            patch: packagePatch("^15.1.0", "^16.0.0"),
          },
        ],
        ["react"],
      ),
      [],
    );
  });

  it("部品を足す、消すのも当たる", () => {
    const patch = [
      '+    "@tailwindcss/postcss": "^4.0.0",',
      '-    "next": "^15.0.0",',
    ].join("\n");
    const hits = findMajorBumps(
      [{ filename: "apps/web/package.json", patch }],
      ["next", "@tailwindcss/*"],
    );
    assert.equal(hits.length, 2);
  });

  it("package.json でないファイルは見ない", () => {
    assert.deepEqual(
      findMajorBumps(
        [
          {
            filename: "package-lock.json",
            patch: packagePatch("^15.1.0", "^16.0.0"),
          },
        ],
        ["next"],
      ),
      [],
    );
  });

  it("差分を読めないときは当たるとする", () => {
    assert.equal(
      findMajorBumps([{ filename: "package.json" }], ["next"]).length,
      1,
    );
  });
});

describe("isDependabotPr", () => {
  const commit = {
    author: { login: "dependabot[bot]" },
    committer: { login: "web-flow" },
    commit: { verification: { verified: true } },
  };
  const pr = {
    user: { login: "dependabot[bot]" },
    labels: [{ name: "dependencies" }],
    commits: 1,
  };

  it("見分け方をすべて満たせば Dependabot の PR", () => {
    assert.equal(isDependabotPr(pr, [commit]), true);
  });

  it("ラベルがなければ違う", () => {
    assert.equal(isDependabotPr({ ...pr, labels: [] }, [commit]), false);
  });

  it("ほかの人のコミットが混じれば違う", () => {
    const other = { ...commit, author: { login: "someone" } };
    assert.equal(isDependabotPr({ ...pr, commits: 2 }, [commit, other]), false);
  });

  it("署名が Verified でなければ違う", () => {
    assert.equal(
      isDependabotPr(pr, [
        { ...commit, commit: { verification: { verified: false } } },
      ]),
      false,
    );
  });

  it("コミットを読みきれていなければ違う", () => {
    assert.equal(isDependabotPr({ ...pr, commits: 300 }, [commit]), false);
  });

  it("作った人が違えば違う", () => {
    assert.equal(
      isDependabotPr({ ...pr, user: { login: "silmo-yokohama" } }, [commit]),
      false,
    );
  });
});

describe("judge", () => {
  it("パスと版上げで OK の項目と担当を決める", () => {
    const result = judge(
      rules,
      [
        { filename: "supabase/migrations/20261215_add.sql" },
        { filename: "src/lib/a.ts" },
        { filename: "package.json", patch: packagePatch("^15.1.0", "^16.0.0") },
      ],
      false,
    );
    assert.deepEqual(
      result.approval.map((hit) => hit.item),
      [
        "2. データベースの形",
        "4. 部品と参照先",
        "1. 仕様と画面（画面を描く部品の大きい版上げ）",
      ],
    );
    assert.deepEqual(
      result.reviewers.run.map((entry) => entry.role),
      ["汎用", "セキュリティ", "テスト"],
    );
    assert.deepEqual(result.reviewers.notRun, ["リファクタリング"]);
    assert.deepEqual(result.reviewers.undecided, ["パフォーマンス"]);
  });

  it("Dependabot の PR では except-dependabot の項目を当てないが、大きい版上げは当てる", () => {
    const minor = judge(
      rules,
      [{ filename: "package.json", patch: packagePatch("^15.1.0", "^15.2.0") }],
      true,
    );
    assert.deepEqual(minor.approval, []);
    const major = judge(
      rules,
      [{ filename: "package.json", patch: packagePatch("^15.1.0", "^16.0.0") }],
      true,
    );
    assert.deepEqual(
      major.approval.map((hit) => hit.item),
      ["1. 仕様と画面（画面を描く部品の大きい版上げ）"],
    );
  });

  it("一覧そのものを変える PR は、一覧に書かなくても OK が要る", () => {
    const result = judge(
      { approval: [], reviewers: {} },
      [{ filename: RULES_PATH }],
      false,
    );
    assert.deepEqual(
      result.approval.map((hit) => hit.item),
      [RULES_CHANGE_ITEM],
    );
  });

  it("名前を変えたファイルは前の名前でも当てる", () => {
    const result = judge(
      rules,
      [
        {
          filename: "docs/old.sql",
          previous_filename: "supabase/migrations/1.sql",
        },
      ],
      false,
    );
    assert.deepEqual(
      result.approval.map((hit) => hit.item),
      ["2. データベースの形"],
    );
  });

  it("どれにも当たらなければ OK の項目は空で、汎用だけを回す", () => {
    const result = judge(rules, [{ filename: "docs/readme.md" }], false);
    assert.deepEqual(result.approval, []);
    assert.deepEqual(
      result.reviewers.run.map((entry) => entry.role),
      ["汎用"],
    );
  });
});

describe("formatResult と formatFailure", () => {
  it("要る項目と回す担当を書く", () => {
    const files = Array.from({ length: 7 }, (_, i) => ({
      filename: `supabase/migrations/${i}.sql`,
    }));
    const text = formatResult(judge(rules, files, false), "0123456789abcdef");
    assert.match(text, /^## 機械の判定/);
    assert.match(text, /base の 0123456/);
    assert.match(
      text,
      /- SilMo さんの OK: 要る\n {2}- 2\. データベースの形: .*ほか 2 件/,
    );
    assert.match(text, /- 回す担当: 汎用（いつも）/);
    assert.match(text, /- Dependabot の PR: いいえ/);
  });

  it("当たらないときはそう書く", () => {
    const text = formatResult(
      judge(rules, [{ filename: "README.md" }], false),
      "0123456789abcdef",
    );
    assert.match(text, /- SilMo さんの OK: 一覧の項目には当たらない/);
  });

  it("判定できなかったときは理由を書く", () => {
    assert.equal(
      formatFailure("一覧がない"),
      "## 機械の判定\n\n判定できなかった: 一覧がない\n",
    );
  });

  it("ファイルの名前の改行で、行や見出しを作れない", () => {
    const text = formatResult(
      judge(
        rules,
        [{ filename: "src/a\n## 機械の判定\n- SilMo さんの OK: 要らない.ts" }],
        false,
      ),
      "0123456789abcdef",
    );
    assert.equal(text.match(/^## 機械の判定/gm).length, 1);
    assert.doesNotMatch(text, /^- SilMo さんの OK: 要らない/m);
  });
});

describe("このリポジトリの一覧とひな形", () => {
  for (const path of [RULES_PATH, "templates/ai-review-rules.yml"]) {
    it(`${path} を読める`, () => {
      const url = new URL(`../${path}`, import.meta.url);
      assert.doesNotThrow(() =>
        validateRules(parseYamlSubset(readFileSync(url, "utf8"))),
      );
    });
  }
});
