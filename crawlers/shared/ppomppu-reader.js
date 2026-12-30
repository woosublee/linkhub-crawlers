const axios = require('axios');

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const DEFAULT_RETRY_DELAYS = [0, 2000, 5000, 10000];

function toReaderUrl(sourceUrl) {
  const url = new URL(sourceUrl);
  url.protocol = 'http:';
  return `https://r.jina.ai/${url.toString()}`;
}

function defaultWait(delay) {
  return new Promise(resolve => setTimeout(resolve, delay));
}

function isNetworkError(error) {
  return !error.response;
}

function normalizePpomppuSource(sourceUrl) {
  let url;
  try {
    url = new URL(sourceUrl);
  } catch {
    return null;
  }

  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  if (hostname !== 'ppomppu.co.kr') {
    return null;
  }

  url.protocol = 'https:';
  url.hostname = 'ppomppu.co.kr';
  url.port = '';
  url.hash = '';
  url.searchParams.sort();
  return url.toString();
}

function validateReaderMarkdown(markdown, sourceUrl) {
  if (typeof markdown !== 'string' || markdown.trim() === '') {
    throw new Error('Reader 문서 형식 오류: 비어 있거나 문자열이 아닌 body');
  }

  const sourceMatch = /^URL Source:[ \t]*(\S+)[ \t]*\r?$/m.exec(markdown);
  const contentMatch = /^Markdown Content:[ \t]*\r?$/m.exec(markdown);
  if (!sourceMatch || !contentMatch || sourceMatch.index > contentMatch.index) {
    throw new Error('Reader 문서 형식 오류: URL Source/Markdown Content 경계 누락');
  }

  const expectedSource = normalizePpomppuSource(sourceUrl);
  const actualSource = normalizePpomppuSource(sourceMatch[1]);
  if (!expectedSource || !actualSource || actualSource !== expectedSource) {
    throw new Error('Reader URL Source 불일치');
  }

  return markdown;
}

async function fetchReaderMarkdown(sourceUrl, options = {}) {
  const {
    cacheToleranceSeconds,
    retryDelays = DEFAULT_RETRY_DELAYS,
    request = axios.get,
    wait = defaultWait,
  } = options;
  const readerUrl = toReaderUrl(sourceUrl);
  const config = {
    headers: cacheToleranceSeconds === undefined
      ? {}
      : { 'X-Cache-Tolerance': String(cacheToleranceSeconds) },
    validateStatus: () => true,
    timeout: 45000,
    transformResponse: value => value,
  };
  let lastError;

  for (let attempt = 0; attempt < retryDelays.length; attempt += 1) {
    const delay = retryDelays[attempt];
    if (delay > 0) {
      await wait(delay);
    }

    let response;
    try {
      response = await request(readerUrl, config);
    } catch (error) {
      if (!isNetworkError(error) || attempt === retryDelays.length - 1) {
        throw error;
      }
      lastError = error;
      continue;
    }

    if (response.status >= 200 && response.status < 300) {
      try {
        return validateReaderMarkdown(response.data, sourceUrl);
      } catch (error) {
        if (attempt === retryDelays.length - 1) {
          throw error;
        }
        lastError = error;
        continue;
      }
    }

    const error = new Error(`Reader 응답 오류: ${response.status}`);
    if (!RETRYABLE_STATUS.has(response.status) || attempt === retryDelays.length - 1) {
      throw error;
    }
    lastError = error;
  }

  throw lastError || new Error('Reader 요청을 시도할 수 없습니다.');
}

// 뽐뿌 방화벽이 Jina와 데이터센터 IP를 막아서, 국내 일반 회선에서 실행할 때는
// HTML을 직접 받아 Jina에는 변환만 맡긴다. PPOMPPU_FETCH_MODE=direct로 켠다.
const DIRECT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9',
  'Accept-Encoding': 'gzip, deflate',
  Referer: 'https://www.ppomppu.co.kr/',
};

function isDirectMode() {
  return process.env.PPOMPPU_FETCH_MODE === 'direct';
}

async function fetchPpomppuHtml(sourceUrl, { request = axios.get } = {}) {
  const response = await request(sourceUrl, {
    headers: DIRECT_HEADERS,
    responseType: 'arraybuffer',
    validateStatus: () => true,
    timeout: 30000,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`뽐뿌 직접 응답 오류: ${response.status}`);
  }
  // Jina가 meta charset을 보고 다시 디코딩하지 않도록 UTF-8로 바꿔 둔다.
  return new TextDecoder('euc-kr')
    .decode(response.data)
    .replace(/charset=["']?euc-kr["']?/gi, 'charset=utf-8');
}

function extractBoardContentsHtml(html) {
  const start = html.search(/<td[^>]*class=['"]board-contents['"][^>]*>/i);
  if (start === -1) {
    return null;
  }
  const tagPattern = /<(\/?)td\b[^>]*>/gi;
  tagPattern.lastIndex = start;
  let depth = 0;
  let contentStart = -1;
  for (const match of html.matchAll(tagPattern)) {
    if (match.index < start) {
      continue;
    }
    if (match[1]) {
      depth -= 1;
      if (depth === 0) {
        return html.slice(contentStart, match.index);
      }
    } else {
      depth += 1;
      if (contentStart === -1) {
        contentStart = match.index + match[0].length;
      }
    }
  }
  return null;
}

async function convertHtmlWithReader(sourceUrl, html, { request = axios.post, raw = false } = {}) {
  const response = await request('https://r.jina.ai/', { url: sourceUrl, html }, {
    // 본문은 이미 잘라 보냈으므로 Readability 요약 없이 변환한다(첫 단락 정답 누락 방지).
    headers: raw ? { 'X-Respond-With': 'markdown' } : {},
    validateStatus: () => true,
    timeout: 45000,
    transformResponse: value => value,
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`Reader 변환 오류: ${response.status}`);
  }
  return validateReaderMarkdown(response.data, sourceUrl);
}

async function fetchDirectMarkdown(sourceUrl, { retryDelays = DEFAULT_RETRY_DELAYS, wait = defaultWait } = {}) {
  let lastError;
  for (const delay of retryDelays) {
    if (delay > 0) {
      await wait(delay);
    }
    try {
      return await convertHtmlWithReader(sourceUrl, await fetchPpomppuHtml(sourceUrl));
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function fetchDirectPostBody(sourceUrl, { retryDelays = DEFAULT_RETRY_DELAYS, wait = defaultWait } = {}) {
  let lastError;
  for (const delay of retryDelays) {
    if (delay > 0) {
      await wait(delay);
    }
    try {
      const contents = extractBoardContentsHtml(await fetchPpomppuHtml(sourceUrl));
      if (contents === null) {
        return '';
      }
      const markdown = await convertHtmlWithReader(
        sourceUrl,
        `<html><head><meta charset="utf-8"></head><body>${contents}</body></html>`,
        { raw: true },
      );
      return markdown.slice(/^Markdown Content:[ \t]*\r?$/m.exec(markdown).index)
        .replace(/^Markdown Content:[ \t]*\r?\n/, '')
        .trim();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

async function fetchBoardPosts(sourceUrl, boardId, options = {}) {
  const { allowEmpty = false, ...readerOptions } = options;
  const markdown = isDirectMode() ? await fetchDirectMarkdown(sourceUrl, readerOptions) : await fetchReaderMarkdown(sourceUrl, {
    ...readerOptions,
    cacheToleranceSeconds: options.cacheToleranceSeconds ?? 60,
  });
  const posts = parseBoardPosts(markdown, boardId);
  if (!allowEmpty && posts.length === 0) {
    throw new Error(`Reader 게시글 0건: ${boardId}`);
  }
  return posts;
}

async function fetchPostBody(sourceUrl, options = {}) {
  if (isDirectMode()) {
    return fetchDirectPostBody(sourceUrl, options);
  }
  const markdown = await fetchReaderMarkdown(sourceUrl, {
    ...options,
    cacheToleranceSeconds: options.cacheToleranceSeconds ?? 300,
  });
  return extractPostBody(markdown);
}

function parseBoardPosts(markdown, boardId) {
  const posts = [];
  const targetBoardId = String(boardId);
  const viewUrlPattern = /https?:\/\/(?:www\.)?ppomppu\.co\.kr\/zboard\/view\.php\?[^)\s]+/g;

  for (const line of String(markdown).split(/\r?\n/)) {
    for (const match of line.matchAll(viewUrlPattern)) {
      const url = match[0];
      let parsedUrl;

      try {
        parsedUrl = new URL(url);
      } catch {
        continue;
      }

      const postBoardId = parsedUrl.searchParams.get('id');
      const postNo = parsedUrl.searchParams.get('no');
      if (postBoardId !== targetBoardId || !postNo) {
        continue;
      }

      const linkClose = line.lastIndexOf('](', match.index);
      let linkOpen = -1;
      let bracketDepth = 0;
      for (let index = linkClose; index >= 0; index -= 1) {
        if (line[index] === ']') {
          bracketDepth += 1;
        } else if (line[index] === '[') {
          bracketDepth -= 1;
          if (bracketDepth === 0) {
            linkOpen = index;
            break;
          }
        }
      }
      if (linkOpen === -1 || linkClose === -1) {
        continue;
      }

      const title = line.slice(linkOpen + 1, linkClose)
        // Reader가 "\[KB Pay\]"처럼 붙이는 Markdown 이스케이프를 푼다.
        .replace(/\\([!-/:-@[-`{-~])/g, '$1')
        .replace(/_/g, '');
      posts.push({
        boardId: targetBoardId,
        postNo,
        title,
        url,
      });
    }
  }

  return posts;
}

function extractPostBody(markdown) {
  const lines = String(markdown).split(/\r?\n/);
  const end = lines.findIndex(line => line.trim() === '#### 공유하기');
  if (end === -1) {
    return '';
  }

  let start = -1;
  for (let index = 0; index < end; index += 1) {
    if (/^\s*추천(?:\s|$)/.test(lines[index])) {
      start = index;
    }
  }
  if (start === -1) {
    return '';
  }

  return lines.slice(start + 1, end).join('\n').trim();
}

function decodePpomppuTarget(url) {
  let target;

  try {
    target = new URL(url).searchParams.get('target');
  } catch {
    return url;
  }

  if (!target) {
    return url;
  }

  const base64 = target
    .replace(/ /g, '+')
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
    return url;
  }

  const paddedBase64 = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Buffer.from(paddedBase64, 'base64').toString('utf8');
}

function extractExternalUrls(body) {
  const urls = [];
  const seen = new Set();
  const markdownTargetRanges = [];

  const addExternalUrl = value => {
    let parsedUrl;

    try {
      parsedUrl = new URL(value);
    } catch {
      return;
    }

    const isPpomppu = parsedUrl.hostname === 'ppomppu.co.kr'
      || parsedUrl.hostname.endsWith('.ppomppu.co.kr');
    const url = parsedUrl.hostname === 's.ppomppu.co.kr'
      ? decodePpomppuTarget(value)
      : value;

    if (isPpomppu && parsedUrl.hostname !== 's.ppomppu.co.kr') {
      return;
    }

    let decodedUrl;
    try {
      decodedUrl = new URL(url);
    } catch {
      return;
    }

    const isDecodedPpomppu = decodedUrl.hostname === 'ppomppu.co.kr'
      || decodedUrl.hostname.endsWith('.ppomppu.co.kr');
    if (isDecodedPpomppu || !['http:', 'https:'].includes(decodedUrl.protocol) || seen.has(url)) {
      return;
    }

    seen.add(url);
    urls.push(url);
  };

  const bodyText = String(body);
  const markdownLinkPattern = /\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g;
  for (const match of bodyText.matchAll(markdownLinkPattern)) {
    const targetStart = match.index + match[0].indexOf(match[1]);
    markdownTargetRanges.push([targetStart, targetStart + match[1].length]);
    addExternalUrl(match[1]);
  }

  const bareUrlPattern = /https?:\/\/[^\s<>"')\]]+/g;
  for (const match of bodyText.matchAll(bareUrlPattern)) {
    const isMarkdownTarget = markdownTargetRanges.some(
      ([start, end]) => match.index >= start && match.index < end
    );
    if (isMarkdownTarget) {
      continue;
    }

    const bareUrl = match[0].replace(/[.,;:!?…'’”}\]]+$/gu, '');
    addExternalUrl(bareUrl);
  }

  return urls;
}

const QUIZ_ADVISORY_REFERENCE = /(?:댓글|이미지|사진|링크|아래|하단|본문|내용)/i;
const QUIZ_ADVISORY_ACTION = /(?:확인|참고|눌러|보(?:세요|시|기)|입력)/i;

function cleanQuizAnswer(raw) {
  const answer = raw
    // "**3****%**"처럼 붙어 있는 강조 구간의 경계(****)는 지운다.
    .replace(/(?<=[^\s*_])(?:\*{4}|_{4})(?=[^\s*_])/g, '')
    .replace(/(\d+번)(?=[*_])/g, '$1 ')
    .replace(/(?<![*_])(\*{1,3}|_{1,3})([^*_\r\n]+)\1(?![*_])/g, '$2')
    .trim()
    .replace(/\s*입니다\.?$/, '')
    .replace(/[.!?]$/, '')
    .trim();

  if (
    answer === ''
    || !/[\p{L}\p{N}]/u.test(answer)
    || /!?\[|\]\(|[*_]|[\r\n]|정답\s*입력\s*전\s*참고|여기를\s*눌러|####\s*공유하기/.test(answer)
    || /^(?:댓글(?:을|은|도|로|에서)?\s*(?:분위기|확인)|이벤트\s*(?:안내|링크)|참고\s*[:：])/i.test(answer)
    || (QUIZ_ADVISORY_REFERENCE.test(answer) && QUIZ_ADVISORY_ACTION.test(answer))
    || /^(?:없음|정보\s*없음|미확인|확인\s*불가|모름)$/i.test(answer)
  ) {
    return null;
  }

  return answer;
}

function findClosingEmphasis(value, marker, fromIndex) {
  const markerCharacter = marker[0];
  let index = value.indexOf(marker, fromIndex);

  while (index !== -1) {
    const before = value[index - 1];
    const after = value[index + marker.length];
    if (before !== markerCharacter && after !== markerCharacter) {
      return index;
    }
    index = value.indexOf(marker, index + marker.length);
  }

  return -1;
}

function hasActiveEmphasis(value, marker) {
  const markerCharacter = marker[0];
  let markerCount = 0;
  let index = value.indexOf(marker);

  while (index !== -1) {
    const before = value[index - 1];
    const after = value[index + marker.length];
    if (before !== markerCharacter && after !== markerCharacter) {
      markerCount += 1;
    }
    index = value.indexOf(marker, index + marker.length);
  }

  return markerCount % 2 === 1;
}

function parseQuizAnswerCandidate(body, markerMatch) {
  const markerEnd = markerMatch.index + markerMatch[0].length;
  const lineStart = body.lastIndexOf('\n', markerMatch.index - 1) + 1;
  const lineEndIndex = body.indexOf('\n', markerEnd);
  const lineEnd = lineEndIndex === -1 ? body.length : lineEndIndex;
  const labelPrefix = body.slice(lineStart, markerMatch.index)
    .replace(/!?\[[^\]]*\]\([^\r\n)]*\)/g, '')
    .replace(/^\s*(?:>\s*)*[-+*]\s+/, '');
  const labelMarker = /([*_]{1,3})$/.exec(labelPrefix)?.[1]
    || ['***', '**', '*', '___', '__', '_'].find(marker => hasActiveEmphasis(labelPrefix, marker));
  let remainder = body.slice(markerEnd, lineEnd).replace(/\r$/, '').trimStart();

  if (labelMarker) {
    if (remainder.startsWith(labelMarker)) {
      remainder = remainder.slice(labelMarker.length).trimStart();
    } else {
      const closingIndex = findClosingEmphasis(remainder, labelMarker, 0);
      if (closingIndex === -1) {
        return null;
      }
      return cleanQuizAnswer(remainder.slice(0, closingIndex));
    }
  }
  if (
    remainder === ''
    || /^(?:!\[|\[|#{1,6}\s|[-+>]\s|추천(?:\s|$)|####\s*공유하기)/.test(remainder)
  ) {
    return null;
  }

  const emphasisMatch = /^(\*{1,3}|_{1,3})(?=\S)/.exec(remainder);
  if (emphasisMatch) {
    const marker = emphasisMatch[1];
    const closingIndex = findClosingEmphasis(remainder, marker, marker.length);
    if (closingIndex === -1) {
      return null;
    }
    return cleanQuizAnswer(remainder.slice(marker.length, closingIndex));
  }

  if (QUIZ_ADVISORY_REFERENCE.exec(remainder)?.index === 0 && QUIZ_ADVISORY_ACTION.test(remainder)) {
    return null;
  }

  let boundary = remainder.length;
  for (const pattern of [
    /[ \t]{2,}/,
    /\s+(?=!\[|\[)/,
    // 내용 없는 강조(****)와 PS 문단은 정답 뒤 부가 설명의 시작이다.
    /\s+(?=(?:\*{4,}|_{4,})(?:\s|$))/,
    /\s+(?=(?:[*_]{1,3})?P\.?S[.:：]\s)/,
    /\s+(?=(?:[*_]{1,3})?(?:#{1,6}\s|[-+>]\s|-{3,}(?:\s|$)|(?:####\s*)?공유하기|추천(?:\s|$)))/,
    /\s+(?=(?:[*_]{1,3})?(?:정답\s*입력\s*전\s*참고|댓글(?:을|은|도|로)?\s*(?:분위기|확인)|이벤트\s*(?:안내|링크)|참고\s*[:：]))/i,
    // 한 줄로 합쳐진 인사말은 도입부와 인사 표현을 함께 확인한다.
    /\s+(?=(?:모든\s*분들[,，]?\s+)?(?:오늘도|오늘|어제|이번\s*주도|다시\s*찾아온|반가운|한\s*주의|어느덧)\s+[^.!?\r\n]*(?:조심하시고|보내세요|보내시기|수고\s*많으셨습니다|[네지]요[.!]))/,
    /\s+(?=역시\s+주말은\s+짧네요(?:[,，.!?。:：][ \t]*|[ \t]+)모든\s*분들\s+건강\s*관리에\s+유의하시고)/,
  ]) {
    const match = pattern.exec(remainder);
    if (match && match.index < boundary) {
      boundary = match.index;
    }
  }

  return cleanQuizAnswer(remainder.slice(0, boundary));
}

function parseUnlabeledNumberAnswer(content) {
  const match = /^(?:([1-9]\.)[ \t]+([^\r\n]+)|([1-9]번)(?:[ \t]+([^\r\n]+))?)$/.exec(content);
  if (!match) {
    return null;
  }

  const number = match[1] || match[3];
  const rawAnswer = match[2] ?? match[4];
  if (rawAnswer === undefined) {
    return number;
  }
  // 표지 없는 보조 경로는 평문만 허용해 Markdown 정리로 검증을 우회하지 못하게 한다.
  if (
    /[.!?;:：*_`①-⑳]/.test(rawAnswer)
    || /^\d+(?:\)|번)(?:[ \t]|$)/.test(rawAnswer)
    || /[ \t]+\d+(?:\)|번(?:[ \t]|$))/.test(rawAnswer)
    || /(?:입니다|합니다|하세요)$/.test(rawAnswer)
  ) {
    return null;
  }

  const answer = cleanQuizAnswer(rawAnswer);
  return answer ? `${number} ${answer}` : null;
}

function parseUnlabeledOxAnswer(content) {
  return /^[OX]$/.test(content) ? content : null;
}

const LEADING_LINKS = /^(?:!?\[[^\]\r\n]*\]\(https?:\/\/[^)\s]+\)\s*)+/;
const LEADING_IMAGES = /^(?:!\[[^\]\r\n]*\]\(https?:\/\/[^)\s]+\)\s*)+/;

// 표지 없는 정답은 카테고리마다 올라오는 형식만 좁게 허용한다.
const UNLABELED_ANSWER_RULES = {
  Hpoint: { leading: LEADING_LINKS, parse: parseUnlabeledNumberAnswer },
  // 스타퀴즈 캡처 이미지 뒤에 "4. 6"처럼 선택한 보기만 적고, OX 문제는 O/X만 적는다.
  KB스타뱅킹: {
    leading: LEADING_IMAGES,
    parse: content => parseUnlabeledNumberAnswer(content) ?? parseUnlabeledOxAnswer(content),
  },
  // 출석퀴즈 캡처 이미지 뒤에 O/X만 적는다.
  신한슈퍼SOL: { leading: LEADING_IMAGES, parse: parseUnlabeledOxAnswer },
};

function extractUnlabeledAnswer(body, rule) {
  // 선행 링크/이미지만 제외하고 나머지 본문 전체가 단일 정답인지 확인한다.
  const content = body.trim()
    .replace(rule.leading, '')
    .replace(/[ \t]*;;$/, '')
    .trim();
  return rule.parse(content);
}

function extractQuizAnswer(body, { category } = {}) {
  if (!body || typeof body !== 'string') {
    return null;
  }

  const markerPatterns = [
    // "정답 - 1번 핸드메이드"처럼 하이픈을 구분자로 쓰는 경우도 라벨로 본다.
    /정답\s*(?:[:：]|-(?=[ \t]))[ \t]*/gi,
    /정답(?![ \t]*(?:[:：]|-[ \t]))[ \t]+(?!입니다(?:[ \t]|[.!?:：]|$)|입력(?:[ \t]|$)|확인(?:[ \t]|$)|참고(?:[ \t]|$))/gi,
    // "정답은 4번 냉동간식코너입니다" 같은 문장형 정답
    /정답은[ \t]+/g,
  ];

  let hasAnswerMarker = false;
  for (const markerPattern of markerPatterns) {
    for (const markerMatch of body.matchAll(markerPattern)) {
      hasAnswerMarker = true;
      const answer = parseQuizAnswerCandidate(body, markerMatch);
      if (answer) {
        return { answer, fullContent: body.substring(0, 500) };
      }
    }
  }

  const unlabeledRule = Object.hasOwn(UNLABELED_ANSWER_RULES, category)
    ? UNLABELED_ANSWER_RULES[category]
    : null;
  if (unlabeledRule && !hasAnswerMarker) {
    const answer = extractUnlabeledAnswer(body, unlabeledRule);
    if (answer) {
      return { answer, fullContent: body.substring(0, 500) };
    }
  }

  return null;
}

function getPostKey(url) {
  try {
    const parsedUrl = new URL(url);
    const boardId = parsedUrl.searchParams.get('id');
    const postNo = parsedUrl.searchParams.get('no');
    return boardId && postNo ? `${boardId}:${postNo}` : null;
  } catch {
    return null;
  }
}

function toCanonicalPostUrl(boardId, postNo) {
  return `https://www.ppomppu.co.kr/zboard/view.php?id=${encodeURIComponent(boardId)}&no=${encodeURIComponent(postNo)}`;
}

const DEFAULT_MAX_PAGES = 5;
const DEFAULT_PAGE_DELAY_MS = 2000;

function toBoardPageUrl(sourceUrl, page) {
  if (page <= 1) {
    return sourceUrl;
  }

  // URLSearchParams는 EUC-KR 검색어(%C1%E3...)를 UTF-8로 다시 인코딩하므로 문자열로 붙인다.
  const [base, hash = ''] = sourceUrl.split('#');
  const withoutPage = base.replace(/([?&])page=[^&]*(&|$)/, (_, before, after) => (after ? before : ''));
  const separator = withoutPage.includes('?') ? '&' : '?';
  return `${withoutPage}${separator}page=${page}${hash ? `#${hash}` : ''}`;
}

// 이미 수집한 게시글이 나올 때까지 목록 페이지를 넘긴다.
// 앞 실행과 범위가 겹쳐야 그 사이 게시글을 놓치지 않았다고 볼 수 있다.
async function collectPostsUntilCached({
  fetchPage,
  isCached,
  select = posts => posts,
  maxPages = DEFAULT_MAX_PAGES,
  pageDelayMs = DEFAULT_PAGE_DELAY_MS,
  wait = defaultWait,
}) {
  const posts = [];
  const seenKeys = new Set();
  let pagesRead = 0;
  let reachedCached = false;
  let reachedEnd = false;

  for (let page = 1; page <= maxPages; page += 1) {
    if (page > 1) {
      await wait(pageDelayMs);
    }

    let pagePosts;
    try {
      pagePosts = await fetchPage(page);
      if (!Array.isArray(pagePosts)) {
        throw new Error('Reader 목록 형식 오류');
      }
    } catch (error) {
      // 첫 페이지 실패는 호출한 쪽에서 처리하고, 이후 페이지 실패는 모은 데까지 반환한다.
      if (page === 1) {
        throw error;
      }
      return { posts, pagesRead, reachedCached, error };
    }
    pagesRead = page;

    let newPostCount = 0;
    for (const post of pagePosts) {
      const key = getPostKey(post?.url)
        || (post?.boardId && post?.postNo ? `${post.boardId}:${post.postNo}` : null);
      if (key && seenKeys.has(key)) {
        continue;
      }
      if (key) {
        seenKeys.add(key);
      }
      newPostCount += 1;

      for (const selected of select([post])) {
        posts.push(selected);
        if (isCached(selected)) {
          reachedCached = true;
        }
      }
    }

    // 끝 페이지를 넘겨 빈 목록이나 같은 목록이 다시 오면 더 볼 게시글이 없다.
    if (newPostCount === 0) {
      reachedEnd = true;
    }
    if (reachedCached || reachedEnd) {
      break;
    }
  }

  return {
    posts,
    pagesRead,
    reachedCached,
    hitPageLimit: !reachedCached && !reachedEnd,
  };
}

module.exports = {
  fetchReaderMarkdown,
  fetchBoardPosts,
  fetchPostBody,
  parseBoardPosts,
  extractPostBody,
  decodePpomppuTarget,
  extractExternalUrls,
  extractQuizAnswer,
  getPostKey,
  toCanonicalPostUrl,
  toBoardPageUrl,
  collectPostsUntilCached,
};
