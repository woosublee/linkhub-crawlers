const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const reader = require('../crawlers/shared/ppomppu-reader');

const fixture = name => fs.readFileSync(
  path.join(__dirname, 'fixtures/ppomppu', name),
  'utf8'
);

function readerDocument(sourceUrl, markdownContent = '') {
  return [
    'Title: Ppomppu Reader fixture',
    '',
    `URL Source: ${sourceUrl.replace(/^https:/, 'http:')}`,
    '',
    'Markdown Content:',
    markdownContent,
  ].join('\n');
}

test('쿠폰 공개 probe의 30건과 다중 이미지/강조 제목을 파싱한다', () => {
  const posts = reader.parseBoardPosts(fixture('coupon-list.md'), 'coupon');

  assert.equal(posts.length, 30);
  assert.deepEqual(posts.map(({ postNo }) => postNo), [
    '117849', '117848', '117847', '117846', '117844', '117843',
    '117842', '117841', '117840', '117839', '117838', '117837',
    '117836', '117835', '117834', '117833', '117832', '117831',
    '117830', '117829', '117828', '117827', '117826', '117825',
    '117824', '117823', '117822', '117821', '117820', '117819',
  ]);
  assert.deepEqual(posts.filter(post => [
    '117849', '117841', '117833',
  ].includes(post.postNo)).map(({ postNo, title }) => ({ postNo, title })), [
    {
      postNo: '117849',
      title: '[네이버페이] 쇼핑라이브 오후 일정 (14시 1개, 18시 1개, 20시 2개)',
    },
    { postNo: '117841', title: '[KB Pay] 오늘의 퀴즈 8/28일자 정답' },
    { postNo: '117833', title: '[네이버페이] 네이버 AI탭 20원 받으세요' },
  ]);
  assert.equal(posts[0].boardId, 'coupon');
  assert.equal(reader.getPostKey(posts[15].url), 'coupon:117833');
});

test('검색 파라미터와 무관하게 canonical URL과 post key를 만든다', () => {
  const url = 'https://www.ppomppu.co.kr/zboard/view.php?id=coupon&page=1&divpage=21&no=117849';
  assert.equal(reader.getPostKey(url), 'coupon:117849');
  assert.equal(
    reader.toCanonicalPostUrl('coupon', '117849'),
    'https://www.ppomppu.co.kr/zboard/view.php?id=coupon&no=117849'
  );
});

test('게시글 본문만 분리하고 뽐뿌 redirect를 복원한다', () => {
  const body = reader.extractPostBody(fixture('naverpay-detail.md'));
  const redirectUrl = 'https://s.ppomppu.co.kr/?idno=coupon_117847&target=aHR0cHM6Ly9teWNhci5uYXZlci5jb20vP2Zyb209cHVzaDE=&encode=on';

  assert.equal(
    reader.decodePpomppuTarget(redirectUrl),
    'https://mycar.naver.com/?from=push1'
  );
  assert.deepEqual(reader.extractExternalUrls(body), [
    'https://mycar.naver.com/?from=push1',
  ]);
});

test('첫 공유 footer 직전 마지막 추천 marker만 게시글 body와 pair한다', () => {
  const markdown = fixture('detail-body-pairing.md');
  const body = reader.extractPostBody(markdown);

  assert.equal(body, [
    '본문 URL [https://campaign2.naver.com/npay/v2/click-point/?eventId=body_only](https://campaign2.naver.com/npay/v2/click-point/?eventId=body_only)',
    '정답: 정상 한글 answer',
  ].join('\n'));
  assert.doesNotMatch(body, /전역 탐색|추천 _7_|공유 navigation|추천 앱 다운로드|후행 navigation/);
  assert.deepEqual(reader.extractExternalUrls(body), [
    'https://campaign2.naver.com/npay/v2/click-point/?eventId=body_only',
  ]);
});

test('뽐뿌 redirect가 복원한 내부 URL은 외부 URL로 반환하지 않는다', () => {
  const redirectUrl = 'https://s.ppomppu.co.kr/?target=aHR0cHM6Ly93d3cucHBvbXBwdS5jby5rci96Ym9hcmQvdmlldy5waHA_aWQ9Y291cG9uJm5vPTExNzg0Nw';

  assert.deepEqual(reader.extractExternalUrls(`[내부 링크](${redirectUrl})`), []);
});

test('bare URL 뒤 문장 종결 punctuation만 제거한다', () => {
  const body = [
    '첫 링크 https://example.com/path.',
    '둘째 링크 https://example.org/coupon,',
    '셋째 링크 (https://example.net/deal).',
  ].join('\n');

  assert.deepEqual(reader.extractExternalUrls(body), [
    'https://example.com/path',
    'https://example.org/coupon',
    'https://example.net/deal',
  ]);
});

test('Markdown target과 percent encoding은 trailing punctuation 정리로 손상하지 않는다', () => {
  assert.deepEqual(
    reader.extractExternalUrls('[명시 링크](https://example.com/path.) bare https://example.org/a%2Fb.'),
    ['https://example.com/path.', 'https://example.org/a%2Fb']
  );
});

test('퀴즈 정답의 합법적인 마침표와 공백을 보존한다', () => {
  const body = reader.extractPostBody(fixture('quiz-detail.md'));
  const quiz = reader.extractQuizAnswer(body);

  assert.equal(quiz.answer, '4. 15000 P');
  assert.equal(quiz.fullContent, body);
});

test('Hpoint 정답 뒤 Markdown event link 경계에서 PLAY만 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-hpoint-link-detail.md'));
  const quiz = reader.extractQuizAnswer(body);

  assert.equal(quiz.answer, 'PLAY');
  assert.doesNotMatch(quiz.answer, /\*\*|\]\(|\r|\n|정답 입력 전 참고|여기를 눌러/);
});

test('Hpoint의 선행 이벤트 링크 뒤 표지 없는 번호 정답을 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-hpoint-unlabeled-detail.md'));

  assert.deepEqual(reader.extractQuizAnswer(body, { category: 'Hpoint' }), {
    answer: '4. 아만 뉴욕',
    fullContent: body.substring(0, 500),
  });
});

test('Hpoint의 표지 없는 정답에서 번호와 다단어 답을 보존한다', () => {
  for (const [body, expected] of [
    ['4. 아만 뉴욕', '4. 아만 뉴욕'],
    ['4. 아만 뉴욕 ;;', '4. 아만 뉴욕'],
    ['[퀴즈](https://example.com/quiz)\n\n4. 아만 뉴욕 ;;', '4. 아만 뉴욕'],
    ['4. 15000 P', '4. 15000 P'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' })?.answer, expected, body);
  }
});

test('"정답은 ~입니다" 문장형 정답을 인식한다', () => {
  for (const [body, expected] of [
    ['정답은 4번 냉동간식코너입니다', '4번 냉동간식코너'],
    ['정답은 4번 냉동간식코너 입니다.', '4번 냉동간식코너'],
    ['오늘의 정답은 2번 서울', '2번 서울'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' })?.answer, expected, body);
    assert.equal(reader.extractQuizAnswer(body)?.answer, expected, body);
  }
});

test('"정답은" 뒤가 안내문이면 정답으로 보지 않는다', () => {
  for (const body of ['정답은 입니다', '정답은 ![이미지](https://example.com/a.png)', '정답은 [링크](https://example.com)']) {
    assert.equal(reader.extractQuizAnswer(body), null, body);
  }
});

test('표지 없는 번호 정답은 Hpoint 문맥에서만 인식한다', () => {
  const body = reader.extractPostBody(fixture('quiz-hpoint-unlabeled-detail.md'));

  for (const category of [undefined, 'KB Pay', 'KB스타뱅킹', '신한슈퍼SOL', '신한쏠야구', '신한SOL퀴즈팡팡']) {
    assert.equal(reader.extractQuizAnswer(body, { category }), null, category);
  }
  assert.equal(reader.extractQuizAnswer(body), null);
});

test('Hpoint 보조 파서는 복수 보기와 안내문을 정답으로 추측하지 않는다', () => {
  for (const body of [
    '1. 서울 2. 뉴욕',
    '1. 서울\n2. 뉴욕',
    '4. 아만 [안내](https://example.com) 뉴욕',
    '4. 아만 뉴욕 [안내](https://example.com)',
    '4. 아만 뉴욕\n이벤트에 참여하세요.',
    '4. 아래 이미지를 확인하세요',
    '4. 참고: 이벤트 안내',
    '4. 정보 없음',
    '4. 오늘은 좋은 하루입니다.',
    '4. 오늘은 좋은 하루입니다',
    '4. 아만 뉴욕. 이벤트에 참여하세요.',
    '4. **아만 뉴욕',
    '4. 아만 뉴욕 ;',
    '정답: 댓글에서 확인하세요\n4. 아만 뉴욕',
    '**정답: 닫히지 않은 답\n4. 아만 뉴욕',
    '[정답: 댓글에서 확인하세요](https://example.com) 4. 아만 뉴욕',
    '참여 안내 [퀴즈](https://example.com) 4. 아만 뉴욕',
    '[퀴즈](https://example.com)',
    '오늘도 즐거운 하루 보내세요.',
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' }), null, body);
  }
});

test('Hpoint 보조 파서는 강조된 산문을 정리 과정에서 정답으로 바꾸지 않는다', () => {
  for (const body of [
    '4. **오늘은 좋은 하루입니다**',
    '4. **앱을 실행하세요**',
    '4. 오늘은 좋은 하루**입니다**',
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' }), null, body);
  }
});

test('Hpoint 보조 파서는 괄호와 원문자 번호의 복수 보기도 거부한다', () => {
  for (const body of [
    '1. 서울 2) 뉴욕',
    '1. 서울 2번 뉴욕',
    '1. 서울 ② 뉴욕',
    '1. 서울② 뉴욕',
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' }), null, body);
  }
});

test('Hpoint 보조 파서는 backtick Markdown을 정답에 포함하지 않는다', () => {
  for (const body of ['4. `아만 뉴욕', '4. `아만 뉴욕`']) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' }), null, body);
  }
});

test('Hpoint의 선행 이벤트 링크 뒤 번호만 있는 정답을 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-hpoint-unlabeled-number-only-detail.md'));

  assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' })?.answer, '4번');
  assert.equal(reader.extractQuizAnswer(body), null);
});

test('Hpoint 번호형 보조 파서는 복수 보기와 산문을 거부한다', () => {
  for (const body of ['4번 5번', '1번\n2번', '4번 입니다', '4번 참여하세요', '10번']) {
    assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' }), null, body);
  }
  assert.equal(reader.extractQuizAnswer('4번 아만 뉴욕', { category: 'Hpoint' })?.answer, '4번 아만 뉴욕');
});

test('Hpoint 보조 파싱보다 명시된 정답을 우선한다', () => {
  assert.equal(
    reader.extractQuizAnswer('정답: PLAY\n4. 아만 뉴욕', { category: 'Hpoint' })?.answer,
    'PLAY'
  );
});

test('KB스타뱅킹의 선행 이미지 뒤 표지 없는 번호 정답을 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-kb-star-image-number-detail.md'));

  assert.equal(reader.extractQuizAnswer(body, { category: 'KB스타뱅킹' })?.answer, '4. 6');
  for (const category of [undefined, 'KB Pay', '신한슈퍼SOL', '신한쏠야구', '신한SOL퀴즈팡팡']) {
    assert.equal(reader.extractQuizAnswer(body, { category }), null, category);
  }
});

test('신한슈퍼SOL의 선행 이미지 뒤 표지 없는 OX 정답을 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-shinhan-sol-ox-image-detail.md'));

  assert.equal(reader.extractQuizAnswer(body, { category: '신한슈퍼SOL' })?.answer, 'O');
  assert.equal(reader.extractQuizAnswer('![퀴즈](https://example.com/a.jpg) X', { category: '신한슈퍼SOL' })?.answer, 'X');
  for (const category of [undefined, 'KB Pay', 'Hpoint', '신한쏠야구', '신한SOL퀴즈팡팡']) {
    assert.equal(reader.extractQuizAnswer(body, { category }), null, category);
  }
});

test('KB스타뱅킹의 본문에 O/X만 있는 OX 정답을 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-kb-star-ox-detail.md'));

  assert.equal(body, 'O');
  assert.equal(reader.extractQuizAnswer(body, { category: 'KB스타뱅킹' })?.answer, 'O');
  assert.equal(reader.extractQuizAnswer('![퀴즈](https://example.com/a.jpg) X', { category: 'KB스타뱅킹' })?.answer, 'X');
  for (const category of [undefined, 'KB Pay', 'Hpoint', '신한쏠야구', '신한SOL퀴즈팡팡']) {
    assert.equal(reader.extractQuizAnswer(body, { category }), null, category);
  }
});

test('이미지 뒤 표지 없는 정답은 링크 선행이나 복수 답을 거부한다', () => {
  for (const [body, category] of [
    ['[퀴즈](https://example.com/quiz) 4. 6', 'KB스타뱅킹'],
    ['[퀴즈](https://example.com/quiz) O', '신한슈퍼SOL'],
    ['![퀴즈](https://example.com/a.jpg) 1. 3 2. 4', 'KB스타뱅킹'],
    ['![퀴즈](https://example.com/a.jpg) O X', 'KB스타뱅킹'],
    ['![퀴즈](https://example.com/a.jpg) O X', '신한슈퍼SOL'],
    ['![퀴즈](https://example.com/a.jpg) OX', '신한슈퍼SOL'],
    ['![퀴즈](https://example.com/a.jpg) 오늘도 좋은 하루', '신한슈퍼SOL'],
    ['![퀴즈](https://example.com/a.jpg)', 'KB스타뱅킹'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body, { category }), null, body);
  }
});

test('KB스타뱅킹 full Reader의 게시글 추천-footer pair에서 2번 2만 추출한다', () => {
  const markdown = fixture('quiz-kb-star-image-detail.md');
  const body = reader.extractPostBody(markdown);
  const quiz = reader.extractQuizAnswer(body);

  assert.match(markdown, /\n추천 앱 다운로드\n/);
  assert.doesNotMatch(body, /추천 앱 다운로드|태블릿 PC 비교/);
  assert.equal(quiz.answer, '2번 2');
  assert.doesNotMatch(quiz.answer, /\*\*|!\[|\r|\n|정답 입력 전 참고|여기를 눌러/);
});

test('KB Pay 제목 bold 종료와 정답 bold 시작이 붙어도 정답만 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-kb-pay-adjacent-emphasis-detail.md'));
  const quiz = reader.extractQuizAnswer(body);

  assert.match(body, /정답\s*:\*{4}2번 장거리 여행 유행\*{2}/);
  assert.equal(quiz?.answer, '2번 장거리 여행 유행');
  assert.doesNotMatch(quiz?.answer || '', /\*\*|다시 찾아온|쇼핑라이브|\r|\n/);
});

test('KB Pay 정답 뒤 빈 강조와 PS 문단을 제외하고 콜론을 정답으로 오인하지 않는다', () => {
  const body = reader.extractPostBody(fixture('quiz-kb-pay-empty-emphasis-ps-detail.md'));

  assert.match(body, /정답 :\*\*3번 선택 과목 가이드북 \*{4} \*\*PS\./);
  assert.equal(reader.extractQuizAnswer(body)?.answer, '3번 선택 과목 가이드북');
});

test('문장부호만 남은 후보는 정답으로 반환하지 않는다', () => {
  for (const body of ['정답 :', '**정답 :**', '정답 : ;;', '정답 - ']) {
    assert.equal(reader.extractQuizAnswer(body), null, body);
  }
});

for (const [name, expected] of [
  ['quiz-kb-pay-plain-answer-detail.md', '1번 9,900원'],
  ['quiz-kb-pay-plain-multiword-detail.md', '1번 KB Pay 고객 누구나'],
  ['quiz-kb-pay-plain-shopping-detail.md', '3번 500명'],
  ['quiz-kb-pay-plain-weekend-detail.md', '1번 즉시 할인'],
  ['quiz-kb-pay-plain-monday-detail.md', '3번 5만원'],
]) {
  test(`KB Pay 평문 정답 뒤 인사말과 쇼핑 안내를 제외한다: ${name}`, () => {
    const body = reader.extractPostBody(fixture(name));

    assert.equal(reader.extractQuizAnswer(body)?.answer, expected);
  });
}

test('KB스타뱅킹 정답 내부의 부분 강조를 보존된 텍스트로 변환한다', () => {
  const body = reader.extractPostBody(fixture('quiz-kb-star-partial-emphasis-detail.md'));

  assert.equal(reader.extractQuizAnswer(body)?.answer, '3번 KB의 생각');
});

test('긴 정답 라벨의 강조 종료와 정답 전체 강조를 구분한다', () => {
  for (const marker of ['*', '**', '***', '_', '__', '___']) {
    for (const body of [
      `${marker}오늘의 퀴즈 정답 :${marker}1번 KB Pay 고객 누구나`,
      `${marker}오늘의 퀴즈 정답 : 1번 KB Pay 고객 누구나${marker}`,
    ]) {
      assert.equal(reader.extractQuizAnswer(body)?.answer, '1번 KB Pay 고객 누구나', body);
    }
  }
});

test('번호 뒤 부분 강조만 제거하고 답 안의 글자와 공백은 보존한다', () => {
  for (const [body, expected] of [
    ['정답: 3번**KB의 생각**', '3번 KB의 생각'],
    ['정답: 3번 __KB의 생각__', '3번 KB의 생각'],
    ['정답: 3번 *KB의 생각*', '3번 KB의 생각'],
    ['정답: 3번 ***KB의 생각***', '3번 KB의 생각'],
    ['정답: 1번 대한**민국**', '1번 대한민국'],
    ['정답: 3번 **KB**의 생각', '3번 KB의 생각'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body)?.answer, expected, body);
  }
});

test('강조 처리 보완 후에도 불완전한 강조와 강조된 안내문은 거부한다', () => {
  for (const body of [
    '**오늘의 퀴즈 정답: 닫히지 않은 답',
    '**오늘의 퀴즈 정답:**',
    '**오늘의 퀴즈 정답:** **댓글을 확인하세요**',
    '정답: 3번**닫히지 않은 답',
    '정답: 3번**길이가 다른 답*',
    '정답: 3번****잘못된 강조****',
    '정답: 3번 **댓글에서 확인하세요**',
  ]) {
    assert.equal(reader.extractQuizAnswer(body), null, body);
  }
});

test('평문 정답의 두 칸 공백 경계를 복원하되 번호와 소수점은 자르지 않는다', () => {
  for (const [body, expected] of [
    ['정답: 1번 9,900원  이번 주도 즐거운 하루 보내세요.', '1번 9,900원'],
    ['정답: 4. 15000 P', '4. 15000 P'],
    ['정답: 1.5배', '1.5배'],
    ['정답: KB Pay 고객 누구나', 'KB Pay 고객 누구나'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body)?.answer, expected, body);
  }
});

test('정답 앞 링크와 이미지 URL의 밑줄은 열린 강조로 오인하지 않는다', () => {
  for (const prefix of [
    '[이벤트](https://example.com/quiz_answer)',
    '![이미지](https://example.com/quiz_answer.png)',
  ]) {
    assert.equal(reader.extractQuizAnswer(`${prefix} 정답: 1번 대한민국`)?.answer, '1번 대한민국');
  }
});

test('평문 정답 뒤 강조된 제목과 구분선에서 쇼핑 안내를 분리한다', () => {
  for (const suffix of [
    '**# 네이버 쇼핑라이브 5원 적립**',
    '------ **네이버 쇼핑라이브 5원 적립**',
  ]) {
    assert.equal(reader.extractQuizAnswer(`정답: 3번 500명 ${suffix}`)?.answer, '3번 500명');
  }
});

test('별표 목록 기호는 열린 강조와 구분한다', () => {
  for (const body of [
    '* 정답: 1번 대한민국',
    '  * 정답: 1번 대한민국',
    '> * 정답: 1번 대한민국',
    '* **오늘의 퀴즈 정답:**1번 대한민국',
  ]) {
    assert.equal(reader.extractQuizAnswer(body)?.answer, '1번 대한민국', body);
  }
});

test('두 칸 공백으로 안내문이 잘려 가짜 정답이 되지 않는다', () => {
  for (const body of [
    '정답: 아래  이미지를 확인하세요.',
    '정답: 댓글에서  확인하세요.',
    '정답: 아래\t\t내용을 참고하세요.',
  ]) {
    assert.equal(reader.extractQuizAnswer(body), null, body);
  }
  assert.equal(reader.extractQuizAnswer('정답: 대한민국  댓글에서 확인하세요.')?.answer, '대한민국');
});

test('오늘도와 주말이 포함된 정상 답은 인사말로 간주하지 않는다', () => {
  for (const answer of ['오늘도 행복하게', '반가운 주말', '이번 주도', '매일 오늘도 포인트']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('월요일 인사말의 문장부호와 공백 구분자가 달라도 정답만 추출한다', () => {
  for (const separator of [', ', '， ', '.', '. ', '! ', '?\t', '。 ', ': ', '： ', ' ']) {
    const body = `정답: 3번 5만원 역시 주말은 짧네요${separator}모든 분들 건강 관리에 유의하시고 이번 한 주도 파이팅! 하세요.`;

    assert.equal(reader.extractQuizAnswer(body)?.answer, '3번 5만원', separator);
  }
});

test('어느덧으로 시작하는 연휴 인사말은 한 줄로 합쳐져도 정답에서 제외한다', () => {
  const body = '**오늘의 퀴즈 9/26일자 정답 :**1번 지도 앱과 SNS 어느덧 한가위 연휴의 반이 지나가네요. 모쪼록 건강 관리에 유의하시고, 남은 연휴 즐거운 시간 보내시기 바랍니다! PS. 오늘도 네이버 쇼핑 라이브 방송은 없습니다.';

  assert.equal(reader.extractQuizAnswer(body, { category: 'KB Pay' })?.answer, '1번 지도 앱과 SNS');
});

test('모든 분들로 시작하는 인사말은 한 줄로 합쳐져도 정답에서 제외한다', () => {
  const body = '**오늘의 퀴즈 10/8일자 정답 :**3번 5천원 쿠폰 모든 분들 오늘도 감기 조심하시고, 즐겁고 행복한 하루 보내시기 바랍니다!';

  assert.equal(reader.extractQuizAnswer(body, { category: 'KB Pay' })?.answer, '3번 5천원 쿠폰');
});

test('모든 분들이 포함된 정상 답은 인사말로 자르지 않는다', () => {
  for (const answer of ['모든 분들', '3번 모든 분들']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('어느덧이 포함된 정상 답은 인사말로 자르지 않는다', () => {
  for (const answer of ['어느덧 가을', '세월은 어느덧']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('역시와 주말이 포함된 정상 답은 월요일 인사말로 자르지 않는다', () => {
  for (const answer of ['역시 주말', '주말은 짧네요', '행복 역시 주말은 짧네요']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('adjacent emphasis는 동일 길이의 미종료 label marker에만 연결한다', () => {
  for (const [body, expected] of [
    ['**제목 정답:****굵은 정답**', '굵은 정답'],
    ['***제목 정답:******굵고 기울인 정답***', '굵고 기울인 정답'],
    ['__제목 정답:____밑줄 정답__', '밑줄 정답'],
    ['___제목 정답:______밑줄 3개 정답___', '밑줄 3개 정답'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body)?.answer, expected);
  }

  for (const body of [
    '***제목 정답:****길이불일치**',
    '**끝난 라벨** 정답:****잘못된 답**',
    '***끝난 라벨*** 정답:******잘못된 답***',
    '__끝난 라벨__ 정답:____잘못된 답__',
  ]) {
    assert.equal(reader.extractQuizAnswer(body), null);
  }
});

test('신한쏠야구 완결 emphasis 뒤 prose 경계에서 팀명만 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-shinhan-baseball-prose-detail.md'));
  const quiz = reader.extractQuizAnswer(body);

  assert.equal(quiz.answer, '디트로이트 타이거스');
  assert.doesNotMatch(quiz.answer, /\*\*|\r|\n|\bPS\b|정답 입력 전 참고|여기를 눌러/i);
});

test('신한SOL퀴즈팡팡 emphasis 뒤 advisory 경계에서 쉼표 포함 정답만 추출한다', () => {
  const body = reader.extractPostBody(fixture('quiz-shinhan-pang-advisory-detail.md'));
  const quiz = reader.extractQuizAnswer(body);

  assert.equal(quiz.answer, '보이스피싱, 카드 분실 피해');
  assert.doesNotMatch(quiz.answer, /\*\*|\r|\n|정답 입력 전 참고|댓글 분위기|여기를 눌러/);
});

test('정답 marker 없는 advisory-only 본문은 정답으로 추측하지 않는다', () => {
  const body = '**정답 입력 전 참고:** 문제 자체가 바뀔 수 있으니 댓글을 확인하세요.';

  assert.equal(reader.extractQuizAnswer(body), null);
});

test('marker 앞 whole-span emphasis complete/incomplete matrix를 검증한다', () => {
  for (const [body, expected] of [
    ['*정답: ALPHA 123*', 'ALPHA 123'],
    ['**정답: 쉼표, 포함 정답**', '쉼표, 포함 정답'],
    ['_정답: 한글 정답_', '한글 정답'],
  ]) {
    assert.equal(reader.extractQuizAnswer(body).answer, expected);
  }

  for (const body of [
    '*정답: ALPHA 123',
    '**정답: 쉼표, 포함 정답',
    '_정답: 한글 정답',
    '정답: **닫히지 않은 정답',
    '정답: 남은*marker',
    '정답: 남은_marker',
  ]) {
    assert.equal(reader.extractQuizAnswer(body), null);
  }
});

test('marker-bearing advisory-only는 구조적으로 거부하고 정상 한글 answer는 보존한다', () => {
  for (const body of [
    '정답: 댓글에서 확인하세요.',
    '정답: 아래 이미지를 확인하세요.',
    '정답: 링크를 확인하세요.',
    '정답: 아래 내용을 참고하세요.',
    '정답: 정보 없음',
  ]) {
    assert.equal(reader.extractQuizAnswer(body), null);
  }

  assert.equal(reader.extractQuizAnswer('정답: 대한민국').answer, '대한민국');
  assert.equal(reader.extractQuizAnswer('정답: 한글 정답').answer, '한글 정답');
});

test('쥐즐 phone과 money 검색 목록을 공통 게시글 모델로 파싱한다', () => {
  const markdown = fixture('jjizzle-list.md');
  const [phonePost] = reader.parseBoardPosts(markdown, 'phone');
  const [moneyPost] = reader.parseBoardPosts(markdown, 'money');

  assert.deepEqual(
    { postNo: phonePost.postNo, title: phonePost.title },
    { postNo: '3932385', title: '핀다 2970원 창 띄워놓으신 분들은 개통됩니다.' }
  );
  assert.deepEqual(
    { postNo: moneyPost.postNo, title: moneyPost.title },
    { postNo: '547011', title: '올리브영 현대카드 Plus 출시 (만들지 마세요)' }
  );
});

test('503 뒤 200 응답을 재시도하고 cache tolerance를 전달한다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon';
  const statuses = [503, 200];
  const calls = [];
  const expectedMarkdown = readerDocument(sourceUrl, '게시판 본문');
  const markdown = await reader.fetchReaderMarkdown(sourceUrl, {
    cacheToleranceSeconds: 60,
    retryDelays: [0, 1],
    request: async (url, config) => {
      calls.push({ url, config });
      return { status: statuses.shift(), data: expectedMarkdown };
    },
    wait: async () => {},
  });

  assert.equal(markdown, expectedMarkdown);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://r.jina.ai/http://www.ppomppu.co.kr/zboard/zboard.php?id=coupon');
  assert.equal(calls[0].config.headers['X-Cache-Tolerance'], '60');
  assert.equal(calls[0].config.timeout, 45000);
  assert.equal(calls[0].config.validateStatus(503), true);
  assert.equal(calls[0].config.transformResponse('raw markdown'), 'raw markdown');
});

test('malformed 2xx body를 정상 markdown으로 반환하지 않는다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon';

  for (const data of [
    '<html><body>upstream error</body></html>',
    'arbitrary successful response',
    'Title: metadata only\n\nURL Source: http://www.ppomppu.co.kr/zboard/zboard.php?id=coupon',
  ]) {
    await assert.rejects(
      reader.fetchReaderMarkdown(sourceUrl, {
        retryDelays: [0],
        request: async () => ({ status: 200, data }),
      }),
      /Reader 문서 형식 오류/
    );
  }
});

test('구조 검증 실패도 bounded retry 안에서 다시 요청한다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon';
  let calls = 0;

  const markdown = await reader.fetchReaderMarkdown(sourceUrl, {
    retryDelays: [0, 1],
    request: async () => {
      calls += 1;
      return {
        status: 200,
        data: calls === 1 ? 'temporary malformed response' : readerDocument(sourceUrl, '정상 본문'),
      };
    },
    wait: async () => {},
  });

  assert.equal(calls, 2);
  assert.match(markdown, /Markdown Content:/);
});

test('unrelated 또는 요청과 다른 Ppomppu URL Source를 거부한다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon';

  for (const documentSource of [
    'https://example.com/zboard/zboard.php?id=coupon',
    'http://www.ppomppu.co.kr/zboard/zboard.php?id=phone',
  ]) {
    await assert.rejects(
      reader.fetchReaderMarkdown(sourceUrl, {
        retryDelays: [0],
        request: async () => ({ status: 200, data: readerDocument(documentSource, '본문') }),
      }),
      /URL Source 불일치/
    );
  }
});

test('403은 재시도하지 않고 수집 오류를 던진다', async () => {
  let calls = 0;

  await assert.rejects(
    reader.fetchReaderMarkdown('https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon', {
      request: async () => {
        calls += 1;
        return { status: 403, data: 'Forbidden' };
      },
      wait: async () => {},
    }),
    /Reader 응답 오류: 403/
  );

  assert.equal(calls, 1);
});

test('네트워크 오류 뒤 지정한 delay로 재시도한다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon';
  let calls = 0;
  const delays = [];
  const expectedMarkdown = readerDocument(sourceUrl, '정상 본문');
  const markdown = await reader.fetchReaderMarkdown(sourceUrl, {
    retryDelays: [0, 1],
    request: async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error('ECONNRESET');
      }
      return { status: 200, data: expectedMarkdown };
    },
    wait: async delay => {
      delays.push(delay);
    },
  });

  assert.equal(markdown, expectedMarkdown);
  assert.equal(calls, 2);
  assert.deepEqual(delays, [1]);
});

test('목록 Reader 요청은 60초 cache tolerance로 게시글을 파싱한다', async () => {
  let headers;
  const posts = await reader.fetchBoardPosts(
    'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon',
    'coupon',
    {
      request: async (_url, config) => {
        headers = config.headers;
        return { status: 200, data: fixture('coupon-list.md') };
      },
    }
  );

  assert.equal(headers['X-Cache-Tolerance'], '60');
  assert.equal(posts.length, 30);
  assert.equal(posts[0].postNo, '117849');
});

test('유효한 Reader 문서의 0건 board는 기본 실패이고 allowEmpty에서만 허용한다', async () => {
  const sourceUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?id=phone&search_type=name';
  const data = readerDocument(sourceUrl, '검색 결과가 없습니다.');
  const options = {
    retryDelays: [0],
    request: async () => ({ status: 200, data }),
  };

  await assert.rejects(
    reader.fetchBoardPosts(sourceUrl, 'phone', options),
    /Reader 게시글 0건/
  );
  assert.deepEqual(
    await reader.fetchBoardPosts(sourceUrl, 'phone', { ...options, allowEmpty: true }),
    []
  );
});

test('allowEmpty여도 malformed Reader 문서는 실패한다', async () => {
  await assert.rejects(
    reader.fetchBoardPosts(
      'https://www.ppomppu.co.kr/zboard/zboard.php?id=phone',
      'phone',
      {
        allowEmpty: true,
        retryDelays: [0],
        request: async () => ({ status: 200, data: 'not a Reader document' }),
      }
    ),
    /Reader 문서 형식 오류/
  );
});

test('상세 Reader 요청은 300초 cache tolerance로 본문을 분리한다', async () => {
  let headers;
  const body = await reader.fetchPostBody(
    'https://www.ppomppu.co.kr/zboard/view.php?id=coupon&no=117847',
    {
      request: async (_url, config) => {
        headers = config.headers;
        return { status: 200, data: fixture('naverpay-detail.md') };
      },
    }
  );

  assert.equal(headers['X-Cache-Tolerance'], '300');
  assert.equal(
    body,
    '본문 [https://mycar.naver.com/?from=push1](https://s.ppomppu.co.kr/?idno=coupon_117847&target=aHR0cHM6Ly9teWNhci5uYXZlci5jb20vP2Zyb209cHVzaDE=&encode=on)'
  );
});

test('오늘로 시작해 ~지요로 끝나는 날씨 인사말은 한 줄로 합쳐져도 정답에서 제외한다', () => {
  const body = '**오늘의 퀴즈 10/13일자 정답 :**2번 집찾는 AI 오늘 내리는 비가 그치면 온도가 많이 내려간다고 하지요. 모쪼록 건강 관리에 유의하시고, 즐거운 하루 보내시기 바랍니다!';

  assert.equal(reader.extractQuizAnswer(body, { category: 'KB Pay' })?.answer, '2번 집찾는 AI');
});

test('오늘이 포함된 정상 답은 인사말로 자르지 않는다', () => {
  for (const answer of ['오늘 할인', '2번 오늘 도착 보장', '3번 오늘의 집']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('어제로 시작해 ~네요로 끝나는 날씨 인사말은 한 줄로 합쳐져도 정답에서 제외한다', () => {
  const body = '**오늘의 퀴즈 10/14일자 정답 :**3번 20% 어제 비온 뒤 날이 꽤 쌀쌀해졌네요. 모든 분들 건강 관리에 유의하시고, 즐거운 하루 보내시기 바랍니다!';

  assert.equal(reader.extractQuizAnswer(body, { category: 'KB Pay' })?.answer, '3번 20%');
});

test('어제가 포함된 정상 답은 인사말로 자르지 않는다', () => {
  for (const answer of ['어제 본 영화', '2번 어제의 날씨']) {
    assert.equal(reader.extractQuizAnswer(`정답: ${answer}`)?.answer, answer);
  }
});

test('붙어 있는 강조 구간(**3****%**)은 하나의 정답으로 합친다', () => {
  const body = '[https://pay.shinhancard.com/pay/PAYFM005N/PAYFM005J01.shc](https://s.ppomppu.co.kr/?idno=coupon_119597&target=aHR0cHM6Ly9wYXkuc2hpbmhhbmNhcmQuY29t&encode=on) **정답:****3****%** **정답 입력 전 참고:** 가끔 문제 자체가 바뀌는 경우가 있으므로 정답 입력 전**댓글 분위기 한 번 보고 입력**하세요! ^^';

  assert.equal(reader.extractQuizAnswer(body, { category: '신한SOL퀴즈팡팡' })?.answer, '3%');
});

test('"정답 - 답" 형식은 앞에 정답 단어가 겹쳐도 하이픈 뒤를 정답으로 읽는다', () => {
  const body = '261014 현대 Hpoint 퀴즈 정답 정답 - 1번 핸드메이드 [https://www.h-point.co.kr/cma/invite.nhd?scheme=quizMain](https://s.ppomppu.co.kr/?idno=coupon_119611&target=aHR0cHM6Ly93d3cuaC1wb2ludC5jby5rcg==&encode=on) ![Image 4](http://cdn3.ppomppu.co.kr/images/icon_expand_img.png)';

  assert.equal(reader.extractQuizAnswer(body, { category: 'Hpoint' })?.answer, '1번 핸드메이드');
});

test('목록 page 파라미터를 붙일 때 EUC-KR 검색어 인코딩을 유지한다', () => {
  const searchUrl = 'https://www.ppomppu.co.kr/zboard/zboard.php?search_type=name&id=phone&page_num=30&keyword=%C1%E3%C1%F1';

  assert.equal(reader.toBoardPageUrl(searchUrl, 1), searchUrl);
  assert.equal(reader.toBoardPageUrl(searchUrl, 2), `${searchUrl}&page=2`);
  assert.equal(
    reader.toBoardPageUrl('https://www.ppomppu.co.kr/zboard/zboard.php?page=4&id=coupon', 3),
    'https://www.ppomppu.co.kr/zboard/zboard.php?id=coupon&page=3'
  );
});

function pagedPost(postNo, title = `글 ${postNo}`) {
  return {
    boardId: 'coupon',
    postNo: String(postNo),
    title,
    url: `https://www.ppomppu.co.kr/zboard/view.php?id=coupon&no=${postNo}`,
  };
}

test('캐시된 글이 나온 페이지에서 멈추고 페이지 사이에 대기한다', async () => {
  const pages = { 1: [pagedPost(10), pagedPost(9)], 2: [pagedPost(8), pagedPost(7)], 3: [pagedPost(6)] };
  const fetched = [];
  const delays = [];

  const result = await reader.collectPostsUntilCached({
    fetchPage: async page => {
      fetched.push(page);
      return pages[page];
    },
    isCached: post => post.postNo === '7',
    pageDelayMs: 50,
    wait: async delay => delays.push(delay),
  });

  assert.deepEqual(fetched, [1, 2]);
  assert.deepEqual(delays, [50]);
  assert.deepEqual(result.posts.map(post => post.postNo), ['10', '9', '8', '7']);
  assert.equal(result.reachedCached, true);
  assert.equal(result.hitPageLimit, false);
});

test('select로 걸러진 글이 없는 페이지는 계속 넘기고, 걸러진 글만 캐시 판단에 쓴다', async () => {
  const pages = {
    1: [pagedPost(10, '[KB Pay] 퀴즈')],
    2: [pagedPost(9, '[네이버페이] 새 글'), pagedPost(8, '[KB Pay] 캐시됨')],
    3: [pagedPost(7, '[네이버페이] 캐시됨')],
  };
  const fetched = [];

  const result = await reader.collectPostsUntilCached({
    fetchPage: async page => {
      fetched.push(page);
      return pages[page];
    },
    select: posts => posts.filter(post => post.title.includes('네이버페이')),
    isCached: post => post.title.includes('캐시됨'),
    wait: async () => {},
  });

  assert.deepEqual(fetched, [1, 2, 3]);
  assert.deepEqual(result.posts.map(post => post.postNo), ['9', '7']);
});

test('새 글이 없는 페이지(끝 페이지 이후)에서 멈추고 페이지 중복 글은 한 번만 반환한다', async () => {
  const fetched = [];

  const result = await reader.collectPostsUntilCached({
    fetchPage: async page => {
      fetched.push(page);
      return page === 1 ? [pagedPost(3), pagedPost(2)] : [pagedPost(2), pagedPost(1)].slice(page === 2 ? 0 : 2);
    },
    isCached: () => false,
    wait: async () => {},
  });

  assert.deepEqual(fetched, [1, 2, 3]);
  assert.deepEqual(result.posts.map(post => post.postNo), ['3', '2', '1']);
  assert.equal(result.hitPageLimit, false);
});

test('최대 페이지까지 캐시된 글이 없으면 hitPageLimit을 알린다', async () => {
  const result = await reader.collectPostsUntilCached({
    fetchPage: async page => [pagedPost(100 - page)],
    isCached: () => false,
    maxPages: 3,
    wait: async () => {},
  });

  assert.equal(result.pagesRead, 3);
  assert.equal(result.hitPageLimit, true);
});

test('첫 페이지 실패는 던지고, 이후 페이지 실패는 모은 글과 오류를 반환한다', async () => {
  await assert.rejects(
    reader.collectPostsUntilCached({
      fetchPage: async () => {
        throw new Error('Reader timeout');
      },
      isCached: () => false,
      wait: async () => {},
    }),
    /Reader timeout/
  );

  const result = await reader.collectPostsUntilCached({
    fetchPage: async page => {
      if (page === 2) {
        throw new Error('Reader 응답 오류: 503');
      }
      return [pagedPost(5)];
    },
    isCached: () => false,
    wait: async () => {},
  });

  assert.deepEqual(result.posts.map(post => post.postNo), ['5']);
  assert.equal(result.pagesRead, 1);
  assert.match(result.error.message, /503/);
});

test('parseBoardPosts는 Reader가 이스케이프한 제목의 대괄호를 원래대로 되돌린다', () => {
  const { selectQuizPosts } = require('../crawlers/quiz/crawler');
  const url = 'https://www.ppomppu.co.kr/zboard/view.php?id=coupon&page=1&divpage=21&no=122503';
  const posts = reader.parseBoardPosts(
    `122503![Image 1: 이미지](https://cdn2.ppomppu.co.kr/images/icon_04.png)[_\\[KB Pay\\]_ 오늘의 퀴즈 12/30일자 정답](${url})2`,
    'coupon',
  );

  assert.deepEqual(posts, [
    { boardId: 'coupon', postNo: '122503', title: '[KB Pay] 오늘의 퀴즈 12/30일자 정답', url },
  ]);
  assert.equal(selectQuizPosts(posts).length, 1);
});
