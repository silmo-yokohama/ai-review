// 仕様: README.md#担当と-ok-の一覧
// PR に SilMo さんの OK が要るかと、どの担当を回すかを、対象のリポジトリの一覧（.github/ai-review-rules.yml）から決める。
// 一覧は PR の base のコミットから読む。PR が自分の一覧をゆるめても、その PR の判定には効かない。
// 結果は、まとめ役に渡す手順の頭に足す文章として標準出力に出す。まとめ役は、ここで要るとしたものを外さず、足すことだけができる。
// 判定できなかったときも、その旨を出して終わり方は成功にする。レビューは、今までどおり AI の判断で続ける。
// 外の部品は使わない（Node の標準と gh だけ）。ワークフローの実行環境にあるもので動かすため。

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseYamlSubset, YamlSubsetError } from "./lib/yaml-subset.mjs";

export const RULES_PATH = ".github/ai-review-rules.yml";

// 一覧で回すかを決める担当。汎用はいつも回すので、一覧には書かない
export const ROLES = {
  security: "セキュリティ",
  performance: "パフォーマンス",
  test: "テスト",
  refactoring: "リファクタリング",
};
const GENERAL_ROLE = "汎用";

// 一覧そのものを変える PR は、一覧に書かなくても OK が要る（rules/approval.md の 6）。
// リポジトリが一覧から消して、自分で外せないようにするため
export const RULES_CHANGE_ITEM =
  "6. AI の裁量を広げる変更（担当と OK の一覧を変える）";

// 理由に並べるファイルの数。多いとまとめ役への手順が長くなるため
const MAX_LISTED = 5;
// 変わったファイルの一覧を読む上限。GitHub の API が返すのは 3,000 件まで
const MAX_FILE_PAGES = 30;
// コミットの一覧を読む上限。GitHub の API が返すのは 250 件まで
const MAX_COMMIT_PAGES = 3;

export class JudgeError extends Error {}

/**
 * 一覧の中身を確かめ、決まった形にそろえる。知らない名前はエラーにする（書き間違いで項目が効かなくなるのを防ぐ）。
 * @param {unknown} raw parseYamlSubset の結果
 */
export function validateRules(raw) {
  if (!isPlainObject(raw)) {
    throw new JudgeError("一覧の一番上が「名前: 値」の対応になっていない");
  }
  checkKeys(raw, ["approval", "reviewers"], "一覧の一番上");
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
    rule.paths.forEach((pattern) => globToRegExp(pattern));
    rule.majorBump.forEach((pattern) => globToRegExp(pattern));
  }
  Object.values(reviewers).forEach((patterns) =>
    patterns.forEach((pattern) => globToRegExp(pattern)),
  );

  return { approval, reviewers };
}

/**
 * パスのパターンを正規表現にする。パスはリポジトリの一番上から書く。
 * `*` は / をまたがない文字の並び、`**` は / をまたぐ文字の並び、`?` は / でない 1 文字。
 * `**\/` はフォルダいくつ分でもよい（0 個も含む）。/ で終わるパターンは、そのフォルダの下のすべて。
 * @param {string} pattern
 */
export function globToRegExp(pattern) {
  if (
    pattern.startsWith("/") ||
    pattern.startsWith("./") ||
    pattern.includes("\\")
  ) {
    throw new JudgeError(
      `パターン ${pattern} は、リポジトリの一番上からの / 区切りで、/ や ./ を頭に付けずに書く`,
    );
  }
  const source = pattern.endsWith("/") ? `${pattern}**` : pattern;
  let regex = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "*" && source[i + 1] === "*") {
      if (source[i + 2] === "/") {
        regex += "(?:.*/)?";
        i += 2;
      } else {
        regex += ".*";
        i += 1;
      }
    } else if (ch === "*") {
      regex += "[^/]*";
    } else if (ch === "?") {
      regex += "[^/]";
    } else {
      regex += ch.replace(/[.+^${}()|[\]]/g, "\\$&");
    }
  }
  return new RegExp(`^${regex}$`);
}

/** パスの並びのうち、パターンのどれかに当たるものを、当たったパターンと一緒に返す */
export function matchPaths(paths, patterns) {
  const compiled = patterns.map((pattern) => [pattern, globToRegExp(pattern)]);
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
 * 差分が大きく GitHub が中身を返さないときは、確かめられないので当たったものとする。
 * @param {Array<{filename: string, patch?: string, status?: string}>} files
 * @param {string[]} patterns 部品の名前のパターン（`@tailwindcss/*` など）
 */
export function findMajorBumps(files, patterns) {
  if (patterns.length === 0) {
    return [];
  }
  const compiled = patterns.map((pattern) => globToRegExp(pattern));
  const matchesName = (name) => compiled.some((regex) => regex.test(name));
  const hits = [];
  for (const file of files) {
    if (
      file.filename !== "package.json" &&
      !file.filename.endsWith("/package.json")
    ) {
      continue;
    }
    if (typeof file.patch !== "string") {
      hits.push(`${file.filename}（差分を読めなかったので、当たるとした）`);
      continue;
    }
    const removed = new Map();
    const added = new Map();
    for (const line of file.patch.split("\n")) {
      const match = /^([+-])\s*"([^"]+)"\s*:\s*"([^"]*)"/.exec(line);
      if (!match || !matchesName(match[2])) {
        continue;
      }
      const target = match[1] === "-" ? removed : added;
      const set = target.get(match[2]) ?? new Set();
      set.add(majorOf(match[3]));
      target.set(match[2], set);
    }
    for (const name of new Set([...removed.keys(), ...added.keys()])) {
      const before = removed.get(name);
      const after = added.get(name);
      if (!before) {
        hits.push(`${file.filename} で ${name} を足す`);
      } else if (!after) {
        hits.push(`${file.filename} で ${name} を消す`);
      } else if (!sameSet(before, after)) {
        hits.push(
          `${file.filename} で ${name} の大きい版が変わる（${[...before].join("、")} → ${[...after].join("、")}）`,
        );
      }
    }
  }
  return hits;
}

/** 版の指定から、大きい版を表す文字列を出す。数で始まらない指定（タグ、URL など）は、そのまま返す */
export function majorOf(spec) {
  const match = /^[\s^~<>=v]*(\d+)(?:\.(\d+))?/.exec(spec);
  if (!match) {
    return spec;
  }
  return match[1] === "0" ? `0.${match[2] ?? "x"}` : match[1];
}

/**
 * Dependabot の PR かを、rules/approval.md の「PR に書くこと」の見分け方で決める。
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
    approval.push({ item: RULES_CHANGE_ITEM, reasons: [RULES_PATH] });
  }
  for (const rule of rules.approval) {
    const reasons = [];
    if (!(dependabot && rule.exceptDependabot)) {
      reasons.push(
        ...matchPaths(paths, rule.paths).map(
          (hit) => `${hit.path}（${hit.pattern}）`,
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
        reason: `${hits[0].path} が ${hits[0].pattern} に当たる`,
      });
    } else {
      notRun.push(name);
    }
  }

  return { approval, reviewers: { run, notRun, undecided }, dependabot };
}

/** 判定の結果を、まとめ役に渡す文章にする */
export function formatResult(result, baseSha) {
  const lines = [
    "## 機械の判定",
    "",
    `対象のリポジトリの ${RULES_PATH}（base の ${baseSha.slice(0, 7)} のもの）を、呼ばれた版の ai-review のスクリプトで当てた結果。まとめ役は、ここで要るとしたもの、回すとした担当を外さない。足すのはよい（手順の「OK が要るかを確かめる」と「担当と観点」）。`,
    "",
  ];
  if (result.approval.length === 0) {
    lines.push("- SilMo さんの OK: 一覧の項目には当たらない");
  } else {
    lines.push("- SilMo さんの OK: 要る");
    for (const hit of result.approval) {
      lines.push(
        `  - ${safeText(hit.item)}: ${safeText(listReasons(hit.reasons))}`,
      );
    }
  }
  lines.push(
    `- 回す担当: ${safeText(result.reviewers.run.map(({ role, reason }) => `${role}（${reason}）`).join("、"))}`,
  );
  if (result.reviewers.notRun.length > 0) {
    lines.push(
      `- 一覧の条件に当たらない担当: ${result.reviewers.notRun.join("、")}`,
    );
  }
  if (result.reviewers.undecided.length > 0) {
    lines.push(
      `- 一覧に書いていない担当（共通の表の「回すとき」で決める）: ${result.reviewers.undecided.join("、")}`,
    );
  }
  lines.push(`- Dependabot の PR: ${result.dependabot ? "はい" : "いいえ"}`);
  return `${lines.join("\n")}\n`;
}

/** 判定できなかったときの、まとめ役に渡す文章。そのときどうするかは共通の手順に書く */
export function formatFailure(reason) {
  return `## 機械の判定\n\n判定できなかった: ${safeText(reason)}\n`;
}

/**
 * PR から来る文字（ファイルの名前、版の指定）を、まとめ役への文章に 1 行のまま入れられる形にする。
 * 改行などで、手順の見出しや行を作れないようにするため
 */
export function safeText(text) {
  return String(text).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, "?");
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

function sameSet(a, b) {
  return a.size === b.size && [...a].every((value) => b.has(value));
}

/** gh api を呼ぶ。見つからない（404）ときは null を返す */
function ghApi(path, { raw = false } = {}) {
  const args = ["api", path];
  if (raw) {
    args.push("-H", "Accept: application/vnd.github.raw");
  }
  try {
    return execFileSync("gh", args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = String(error.stderr ?? "");
    if (stderr.includes("HTTP 404")) {
      return null;
    }
    throw new JudgeError(
      `gh api ${path} が失敗した: ${stderr.trim().split("\n")[0] || error.message}`,
    );
  }
}

function ghJson(path) {
  const text = ghApi(path);
  if (text === null) {
    throw new JudgeError(`gh api ${path} が見つからなかった`);
  }
  return JSON.parse(text);
}

function fetchPages(path, maxPages) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const batch = ghJson(`${path}${separator}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  return items;
}

/** 対象の PR を GitHub から読んで判定し、まとめ役に渡す文章を返す */
export function run(repository, prNumber) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^\d+$/.test(prNumber)) {
    throw new JudgeError("リポジトリか PR の番号の形が正しくない");
  }
  const base = `repos/${repository}`;
  const pr = ghJson(`${base}/pulls/${prNumber}`);
  const baseSha = pr.base.sha;

  const text = ghApi(`${base}/contents/${RULES_PATH}?ref=${baseSha}`, {
    raw: true,
  });
  if (text === null) {
    throw new JudgeError(
      `base（${baseSha.slice(0, 7)}）に ${RULES_PATH} がない`,
    );
  }
  const rules = validateRules(parseYamlSubset(text));

  const files = fetchPages(`${base}/pulls/${prNumber}/files`, MAX_FILE_PAGES);
  if (files.length !== pr.changed_files) {
    throw new JudgeError(
      `変わったファイルを読みきれなかった（${pr.changed_files} 件のうち ${files.length} 件）`,
    );
  }
  const commits =
    pr.user?.login === "dependabot[bot]"
      ? fetchPages(`${base}/pulls/${prNumber}/commits`, MAX_COMMIT_PAGES)
      : [];

  return formatResult(
    judge(rules, files, isDependabotPr(pr, commits)),
    baseSha,
  );
}

function main() {
  const [repository = "", prNumber = ""] = process.argv.slice(2);
  try {
    process.stdout.write(run(repository, prNumber));
  } catch (error) {
    // 判定できなくてもレビューは止めない。理由をまとめ役に渡し、AI の判断で続ける
    const reason =
      error instanceof JudgeError || error instanceof YamlSubsetError
        ? error.message
        : `思わぬエラー: ${error?.message ?? error}`;
    process.stdout.write(formatFailure(reason));
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
