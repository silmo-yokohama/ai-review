// 仕様: README.md#担当と-ok-の一覧
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseYamlSubset, YamlSubsetError } from "./yaml-subset.mjs";

describe("parseYamlSubset", () => {
  it("対応、並び、並びの中の対応を読む", () => {
    const text = [
      "# 先頭のコメント",
      "approval:",
      "  - item: 2. データベースの形 # 行末のコメント",
      "    paths:",
      '      - "supabase/migrations/**"',
      "    except-dependabot: false",
      "  - item: '4. 部品と参照先'",
      '    paths: [package.json, "package-lock.json"]',
      "    except-dependabot: true",
      "reviewers:",
      "  security:",
      "  - src/",
      "  test: []",
      "",
    ].join("\n");
    assert.deepEqual(parseYamlSubset(text), {
      approval: [
        {
          item: "2. データベースの形",
          paths: ["supabase/migrations/**"],
          "except-dependabot": false,
        },
        {
          item: "4. 部品と参照先",
          paths: ["package.json", "package-lock.json"],
          "except-dependabot": true,
        },
      ],
      reviewers: { security: ["src/"], test: [] },
    });
  });

  it("値のない名前は null にする（YAML と同じ）", () => {
    assert.deepEqual(parseYamlSubset("approval:\nreviewers:\n"), {
      approval: null,
      reviewers: null,
    });
  });

  it("空の文書は null", () => {
    assert.equal(parseYamlSubset("# コメントだけ\n\n"), null);
  });

  it("引用符の中の # と、空白の付かない # はコメントにしない", () => {
    assert.deepEqual(parseYamlSubset('a: "x # y"\nb: c#d\n'), {
      a: "x # y",
      b: "c#d",
    });
  });

  it("引用符のエスケープを読む", () => {
    assert.deepEqual(parseYamlSubset(`a: "x\\"y\\\\z"\nb: 'it''s'\n`), {
      a: 'x"y\\z',
      b: "it's",
    });
  });

  const errors = [
    ["タブの字下げ", "a:\n\t- b\n"],
    ["別名に読める *", "a:\n  - **/x\n"],
    ["{} の対応", "a: {b: c}\n"],
    ["複数行の文字列", "a: |\n  b\n"],
    ["名前の重複", "a: x\na: y\n"],
    ["閉じていない引用符", 'a: "x\n'],
    ["閉じていない [", "a: [x, y\n"],
    ["null の語", "a: null\n"],
    ["字下げの深すぎる行", "a: x\n  b: y\n"],
    ["最初の行の字下げ", "  a: x\n"],
    ["対応の中の並び", "a: x\n- y\n"],
    ["文書の区切り", "---\na: x\n"],
    ["使えないエスケープ", 'a: "x\\n"\n'],
    ["引用符の後ろの文字", 'a: "x" y\n'],
    ["名前の形でない行", "a b\n"],
    ["引用符のない数", "a: 2024\n"],
    ["引用符のない 16 進の数", "a: [0x1F]\n"],
    ["引用符のない小数", "a: [x, 1.5]\n"],
    ["引用符のない .inf", "a: [x, .inf]\n"],
    ["引用符のない 60 進の数", "a: 1:20\n"],
    ["引用符のない日付", "a: 2001-12-14\n"],
    ["YAML 1.1 の真偽値の語", "a: [x, yes]\n"],
    ["大文字の混じった YAML 1.1 の真偽値の語", "a: [x, Off]\n"],
    ["大文字と小文字の混じった真偽値の語", "a: tRUE\n"],
    ["大文字の真偽値の語", "a: [x, TRUE, False]\n"],
    ["__proto__ の名前", "a:\n  __proto__:\n    paths: [x/]\n"],
    ["[ ] の中の閉じ括弧", "a: [x]]\n"],
    ["[ ] の中の { }", "a: [b{c}]\n"],
  ];
  it("入れ子が深すぎる文はエラーにする（スタックをあふれさせない）", () => {
    const deep = Array.from(
      { length: 300 },
      (_, i) => `${" ".repeat(i)}a:`,
    ).join("\n");
    assert.throws(() => parseYamlSubset(deep), /16 段より深い/);
    const seq = Array.from(
      { length: 20 },
      (_, i) => `${" ".repeat(i * 2)}-`,
    ).join("\n");
    assert.throws(() => parseYamlSubset(seq), /16 段より深い/);
    const ok = Array.from({ length: 16 }, (_, i) => `${" ".repeat(i)}a:`).join(
      "\n",
    );
    assert.doesNotThrow(() => parseYamlSubset(ok));
  });
  it("大きすぎる文はエラーにする", () => {
    assert.throws(
      () => parseYamlSubset(`a: ${"x".repeat(70 * 1024)}\n`),
      /バイトより大きい/,
    );
    // 日本語は 1 文字 3 バイトなので、文字の数でなくバイトで数える
    assert.throws(
      () => parseYamlSubset(`a: ${"あ".repeat(25 * 1024)}\n`),
      /バイトより大きい/,
    );
  });
  it("タブのあとの # もコメントにする（YAML と同じ）", () => {
    assert.deepEqual(parseYamlSubset("a:\n  - b/\t# c\nd: e\t# f\n"), {
      a: ["b/"],
      d: "e",
    });
  });
  it("数で始まっても、数にならない文字列は読む", () => {
    assert.deepEqual(parseYamlSubset("a: 2. データベースの形\nb: [12abc]\n"), {
      a: "2. データベースの形",
      b: ["12abc"],
    });
  });
  it("引用符で囲めば、数や括弧も文字列で読む", () => {
    assert.deepEqual(parseYamlSubset(`a: ["2024", "x]", 'yes']\n`), {
      a: ["2024", "x]", "yes"],
    });
  });
  for (const [name, text] of errors) {
    it(`${name}はエラーにする`, () => {
      assert.throws(() => parseYamlSubset(text), YamlSubsetError);
    });
  }
});
