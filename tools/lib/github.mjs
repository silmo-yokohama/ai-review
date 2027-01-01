// 仕様: README.md#作業する-ai-の道具
// 道具が GitHub と話すための部品。gh api だけを使い、外の部品は使わない。
// テストでは api を偽物に差し替える。どの道具も、api を引数で受け取れるようにしておく。

import { execFileSync } from "node:child_process";

export class ToolError extends Error {
  /**
   * @param {string} message
   * @param {{status?: number}} [options] GitHub が返した HTTP の状態の番号
   */
  constructor(message, { status } = {}) {
    super(message);
    this.status = status;
  }
}

/**
 * gh api を呼び、返った JSON を読んで返す。本文がない応答は null を返す。
 * @param {string} method
 * @param {string} path
 * @param {unknown} [body] 送る本文。JSON にして標準入力から渡す（値の中の文字で引数がずれないようにするため）
 */
export function ghApi(method, path, body) {
  const args = ["api", "-X", method, path];
  if (body !== undefined) {
    args.push("--input", "-");
  }
  let out;
  try {
    out = execFileSync("gh", args, {
      encoding: "utf8",
      input: body === undefined ? undefined : JSON.stringify(body),
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = String(error.stderr ?? "");
    const status = Number(/HTTP (\d{3})/.exec(stderr)?.[1]) || undefined;
    throw new ToolError(
      `gh api ${method} ${path} が失敗した: ${stderr.trim().split("\n")[0] || error.message}`,
      { status },
    );
  }
  return out.trim() === "" ? null : JSON.parse(out);
}

// 1 ページに頼む件数（GitHub の上限）
export const PER_PAGE = 100;

/**
 * 何ページかに分かれた一覧を、上限のページまで読んでつなぐ。
 * @param {Function} api
 * @param {string} path
 * @param {{maxPages?: number, pick?: (result: any) => any[]}} [options] pick は、返った値から並びを取り出す（並びでなく包んで返る道のため）
 */
export function fetchAll(
  api,
  path,
  { maxPages = 10, pick = (result) => result } = {},
) {
  const items = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const separator = path.includes("?") ? "&" : "?";
    const batch =
      pick(
        api("GET", `${path}${separator}per_page=${PER_PAGE}&page=${page}`),
      ) ?? [];
    items.push(...batch);
    if (batch.length < PER_PAGE) {
      return items;
    }
  }
  throw new ToolError(
    `${path} を ${maxPages} ページ（${maxPages * PER_PAGE} 件）までで読みきれなかった`,
  );
}

/** リポジトリの名前（owner/name）の形。API のパスにそのまま入れるので、受け取った入口（scripts/ と resolveRepo）でこれで確かめる */
export const REPO_NAME = /^[\w.-]+\/[\w.-]+$/;

/**
 * 対象のリポジトリを決める。--repo がなければ、今いるフォルダの git の origin から読む。
 * @param {string | undefined} repo
 * @param {() => string} [readOrigin] テストで差し替える口
 */
export function resolveRepo(repo, readOrigin = defaultReadOrigin) {
  const value = repo ?? parseOrigin(readOrigin());
  if (!REPO_NAME.test(value ?? "")) {
    throw new ToolError(
      "リポジトリが決まらない。--repo owner/name を付けるか、対象のリポジトリのフォルダで動かす",
    );
  }
  return value;
}

/** git の origin の URL から owner/name を取り出す。GitHub でなければ null */
export function parseOrigin(url) {
  const match = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(
    url.trim(),
  );
  return match ? `${match[1]}/${match[2]}` : null;
}

function defaultReadOrigin() {
  try {
    return execFileSync("git", ["remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

/** PR の番号を数として確かめる */
export function prNumber(value) {
  if (!/^\d+$/.test(value ?? "")) {
    throw new ToolError("--pr に PR の番号を付ける");
  }
  return Number(value);
}

/** コメントの番号を確かめる */
export function commentId(value, where = "コメントの番号") {
  if (!/^\d+$/.test(String(value ?? ""))) {
    throw new ToolError(`${where}が数になっていない: ${value}`);
  }
  return Number(value);
}

/**
 * クラウドの Claude Code の環境が用意する pulls/{番号}/ccr/ の道を試す（GraphQL のかわり。lib/threads.mjs の頭を参照）。
 * GitHub に道がない（404）ときは undefined を返す。呼ぶ側は GraphQL に回す
 */
export function tryCcr(call) {
  try {
    return call();
  } catch (error) {
    if (error instanceof ToolError && error.status === 404) {
      return undefined;
    }
    throw error;
  }
}

/** 書く文の後ろに、--footer の文を空行をはさんで足す */
export function withFooter(text, footer) {
  return footer ? `${text.trimEnd()}\n\n${footer.trim()}\n` : text;
}
