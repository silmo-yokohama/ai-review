// 仕様: README.md#担当と-ok-の一覧
// PR に SilMo さんの OK が要るかと、どの担当を回すかを、対象のリポジトリの一覧（.github/ai-review-rules.yml）から決める。
// 一覧は PR の base のコミットから読む。PR が自分の一覧をゆるめても、その PR の判定には効かない。
// base が既定のブランチでないときは、既定のブランチの一覧でも当て、どちらかで当たれば当たるとする（守られていないブランチを base にして判定をゆるめられないように）。
// 結果は、まとめ役に渡す手順の頭に足す文章として標準出力に出す。まとめ役は、ここで要るとしたものを外さず、足すことだけができる。
// 判定できなかったときも、その旨を出して終わり方は成功にする。レビューは、今までどおり AI の判断で続ける。
// 外の部品は使わない（Node の標準と gh だけ）。ワークフローの実行環境にあるもので動かすため。

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  MAX_TEXT_BYTES,
  parseYamlSubset,
  YamlSubsetError,
} from "./lib/yaml-subset.mjs";
import { REPO_NAME } from "../tools/lib/github.mjs";

export const RULES_PATH = ".github/ai-review-rules.yml";

// 一覧で回すかを決める担当。汎用はいつも回すので、一覧には書かない
export const ROLES = {
  security: "セキュリティ",
  performance: "パフォーマンス",
  test: "テスト",
  refactoring: "リファクタリング",
};
const GENERAL_ROLE = "汎用";

// 一覧そのものを変える PR は、一覧に書かなくても OK が要る（dev-guideline の APV-06）。
// リポジトリが一覧から消して、自分で外せないようにするため
export const RULES_CHANGE_ITEM =
  "APV-06 AI の裁量を広げる変更（担当と OK の一覧を変える）";

// 標準のルールの上書きに書く ID の形（dev-guideline の docs/maintaining.md の ID の決まり）
const RULE_ID = /^[A-Z]+-\d{2}$/;

// 変わったファイルを読みきれなかったときに足す項目
export const INCOMPLETE_ITEM = "変わったファイルを読みきれなかった";

// まとめ役との約束の文言。共通の手順（prompt/review-prompt.md）と予備の文（prompt/action.yml）も同じ文言で読み書きする。
// どこか 1 か所だけを変えると、まとめ役が判定の節を見分けられなくなるので、そろっているかをテストで確かめる
export const WORDS = {
  heading: "## 機械の判定",
  failed: "判定できなかった",
  approval: "SilMo さんの OK",
  run: "回す担当",
  notRun: "一覧の条件に当たらない担当",
  undecided: "一覧に書いていない担当",
  overrides: "標準の上書き",
};

// 理由に並べるファイルの数。多いとまとめ役への手順が長くなるため
const MAX_LISTED = 5;
// PR から来る文字（ファイルの名前、版の指定）を理由に入れるときの長さの上限。長い文を手順に入れられないようにするため
const MAX_DATA_LENGTH = 100;
// 変わったファイルの一覧を読む上限。GitHub の API が返すのは 3,000 件まで
const MAX_FILE_PAGES = 30;
// コミットの一覧を読む上限。GitHub の API が返すのは 250 件まで
const MAX_COMMIT_PAGES = 3;

export class JudgeError extends Error {}
// 一覧がない、または読めない形だったことを表すエラー。base が既定のブランチでないときの base の一覧だけは、これなら飛ばして続ける。
// GitHub から読めなかった（404 でない失敗）ときは JudgeError のままにし、判定できなかったにする
export class RulesUnusableError extends JudgeError {}
// gh api の答えが、呼んだ側の決めた大きさを超えたことを表すエラー
export class TooLargeError extends JudgeError {}

/**
 * 一覧の中身を確かめ、決まった形にそろえる。知らない名前はエラーにする（書き間違いで項目が効かなくなるのを防ぐ）。
 * @param {unknown} raw parseYamlSubset の結果
 */
export function validateRules(raw) {
  if (!isPlainObject(raw)) {
    throw new JudgeError("一覧の一番上が「名前: 値」の対応になっていない");
  }
  checkKeys(raw, ["approval", "reviewers", "overrides"], "一覧の一番上");
  for (const key of ["approval", "reviewers"]) {
    if (!Object.hasOwn(raw, key)) {
      throw new JudgeError(`一覧に ${key} がない（空なら ${key}: と書く）`);
    }
  }

  const approvalRaw = raw.approval ?? [];
  if (!Array.isArray(approvalRaw)) {
    throw new JudgeError("approval が並びになっていない");
  }
  const approval = approvalRaw.map((entry, index) => {
    const where = `approval の ${index + 1} 番目`;
    if (!isPlainObject(entry)) {
      throw new JudgeError(`${where}が「名前: 値」の対応になっていない`);
    }
    checkKeys(
      entry,
      ["item", "paths", "major-bump", "except-dependabot"],
      where,
    );
    if (typeof entry.item !== "string" || entry.item.trim() === "") {
      throw new JudgeError(`${where}に item（当たる OK の項目）がない`);
    }
    const paths = stringList(entry.paths, `${where}の paths`);
    const majorBump = stringList(entry["major-bump"], `${where}の major-bump`);
    if (paths.length === 0 && majorBump.length === 0) {
      throw new JudgeError(`${where}に paths も major-bump もない`);
    }
    const exceptDependabot = entry["except-dependabot"] ?? false;
    if (typeof exceptDependabot !== "boolean") {
      throw new JudgeError(
        `${where}の except-dependabot は true か false にする`,
      );
    }
    if (exceptDependabot && paths.length === 0) {
      throw new JudgeError(
        `${where}の except-dependabot は paths と一緒に使う`,
      );
    }
    return { item: entry.item.trim(), paths, majorBump, exceptDependabot };
  });

  const reviewersRaw = raw.reviewers ?? {};
  if (!isPlainObject(reviewersRaw)) {
    throw new JudgeError(
      "reviewers が「担当: パスの並び」の対応になっていない",
    );
  }
  checkKeys(reviewersRaw, Object.keys(ROLES), "reviewers");
  const reviewers = {};
  for (const [role, patterns] of Object.entries(reviewersRaw)) {
    reviewers[role] = stringList(patterns, `reviewers の ${role}`);
  }

  // パターンの書き間違いも、ここでまとめて見つける
  for (const rule of approval) {
    rule.paths.forEach((pattern) => compileGlob(pattern));
    rule.majorBump.forEach((pattern) => compileGlob(pattern, { path: false }));
  }
  Object.values(reviewers).forEach((patterns) =>
    patterns.forEach((pattern) => compileGlob(pattern)),
  );

  // 標準のルールの上書き（dev-guideline の README の上書きの書き方）。書かなくてよい
  const overridesRaw = raw.overrides ?? [];
  if (!Array.isArray(overridesRaw)) {
    throw new JudgeError("overrides が並びになっていない");
  }
  const seen = new Set();
  const overrides = overridesRaw.map((entry, index) => {
    const where = `overrides の ${index + 1} 番目`;
    if (!isPlainObject(entry)) {
      throw new JudgeError(`${where}が「名前: 値」の対応になっていない`);
    }
    checkKeys(entry, ["rule", "reason"], where);
    if (typeof entry.rule !== "string" || !RULE_ID.test(entry.rule)) {
      throw new JudgeError(`${where}の rule がルールの ID（例: DEP-03）になっていない`);
    }
    if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
      throw new JudgeError(`${where}に reason（上書きの理由）がない`);
    }
    if (seen.has(entry.rule)) {
      throw new JudgeError(`${where}の ${entry.rule} が 2 回書かれている`);
    }
    seen.add(entry.rule);
    return { rule: entry.rule, reason: entry.reason.trim() };
  });

  return { approval, reviewers, overrides };
}

/**
 * パスのパターンを、パスに当てられる形（test を持つもの）にする。パスはリポジトリの一番上から書く。
 * `*` は / をまたがない文字の並び、`**` は / をまたぐ文字の並び、`?` は / でない 1 文字。
 * `**\/` はフォルダいくつ分でもよい（0 個も含む）。/ で終わるパターンは、そのフォルダの下のすべて。
 * ワイルドカードも終わりの / もないパスのパターンは、そのパスそのものと、同じ名前のフォルダの下のすべてに当てる
 * （`supabase/migrations` のように / を書き忘れても、当たらない側にずれないようにするため）。
 * ほかの道具で意味を持つ `{`、`}`、`[`、`]`、`!` はエラーにする。ここでは文字そのものになり、黙って何にも当たらなくなるため。
 * @param {string} pattern
 * @param {{path?: boolean}} [options] path が false なら部品の名前のパターン（フォルダの下には広げない）
 */
export function compileGlob(pattern, { path = true } = {}) {
  if (
    pattern.startsWith("/") ||
    pattern.startsWith("./") ||
    pattern.includes("\\")
  ) {
    throw new JudgeError(
      `パターン ${pattern} は、リポジトリの一番上からの / 区切りで、/ や ./ を頭に付けずに書く`,
    );
  }
  if (/[{}[\]!]/.test(pattern)) {
    throw new JudgeError(
      `パターン ${pattern} に {、}、[、]、! は使えない（使えるのは *、**、? と、終わりの / だけ）`,
    );
  }
  const plainPath = path && !pattern.endsWith("/") && !/[*?]/.test(pattern);
  const source = pattern.endsWith("/") ? `${pattern}**` : pattern;
  const tokens = [];
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "*" && source[i + 1] === "*") {
      if (source[i + 2] === "/") {
        tokens.push({ type: "dirs" });
        i += 2;
      } else {
        tokens.push({ type: "any" });
        i += 1;
      }
    } else if (ch === "*") {
      tokens.push({ type: "star" });
    } else if (ch === "?") {
      tokens.push({ type: "one" });
    } else {
      tokens.push({ type: "char", ch });
    }
  }
  return { test: (text) => matchTokens(tokens, String(text), plainPath) };
}

/**
 * パターンの部品を、文字の位置の集まりを前に送る形で当てる。正規表現と違って後戻りしないので、
 * 守られていないブランチの一覧に * の多いパターンがあっても、パターンの長さとパスの長さの積の手間で終わる
 */
function matchTokens(tokens, text, plainPath) {
  const n = text.length;
  let reach = new Uint8Array(n + 1);
  reach[0] = 1;
  for (const token of tokens) {
    const next = new Uint8Array(n + 1);
    let open = false;
    for (let i = 0; i <= n; i += 1) {
      switch (token.type) {
        case "char":
          if (reach[i] && i < n && text[i] === token.ch) next[i + 1] = 1;
          break;
        case "one":
          if (reach[i] && i < n && text[i] !== "/") next[i + 1] = 1;
          break;
        case "star":
          // / をまたがない文字の並び
          if (reach[i]) open = true;
          if (open) next[i] = 1;
          if (i < n && text[i] === "/") open = false;
          break;
        case "any":
          // / をまたぐ文字の並び
          if (reach[i]) open = true;
          if (open) next[i] = 1;
          break;
        default:
          // dirs（**/）: 空か、/ で終わる文字の並び
          if (open && i > 0 && text[i - 1] === "/") next[i] = 1;
          if (reach[i]) {
            next[i] = 1;
            open = true;
          }
      }
    }
    reach = next;
  }
  if (reach[n]) {
    return true;
  }
  // ワイルドカードも終わりの / もないパスのパターンは、同じ名前のフォルダの下にも当てる
  return plainPath && reach.some((hit, i) => hit === 1 && text[i] === "/");
}

/** パスの並びのうち、パターンのどれかに当たるものを、当たったパターンと一緒に返す */
export function matchPaths(paths, patterns) {
  const compiled = patterns.map((pattern) => [pattern, compileGlob(pattern)]);
  const hits = [];
  for (const path of paths) {
    const found = compiled.find(([, regex]) => regex.test(path));
    if (found) {
      hits.push({ path, pattern: found[0] });
    }
  }
  return hits;
}

/**
 * package.json の差分から、名前がパターンに当たる部品の大きい版上げ（足す、消すを含む）を探す。
 * 0.x の部品は、2 つ目の数が変わるのも大きい版上げとして扱う（0.x では互換が保たれないことが多いため）。
 * 差分が大きく GitHub が中身を返さないとき、版の指定が範囲（`||`、`<`、ハイフンなど）やタグで大きい版を読みきれないときは、
 * 指定が変わっていれば、確かめられないので当たったものとする。
 * @param {Array<{filename: string, patch?: string, status?: string}>} files
 * @param {string[]} patterns 部品の名前のパターン（`@tailwindcss/*` など）
 */
export function findMajorBumps(files, patterns) {
  if (patterns.length === 0) {
    return [];
  }
  const compiled = patterns.map((pattern) =>
    compileGlob(pattern, { path: false }),
  );
  const matchesName = (name) => compiled.some((regex) => regex.test(name));
  const hits = [];
  for (const file of files) {
    if (
      file.filename !== "package.json" &&
      !file.filename.endsWith("/package.json")
    ) {
      continue;
    }
    const where = quoteData(file.filename);
    if (typeof file.patch !== "string") {
      hits.push(`${where}（差分を読めなかったので、当たるとした）`);
      continue;
    }
    // 名前ごとに、大きい版（読めないときは指定そのもの）を鍵にして、表に出す文字と一緒に持つ
    const removed = new Map();
    const added = new Map();
    for (const line of file.patch.split("\n")) {
      const match = /^([+-])\s*"([^"]+)"\s*:\s*"([^"]*)"/.exec(line);
      if (!match || !matchesName(match[2])) {
        continue;
      }
      const target = match[1] === "-" ? removed : added;
      const versions = target.get(match[2]) ?? new Map();
      const major = majorOf(match[3]);
      versions.set(major ?? `?${match[3]}`, major ?? quoteData(match[3]));
      target.set(match[2], versions);
    }
    for (const name of new Set([...removed.keys(), ...added.keys()])) {
      const before = removed.get(name);
      const after = added.get(name);
      const what = `${where} で ${quoteData(name)}`;
      if (!before) {
        hits.push(`${what} を足す`);
      } else if (!after) {
        hits.push(`${what} を消す`);
      } else if (!sameKeys(before, after)) {
        const change = `${[...before.values()].join("、")} → ${[...after.values()].join("、")}`;
        const readable = [...before.keys(), ...after.keys()].every(
          (key) => !key.startsWith("?"),
        );
        hits.push(
          readable
            ? `${what} の大きい版が変わる（${change}）`
            : `${what} の版の指定が変わり、大きい版を読みきれないので当たるとした（${change}）`,
        );
      }
    }
  }
  return hits;
}

// 大きい版を読める版の指定。^ か ~ か = を頭に 1 つまで付けた 1 つの版（18、18.2、18.x、18.2.0-rc.1 など）だけ
const SIMPLE_SPEC =
  /^[\^~]?=?v?(\d+)(?:\.(\d+|[xX*]))?(?:\.(?:\d+|[xX*]))?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * 版の指定から、大きい版を表す文字列を出す。範囲（`||`、`<`、`>`、ハイフン）、`*`、タグ、URL などは読みきれないので null を返す。
 * 範囲の上の端や `||` の後ろで新しい大きい版を許す指定を、頭の数だけで見誤らないようにするため
 */
export function majorOf(spec) {
  const match = SIMPLE_SPEC.exec(spec.trim());
  if (!match) {
    return null;
  }
  if (match[1] !== "0") {
    return match[1];
  }
  return /^\d+$/.test(match[2] ?? "") ? `0.${match[2]}` : "0.x";
}

/**
 * Dependabot の PR かを、dev-guideline の APV-11 の見分け方で決める。
 * 作った人が dependabot[bot]、dependencies ラベルが付いていて、コミットがすべて Dependabot のもの
 * （作者が dependabot[bot]、コミットした人が web-flow、署名が Verified）。確かめきれないときは Dependabot の PR としない。
 */
export function isDependabotPr(pr, commits) {
  if (pr?.user?.login !== "dependabot[bot]") {
    return false;
  }
  if (!(pr.labels ?? []).some((label) => label?.name === "dependencies")) {
    return false;
  }
  if (
    !Array.isArray(commits) ||
    commits.length === 0 ||
    commits.length !== pr.commits
  ) {
    return false;
  }
  return commits.every(
    (commit) =>
      commit?.author?.login === "dependabot[bot]" &&
      commit?.committer?.login === "web-flow" &&
      commit?.commit?.verification?.verified === true,
  );
}

/**
 * 一覧と変わったファイルから、OK が要るかと回す担当を決める。
 * @param {{approval: Array<{item: string, paths: string[], majorBump: string[], exceptDependabot: boolean}>, reviewers: Record<string, string[]>}} rules
 * @param {Array<{filename: string, previous_filename?: string, patch?: string}>} files
 * @param {boolean} dependabot
 */
export function judge(rules, files, dependabot) {
  // 名前を変えたファイルは、前の名前でも当てる（守りのファイルを動かして外すのを防ぐ）
  const paths = [
    ...new Set(
      files.flatMap((file) =>
        [file.filename, file.previous_filename].filter(Boolean),
      ),
    ),
  ];

  const approval = [];
  if (paths.includes(RULES_PATH)) {
    approval.push({
      item: RULES_CHANGE_ITEM,
      reasons: [quoteData(RULES_PATH)],
    });
  }
  for (const rule of rules.approval) {
    const reasons = [];
    if (!(dependabot && rule.exceptDependabot)) {
      reasons.push(
        ...matchPaths(paths, rule.paths).map(
          (hit) => `${quoteData(hit.path)}（${quoteData(hit.pattern)}）`,
        ),
      );
    }
    reasons.push(...findMajorBumps(files, rule.majorBump));
    if (reasons.length > 0) {
      approval.push({ item: rule.item, reasons });
    }
  }

  const run = [{ role: GENERAL_ROLE, reason: "いつも" }];
  const notRun = [];
  const undecided = [];
  for (const [key, name] of Object.entries(ROLES)) {
    if (!Object.hasOwn(rules.reviewers, key)) {
      undecided.push(name);
      continue;
    }
    const hits = matchPaths(paths, rules.reviewers[key]);
    if (hits.length > 0) {
      run.push({
        role: name,
        reason: `${quoteData(hits[0].path)} が ${quoteData(hits[0].pattern)} に当たる`,
      });
    } else {
      notRun.push(name);
    }
  }

  return {
    approval,
    reviewers: { run, notRun, undecided },
    dependabot,
    overrides: rules.overrides ?? [],
  };
}

/**
 * 2 つの一覧で当てた結果を合わせる。どちらかで要る、回すとしたものは、要る、回すとする。
 * 回さない担当は、どちらかで「一覧に書いていない」なら、共通の表で決める側に倒す。
 * 標準の上書きは、ゆるめる向きなので、両方の一覧にあるものだけを残す
 */
export function mergeResults(a, b) {
  const approval = new Map();
  for (const hit of [...a.approval, ...b.approval]) {
    const reasons = approval.get(hit.item) ?? [];
    approval.set(hit.item, [...new Set([...reasons, ...hit.reasons])]);
  }
  const run = [];
  const notRun = [];
  const undecided = [];
  for (const role of [GENERAL_ROLE, ...Object.values(ROLES)]) {
    const hit = [...a.reviewers.run, ...b.reviewers.run].find(
      (item) => item.role === role,
    );
    if (hit) {
      run.push(hit);
    } else if (
      a.reviewers.undecided.includes(role) ||
      b.reviewers.undecided.includes(role)
    ) {
      undecided.push(role);
    } else {
      notRun.push(role);
    }
  }
  return {
    approval: [...approval].map(([item, reasons]) => ({ item, reasons })),
    reviewers: { run, notRun, undecided },
    dependabot: a.dependabot || b.dependabot,
    overrides: (a.overrides ?? []).filter(({ rule }) =>
      (b.overrides ?? []).some((other) => other.rule === rule),
    ),
  };
}

/**
 * 変わったファイルを読みきれなかったときの結果にする。OK は要るとし、担当はすべて回す
 * （読めなかった分に何があるか確かめられないため。版の指定を読みきれないときと同じ倒し方）
 * @param {object} result 読めた分で当てた結果
 * @param {number} total PR が言う変わったファイルの数
 * @param {number} read 読めた数
 * @param {string} [cause] 途中で読めなくなった理由（件数の上限で止まったときはなし）
 */
export function markIncomplete(result, total, read, cause) {
  const reason = cause
    ? `一覧を読む途中で失敗した（${quoteData(cause)}）。${total} 件のうち ${read} 件で当て、残りは当たるとした`
    : `${total} 件のうち ${read} 件しか読めなかったので、当たるとした`;
  const ran = new Map(result.reviewers.run.map((item) => [item.role, item]));
  return {
    ...result,
    approval: [
      { item: INCOMPLETE_ITEM, reasons: [reason] },
      ...result.approval,
    ],
    reviewers: {
      run: [GENERAL_ROLE, ...Object.values(ROLES)].map(
        (role) => ran.get(role) ?? { role, reason: INCOMPLETE_ITEM },
      ),
      notRun: [],
      undecided: [],
    },
  };
}

/**
 * 判定の結果を、まとめ役に渡す文章にする。決まり（外さない、足してよい、引用符の中はデータ）は手順の「機械の判定」にだけ書き、ここでは事実だけを出す
 * @param {object} result
 * @param {string[]} sources 当てた一覧がどこのものか（「base の abcdef0」など）
 * @param {string[]} [skipped] 読めなかった、形が違ったので当てなかった一覧と、その理由
 */
export function formatResult(result, sources, skipped = []) {
  const where =
    sources.length > 1
      ? `${sources.join("と、")}のもの。どちらかで当たれば当たるとした`
      : `${sources[0]}のもの`;
  const lines = [
    WORDS.heading,
    "",
    `対象のリポジトリの ${RULES_PATH}（${where}）を、呼ばれた版の ai-review のスクリプトで当てた結果。読み方は、手順の「機械の判定」と「担当と観点」に書いてある。`,
    "",
  ];
  for (const note of skipped) {
    lines.push(`- 使えなかった一覧: ${safeText(note)}`);
  }
  if (result.approval.length === 0) {
    lines.push(`- ${WORDS.approval}: 一覧の項目には当たらない`);
  } else {
    lines.push(`- ${WORDS.approval}: 要る`);
    for (const hit of result.approval) {
      lines.push(
        `  - ${safeText(hit.item)}: ${safeText(listReasons(hit.reasons))}`,
      );
    }
  }
  lines.push(
    `- ${WORDS.run}: ${safeText(result.reviewers.run.map(({ role, reason }) => `${role}（${reason}）`).join("、"))}`,
  );
  if (result.reviewers.notRun.length > 0) {
    lines.push(`- ${WORDS.notRun}: ${result.reviewers.notRun.join("、")}`);
  }
  if (result.reviewers.undecided.length > 0) {
    lines.push(
      `- ${WORDS.undecided}: ${result.reviewers.undecided.join("、")}`,
    );
  }
  lines.push(`- Dependabot の PR: ${result.dependabot ? "はい" : "いいえ"}`);
  const overrides = result.overrides ?? [];
  if (overrides.length === 0) {
    lines.push(`- ${WORDS.overrides}: なし`);
  } else {
    lines.push(`- ${WORDS.overrides}: あり`);
    for (const { rule, reason } of overrides) {
      lines.push(`  - ${rule}: ${quoteData(reason)}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** 判定できなかったときの、まとめ役に渡す文章。そのときどうするかは共通の手順に書く */
export function formatFailure(reason) {
  return `${WORDS.heading}\n\n${WORDS.failed}: ${safeText(reason)}\n`;
}

/**
 * まとめ役への文章に、1 行のまま入れられる形にする。制御の文字、書式の文字（向きを変える文字など）、行の区切りを ? にする。
 * 改行などで手順の見出しや行を作ったり、見た目と違う並びの文を入れたりできないようにするため
 */
export function safeText(text) {
  return String(text).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "?");
}

/**
 * PR から来る文字（ファイルの名前、版の指定など）を、長さを切って引用符で囲んだデータにする。
 * まとめ役が、名前の中に書かれた文を判定の一部や指示と読まないようにするため
 */
export function quoteData(text) {
  const chars = [...safeText(text)];
  const cut =
    chars.length > MAX_DATA_LENGTH
      ? `${chars.slice(0, MAX_DATA_LENGTH).join("")}…`
      : chars.join("");
  return JSON.stringify(cut);
}

function listReasons(reasons) {
  const shown = reasons.slice(0, MAX_LISTED).join("、");
  return reasons.length > MAX_LISTED
    ? `${shown}、ほか ${reasons.length - MAX_LISTED} 件`
    : shown;
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(object, allowed, where) {
  const unknown = Object.keys(object).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) {
    throw new JudgeError(
      `${where}に知らない名前がある: ${unknown.join(", ")}（使えるのは ${allowed.join(", ")}）`,
    );
  }
}

function stringList(value, where) {
  if (value === undefined || value === null) {
    return [];
  }
  if (
    !Array.isArray(value) ||
    value.some((item) => typeof item !== "string" || item === "")
  ) {
    throw new JudgeError(`${where}が文字列の並びになっていない`);
  }
  return value;
}

function sameKeys(a, b) {
  return a.size === b.size && [...a.keys()].every((key) => b.has(key));
}

/**
 * gh api を呼ぶ。見つからない（404）ときは null を返す
 * @param {string} path
 * @param {{raw?: boolean, maxBytes?: number, exec?: typeof execFileSync}} [options]
 *   答えが maxBytes を超えたら TooLargeError、ほかの失敗は JudgeError を投げる。exec はテストで差し替える口
 */
export function ghApi(
  path,
  { raw = false, maxBytes = 64 * 1024 * 1024, exec = execFileSync } = {},
) {
  const args = ["api", path];
  if (raw) {
    args.push("-H", "Accept: application/vnd.github.raw");
  }
  try {
    return exec("gh", args, {
      encoding: "utf8",
      maxBuffer: maxBytes,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (error.code === "ENOBUFS") {
      throw new TooLargeError(
        `gh api ${path} の答えが ${maxBytes} バイトより大きい`,
      );
    }
    const stderr = String(error.stderr ?? "");
    if (stderr.includes("HTTP 404")) {
      return null;
    }
    throw new JudgeError(
      `gh api ${path} が失敗した: ${stderr.trim().split("\n")[0] || error.message}`,
    );
  }
}

function ghJson(api, path) {
  const text = api(path);
  if (text === null) {
    throw new JudgeError(`gh api ${path} が見つからなかった`);
  }
  return JSON.parse(text);
}

function fetchPages(api, path, maxPages) {
  const { items, error } = fetchPagesUntilFailure(api, path, maxPages);
  if (error) {
    throw error;
  }
  return items;
}

/**
 * ページを順に読み、失敗したらそこで止める。読めた分と、止まった理由を返す
 * （答えが大きすぎる、GitHub の失敗、形が違う答え。どれでも、それまでに読めた分は残す）
 */
function fetchPagesUntilFailure(api, path, maxPages) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    let batch;
    try {
      batch = ghJson(api, `${path}${separator}per_page=100&page=${page}`);
      if (!Array.isArray(batch)) {
        throw new JudgeError(`gh api ${path} の答えが並びになっていない`);
      }
    } catch (error) {
      if (error instanceof JudgeError || error instanceof SyntaxError) {
        return { items, error };
      }
      throw error;
    }
    items.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  return { items, error: null };
}

/** 一覧を 1 つ読んで確かめる。ないときと形が違うときはエラーにする */
function readRules(api, base, ref, label) {
  let text;
  try {
    // 読み手の上限より大きい一覧は、取り込みの段で止め、「読めない形」にする
    text = api(
      `${base}/contents/${RULES_PATH}?ref=${encodeURIComponent(ref)}`,
      {
        raw: true,
        maxBytes: MAX_TEXT_BYTES,
      },
    );
  } catch (error) {
    if (error instanceof TooLargeError) {
      throw new RulesUnusableError(`${label} の ${RULES_PATH} が大きすぎる`);
    }
    throw error;
  }
  if (text === null) {
    throw new RulesUnusableError(`${label} に ${RULES_PATH} がない`);
  }
  try {
    return validateRules(parseYamlSubset(text));
  } catch (error) {
    // 読み取りの段のエラーは、型を問わず（スタックのあふれなども）「読めない形」にする
    throw new RulesUnusableError(
      `${label} の ${RULES_PATH} を読めない: ${error.message}`,
    );
  }
}

/**
 * 対象の PR を GitHub から読んで判定する。
 * @param {string} repository
 * @param {string} prNumber
 * @param {{api?: (path: string, options?: {raw?: boolean, maxBytes?: number}) => string | null}} [deps] テストで gh の呼び出しを差し替える口（maxBytes を超えたら TooLargeError を投げる）
 * @returns {{result: object, sources: string[], skipped: string[]}} 判定の結果、当てた一覧がどこのものか、使えなかった一覧
 */
export function judgePr(repository, prNumber, { api = ghApi } = {}) {
  if (!REPO_NAME.test(repository) || !/^\d+$/.test(prNumber)) {
    throw new JudgeError("リポジトリか PR の番号の形が正しくない");
  }
  const base = `repos/${repository}`;
  const pr = ghJson(api, `${base}/pulls/${prNumber}`);
  const baseSha = pr.base.sha;
  const defaultBranch = pr.base.repo?.default_branch;
  if (!defaultBranch) {
    throw new JudgeError("既定のブランチの名前が分からない");
  }
  // base が既定のブランチなら base の一覧だけを読み、なければ判定しない。
  // 既定のブランチでないときは、守られている既定のブランチの一覧を必ず読み、base の一覧は読めれば足す。
  // base の一覧を消したり壊したりして、機械の判定ごと外せないようにするため
  const onDefault = pr.base.ref === defaultBranch;
  const lists = [
    {
      ref: baseSha,
      label: `base の ${baseSha.slice(0, 7)}`,
      required: onDefault,
    },
    ...(onDefault
      ? []
      : [
          {
            ref: defaultBranch,
            label: `既定のブランチ ${quoteData(defaultBranch)}`,
            required: true,
          },
        ]),
  ];
  const used = [];
  const skipped = [];
  for (const { ref, label, required } of lists) {
    try {
      used.push({ label, rules: readRules(api, base, ref, label) });
    } catch (error) {
      if (required || !(error instanceof RulesUnusableError)) {
        throw error;
      }
      skipped.push(`${label}（${quoteData(error.message)}）`);
    }
  }

  // 変わったファイルの一覧は、途中で読めなくなっても止めない。読めた分で当て、残りは当たる側に倒す。
  // PR の作者が答えを大きくしたり重くしたりして、機械の判定ごと外せないようにするため
  const { items: files, error: filesError } = fetchPagesUntilFailure(
    api,
    `${base}/pulls/${prNumber}/files`,
    MAX_FILE_PAGES,
  );

  const commits =
    pr.user?.login === "dependabot[bot]"
      ? fetchPages(api, `${base}/pulls/${prNumber}/commits`, MAX_COMMIT_PAGES)
      : [];

  const dependabot = isDependabotPr(pr, commits);
  const merged = used
    .map(({ rules }) => judge(rules, files, dependabot))
    .reduce(mergeResults);
  // GitHub が返すのは 3,000 件まで。読みきれないときも止めず、読めた分で当て、残りは確かめられないので当たる側に倒す
  const result =
    !filesError && files.length === pr.changed_files
      ? merged
      : markIncomplete(
          merged,
          pr.changed_files,
          files.length,
          filesError?.message,
        );
  return { result, sources: used.map(({ label }) => label), skipped };
}

/** 判定して、まとめ役に渡す文章を返す。引数は judgePr と同じ */
export function run(repository, prNumber, deps) {
  const { result, sources, skipped } = judgePr(repository, prNumber, deps);
  return formatResult(result, sources, skipped);
}

/**
 * コマンドの入り口。どんなエラーでも、判定の節を書いて終わる。
 * @param {string[]} args リポジトリと PR の番号
 * @param {{write?: (text: string) => void, api?: Function}} [deps] テストで出力先と gh の呼び出しを差し替える口
 */
export function main(
  args,
  { write = (text) => process.stdout.write(text), api } = {},
) {
  const [repository = "", prNumber = ""] = args;
  try {
    write(run(repository, prNumber, api ? { api } : {}));
  } catch (error) {
    // 判定できなくてもレビューは止めない。理由をまとめ役に渡し、AI の判断で続ける
    const reason =
      error instanceof JudgeError || error instanceof YamlSubsetError
        ? error.message
        : `思わぬエラー: ${error?.message ?? error}`;
    write(formatFailure(reason));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2));
}
