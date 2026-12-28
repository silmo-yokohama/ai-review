// 仕様: README.md#動き方
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildPromptPart,
  GuidelineError,
  main,
  MAX_GUIDELINE_BYTES,
  splitGuideline,
} from "./guideline.mjs";

// review-input と同じ形で全文を作る
const make = (docs) =>
  Object.entries(docs)
    .map(([name, body]) => `\n---\n\n以下は dev-guideline の ${name} の全文\n\n${body}\n`)
    .join("");
const full = {
  "README.md": "# dev-guideline\n強さの意味",
  "INDEX.md":
    "# ルールの一覧\n\n## [APV OK が要る範囲](rules/approval.md)\n\n| APV-01 | 必須 |\n\n## [ROLE 役割](rules/roles.md)\n\n| ROLE-01 | 必須 |",
  "rules/approval.md": "# APV\n### APV-01 仕様と画面",
  "rules/roles.md": "# ROLE",
};

describe("splitGuideline", () => {
  it("見出しごとに分け、区切りの --- と前後の空行を落とす", () => {
    const docs = splitGuideline(make(full));
    assert.equal(docs.get("INDEX.md"), full["INDEX.md"]);
    assert.equal(docs.get("rules/approval.md"), "# APV\n### APV-01 仕様と画面");
    assert.equal(docs.size, 4);
  });
  it("文書の中の --- は残す", () => {
    const docs = splitGuideline(make({ "README.md": "a\n\n---\n\nb" }));
    assert.equal(docs.get("README.md"), "a\n\n---\n\nb");
  });
  it("同じ見出しが 2 回あればエラー", () => {
    assert.throws(() => splitGuideline(make(full) + make({ "INDEX.md": "x" })), GuidelineError);
  });
  it("本文の途中にある見出しの形の行は、区切りの直後でなければ本文として残す", () => {
    const body = "# APV\n### APV-01 仕様と画面\n以下は dev-guideline の 例.md の全文\n### APV-02 データ";
    const docs = splitGuideline(make({ ...full, "rules/approval.md": body }));
    assert.equal(docs.get("rules/approval.md"), body);
    assert.equal(docs.has("例.md"), false);
  });
  it("コードブロックの中の見出しの形の行も、区切りの直後でなければ残る", () => {
    const body = "# APV\n```\n以下は dev-guideline の rules/x.md の全文\n```\n### APV-02 データ";
    const docs = splitGuideline(make({ ...full, "rules/approval.md": body }));
    assert.equal(docs.get("rules/approval.md"), body);
  });
  it("区切りの直後の見出しの名前が決まった形でなければエラー", () => {
    assert.throws(() => splitGuideline(make({ ...full, "例.md": "x" })), /の形でない/);
  });
  it("区切りの直後に既にある名前の見出しが来れば、2 回あるとしてエラー（黙って切れない）", () => {
    const body = "# APV\n\n---\n\n以下は dev-guideline の INDEX.md の全文\n\n### APV-02 データ";
    assert.throws(() => splitGuideline(make({ ...full, "rules/approval.md": body })), /2 回ある/);
  });
});

describe("buildPromptPart", () => {
  it("INDEX と approval だけを順に入れる", () => {
    const part = buildPromptPart(make(full));
    assert.match(part, /以下は dev-guideline の INDEX\.md の全文[\s\S]*以下は dev-guideline の rules\/approval\.md の全文/);
    assert.doesNotMatch(part, /以下は dev-guideline の rules\/roles\.md|# dev-guideline/);
  });
  for (const name of ["README.md", "INDEX.md", "rules/approval.md"]) {
    it(`${name} がなければエラー`, () => {
      const docs = { ...full };
      delete docs[name];
      assert.throws(() => buildPromptPart(make(docs)), /がない/);
    });
    it(`${name} の中身が空ならエラー`, () => {
      assert.throws(() => buildPromptPart(make({ ...full, [name]: "  " })), /中身が空/);
    });
  }
  it("見出しのすぐあとに次の見出しが来ても、空としてエラー", () => {
    const text = make(full).replace("# APV\n### APV-01 仕様と画面", "");
    assert.throws(() => buildPromptPart(text), /rules\/approval\.md の中身が空/);
  });
  it("区切りと見出しの形の行で approval が切れ、INDEX にない名前の文書ができればエラー", () => {
    const body = "# APV\n### APV-01 仕様と画面\n\n---\n\n以下は dev-guideline の rules/new-rule.md の全文\n### APV-02 データ";
    assert.throws(() => buildPromptPart(make({ ...full, "rules/approval.md": body })), /rules\/new-rule\.md が INDEX\.md の文書の一覧に載っていない/);
  });
  it("区切りと見出しの形の行で approval が切れ、あとに出る本物の名前になれば 2 回あるとしてエラー", () => {
    const body = "# APV\n### APV-01 仕様と画面\n\n---\n\n以下は dev-guideline の rules/roles.md の全文\n### APV-02 データ";
    assert.throws(() => buildPromptPart(make({ ...full, "rules/approval.md": body })), /rules\/roles\.md の見出しが 2 回ある/);
  });
  it("INDEX に載っている文書がなければエラー", () => {
    const docs = { ...full };
    delete docs["rules/roles.md"];
    assert.throws(() => buildPromptPart(make(docs)), /INDEX\.md に載っている rules\/roles\.md がない/);
  });
  it("INDEX の文書の一覧に approval がなければエラー", () => {
    assert.throws(() => buildPromptPart(make({ ...full, "INDEX.md": "# ルールの一覧\n| APV-01 | 必須 |" })), /rules\/approval\.md が INDEX\.md の文書の一覧に載っていない/);
  });
  it("上限を超えたらエラー（日本語はバイトで数える）", () => {
    const big = "あ".repeat(Math.ceil(MAX_GUIDELINE_BYTES / 3) + 1);
    assert.throws(() => buildPromptPart(make({ ...full, "rules/roles.md": big })), /上限/);
  });
});

describe("main", () => {
  it("全文を渡されたファイルに置き、手順の部分を出して 0 で終わる", () => {
    const file = join(mkdtempSync(join(tmpdir(), "guideline-")), "dev-guideline", "all.md");
    let out = "";
    const code = main([file], { input: make(full), write: (t) => { out += t; }, error: () => {} });
    assert.equal(code, 0);
    assert.equal(readFileSync(file, "utf8"), make(full));
    assert.match(out, /rules\/approval\.md の全文/);
  });
  it("読めないときは理由を出して 1 で終わり、何も出さない", () => {
    let out = "";
    let err = "";
    const code = main(["/tmp/x/all.md"], { input: "", write: (t) => { out += t; }, error: (t) => { err += t; } });
    assert.equal(code, 1);
    assert.equal(out, "");
    assert.match(err, /dev-guideline）を読めなかった: README\.md がない/);
  });
});

describe("dev-guideline の版", () => {
  it("ワークフローで固定した SHA と版の注記は、どこも同じ", () => {
    const dir = new URL("../.github/workflows/", import.meta.url);
    const pins = readdirSync(dir).flatMap((name) =>
      [
        ...readFileSync(new URL(name, dir), "utf8").matchAll(
          /uses: silmo-yokohama\/dev-guideline\/[^@\s]+@(.*)$/gm,
        ),
      ].map((match) => match[1]),
    );
    assert.ok(pins.length >= 2);
    assert.deepEqual([...new Set(pins)], [pins[0]]);
    assert.match(pins[0], /^[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  });
});
