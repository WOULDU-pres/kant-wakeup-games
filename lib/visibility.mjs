// 첫 화면(/)에 보일 게임과 관리자 인증.
// 관리자가 /admin에서 켜고 끈 값이 있으면 그 값을 쓰고, 저장된 값이 없으면 날짜표(한국 시간)에서 그날 게임만 켠다.
// 저장 위치: .data/visibility.json. Render 무료 서버는 잠들었다 깨면 파일이 지워지므로 그때는 날짜표로 돌아간다.
// 비밀번호는 환경 변수 ADMIN_PASSWORD에만 둔다(저장소가 공개라서 코드에 쓰지 않는다). 없으면 관리자 기능이 꺼진다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SCHEDULE = { tap: '2026-12-02', beat: '2026-12-03', react: '2026-12-04' };

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

export function makeVisibility(root) {
  const file = path.join(root, '.data', 'visibility.json');
  let saved = null;   // { on: { [id]: bool }, at }
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { saved = null; }

  return {
    // { [id]: bool } for every game id given
    state(ids) {
      const d = today();
      return Object.fromEntries(ids.map(id => [id, saved && id in saved.on ? !!saved.on[id] : SCHEDULE[id] === d]));
    },
    source() { return saved ? 'manual' : 'schedule'; },
    savedAt() { return saved ? saved.at : null; },
    set(on) {
      saved = { on: Object.fromEntries(Object.entries(on).map(([k, v]) => [k, !!v])), at: new Date().toISOString() };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(saved));
    },
    clear() { saved = null; try { fs.rmSync(file); } catch {} },
  };
}

// 비밀번호 확인과 틀린 횟수 제한. 같은 주소에서 10분 안에 5번 틀리면 그 주소를 10분 동안 막는다.
// 주소 헤더는 꾸밀 수 있으므로, 모든 주소를 합쳐 10분 안에 30번 틀리면 10분 동안 모두 막는다(6자리 숫자를 다 넣어 보는 데 몇 달이 걸린다).
export function makeAuth(password) {
  const want = password ? crypto.createHash('sha256').update(String(password)).digest() : null;
  const fails = new Map();   // ip → { n, until, first }
  const WINDOW = 10 * 60 * 1000, MAX = 5, MAX_ALL = 30;
  let all = [], allUntil = 0;   // times of recent wrong tries from anywhere
  return {
    enabled: !!want,
    // → 'ok' | 'none' | 'bad' | 'locked' | 'off'
    check(ip, given) {
      if (!want) return 'off';
      if (!given) return 'none';   // no password sent (the admin page's first load): not counted as a wrong try
      const now = Date.now();
      const f = fails.get(ip);
      if ((f && f.until > now) || allUntil > now) return 'locked';
      const got = crypto.createHash('sha256').update(String(given || '')).digest();
      if (crypto.timingSafeEqual(got, want)) { fails.delete(ip); return 'ok'; }
      all = all.filter(t => now - t < WINDOW); all.push(now);
      if (all.length >= MAX_ALL) { allUntil = now + WINDOW; all = []; }
      const cur = f && now - f.first < WINDOW ? f : { n: 0, until: 0, first: now };
      cur.n += 1;
      if (cur.n >= MAX) { cur.until = now + WINDOW; cur.n = 0; cur.first = now; }
      fails.set(ip, cur);
      return cur.until > now || allUntil > now ? 'locked' : 'bad';
    },
  };
}
