# supabase-shared

jeff8287의 여러 프로젝트가 함께 쓰는 Supabase 프로젝트(ref `vhpblcsonyygiyinjbzy`, 대시보드 이름 bjcp-app)의 공용 코드와 규칙이에요.

## 방문자 제출 코드

`functions/guest-submit.ts`는 로그인하지 않은 방문자가 보낸 행을 받아 저장하는 Edge Function 처리기예요. 요청마다 아래 순서로 확인해요.

1. 요청 출처가 설정한 사이트이거나 localhost·127.0.0.1이면 CORS를 허용해요.
2. 요청의 `kind`가 설정에 있는 종류인지 봐요. 없으면 400이에요.
3. Cloudflare Turnstile 토큰을 siteverify로 확인해요. 통과했더라도 토큰의 action이 그 종류의 action과 다르거나, 토큰을 받은 페이지의 hostname이 설정에 없으면 403이에요.
4. 설정한 컬럼만 골라 service role로 저장해요. check 제약이나 트리거가 거절하면 400이고, 오류 메시지에 `too many`가 들어 있으면 429예요.

### 함수에서 쓰는 법

```ts
import { guestSubmitHandler } from 'https://raw.githubusercontent.com/jeff8287/supabase-shared/<커밋 SHA>/functions/guest-submit.ts';

Deno.serve(guestSubmitHandler({
  origins: ['https://jeff8287.github.io'],
  hostnames: ['jeff8287.github.io'],
  kinds: {
    tasting: { table: 'beer_tastings', columns: ['recipe', 'rating'], action: 'beer-tasting' },
  },
}));
```

- 브라우저는 `{ kind, ...컬럼, turnstileToken }`을 POST로 보내요.
- 페이지의 Turnstile 위젯은 그 종류의 action으로 렌더링해요. 자동 렌더링이면 `data-action`, `turnstile.render`를 쓰면 `action` 옵션이에요.
- 로그인한 사용자의 id를 함께 남기려면 종류에 `userColumn`(예: `'user_id'`)을 넣고, 브라우저는 로그인 세션의 access token을 `Authorization: Bearer` 헤더로 보내요. 처리기가 Auth 서버에 그 토큰의 주인을 물어 id를 채우고, 로그인하지 않은 방문자는 비워 둬요. 이 컬럼은 `columns`에 넣지 않아요. 넣으면 브라우저가 보낸 값이 그대로 저장돼요.
- import 주소에는 브랜치 이름 대신 커밋 SHA를 넣어요. 배포할 때 그 커밋의 코드가 함수에 묶여 들어가서, 이 저장소가 바뀌어도 이미 배포한 함수는 그대로예요.
- 각 프로젝트의 `supabase/config.toml`에 그 함수의 `verify_jwt = false`를 둬요. 방문자는 Supabase 세션 없이 보내요.
- 배포 명령은 `supabase functions deploy <함수> --project-ref vhpblcsonyygiyinjbzy --use-api`예요.

### 공용 코드를 바꿀 때

1. 이 저장소에 커밋하고 push해요.
2. 아래 표의 함수마다 import 주소의 SHA를 새 커밋으로 바꾸고 다시 배포해요.
3. 각 사이트에서 제출이 저장되는지 확인해요.

| 함수 | 저장소 | 파일 |
|---|---|---|
| `beer-tasting` | jeff8287/beer | `supabase/functions/beer-tasting/index.ts` |
| `cocktail-submit` | jeff8287/geng-bar | `supabase/functions/cocktail-submit/index.ts` |
| `bjcp-report` | jeff8287/bjcp-app | `web/supabase/functions/bjcp-report/index.ts` |

## 프로젝트별 이름

| 프로젝트 | 사이트 출처 | 테이블·뷰·SQL 함수 | Edge Function | Turnstile action |
|---|---|---|---|---|
| beer (BCD Project, jeff8287/beer) | `https://jeff8287.github.io` | `beer_` | `beer-tasting` | `beer-tasting` |
| cocktail (庚 Bar, jeff8287/geng-bar) | `https://jeff8287.github.io` | `cocktail_` | `cocktail-submit` | `cocktail-tasting`, `cocktail-order`, `cocktail-preference` |
| bjcp-app (jeff8287/bjcp-app) | `https://bjcp-app.vercel.app` | 새 이름은 `bjcp_` | `bjcp-report` | `bjcp-report`, `bjcp-feedback`, `bjcp-example` |

- 새로 만드는 테이블, 뷰, SQL 함수, 트리거는 프로젝트 접두어로 시작해요.
- bjcp-app이 먼저 만든 `profiles`, `user_state`, `tasting_notes`, `premium_interests`, `email_subscriptions`, 뷰 `leaderboard`는 접두어 없이 bjcp-app 소유로 둬요. 배포된 iOS 앱이 이 이름을 직접 써요. 다른 프로젝트는 이 이름을 쓰지 않아요.
- beer와 cocktail은 출처와 Turnstile 위젯이 같아서 action으로 구분돼요. action은 `<프로젝트>-<종류>` 모양으로 지어요.

### Turnstile 위젯과 시크릿

| 위젯 | 호스트 | 함수 시크릿 | 쓰는 프로젝트 |
|---|---|---|---|
| `beer-tastings` | `jeff8287.github.io` | `TURNSTILE_SECRET_KEY` | beer, cocktail |
| `bjcp-app` | `bjcp-app.vercel.app` | `TURNSTILE_SECRET_KEY_BJCP` | bjcp-app |

- 함수 시크릿은 Supabase 프로젝트 전체가 함께 써요.
- 호스트가 다른 사이트는 위젯을 새로 만들고 시크릿을 `TURNSTILE_SECRET_KEY_<프로젝트>`로 등록해요. 함수 설정의 `secretName`에 그 이름을 넘겨요.
- bjcp-app의 Vercel 라우트(`/api/email-subscribe`, `/api/premium-interest`)도 같은 `bjcp-app` 위젯을 써요. 그 시크릿은 Vercel 환경 변수 `TURNSTILE_SECRET_KEY`에 따로 들어가요.
- 등록은 `supabase secrets set --project-ref vhpblcsonyygiyinjbzy <이름>=<값>`으로 해요. 이미 있는 이름에 다른 값을 넣으면 그 시크릿을 쓰는 모든 함수가 바뀌어요.

## 데이터베이스 규칙

- 모든 테이블에 RLS를 켜요.
- 방문자 입력 테이블은 anon과 authenticated에 insert 권한을 주지 않아요. 입력은 방문자 제출 코드를 쓰는 함수로만 들어와요.
- 값 범위와 글자 수는 check 제약으로 막아요. 미래 날짜와 짧은 시간의 대량 제출은 before insert 트리거로 막고, 속도 제한 오류 메시지에는 `too many`를 넣어요.
- authenticated 역할에는 모든 프로젝트의 로그인 사용자가 들어 있어요. bjcp-app 가입자와 GitHub로 로그인한 사람도 여기에 포함돼요. 그래서 쓰기 정책과 비공개 읽기 정책은 프로젝트의 관리자 목록을 확인해야 해요.
  - beer는 `beer_admins`(GitHub 숫자 ID)와 SQL 함수 `beer_is_admin()`로 확인해요.
  - cocktail은 `cocktail_admins`로 확인해요.
- SQL 정의는 각 프로젝트 저장소에 두고, `supabase db query --linked -f <파일>`나 대시보드 SQL Editor로 적용해요.
- 이 프로젝트에서는 `supabase db push`, `supabase db reset`, `supabase config push`를 쓰지 않아요. 마이그레이션 기록이 프로젝트끼리 섞이고, `config push`는 다른 프로젝트의 Auth 설정을 덮어써요.

## Auth 설정

Auth 설정은 대시보드(Authentication)에서만 바꿔요. 항목을 추가할 때 다른 프로젝트의 값은 지우지 않아요.

| 항목 | 값 |
|---|---|
| Site URL | `https://bjcp-app.vercel.app` (bjcp-app 메일 링크의 기본 주소) |
| Redirect URLs | `https://bjcp-app.vercel.app/**`, `http://localhost:3000/**`, `https://jeff8287.github.io/beer/**` |
| 이메일 로그인 | 켬. 누구나 가입할 수 있고 메일 확인은 없어요 |
| GitHub 로그인 | 켬. OAuth App `jeff8287 projects login`, 콜백 `https://vhpblcsonyygiyinjbzy.supabase.co/auth/v1/callback` |

- 로그인 후 돌아갈 주소(`redirect_to`)가 Redirect URLs에 없으면 Site URL로 가요. 새 사이트에서 로그인을 쓰려면 그 사이트 주소를 먼저 추가해요.
