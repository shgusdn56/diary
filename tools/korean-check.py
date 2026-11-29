#!/usr/bin/env python3
# Claude Code 'Stop' 훅: 마지막 대답이 영어로 쓰였으면 멈추지 못하게 하고 한국어로 다시 쓰게 해요.
#  - 코드 블록·`코드`·주소·파일 경로는 빼고, 남은 글에서 한글이 영어 글자보다 훨씬 적으면 '영어 대답'으로 봐요
#  - 다시 쓰게 한 직후(stop_hook_active)에는 한 번 더 막지 않아요(끝없이 도는 것 방지)
import json, re, sys
try:
    inp = json.load(sys.stdin)
except Exception:
    sys.exit(0)
if inp.get('stop_hook_active'):
    sys.exit(0)
path = inp.get('transcript_path') or ''
text = inp.get('last_assistant_message') or ''
if not text and path:
    try:
        last = ''
        with open(path, encoding='utf-8') as f:
            for line in f:
                try:
                    o = json.loads(line)
                except Exception:
                    continue
                m = o.get('message') or {}
                if o.get('type') == 'assistant' and m.get('role') == 'assistant':
                    parts = [c.get('text', '') for c in (m.get('content') or []) if isinstance(c, dict) and c.get('type') == 'text']
                    if any(p.strip() for p in parts):
                        last = '\n'.join(parts)
        text = last
    except Exception:
        sys.exit(0)
t = re.sub(r'```.*?```', ' ', text, flags=re.S)
t = re.sub(r'`[^`]*`', ' ', t)
t = re.sub(r'https?://\S+|\S+\.(?:js|html|png|pdf|json|md|py|sh|yml|apk)\b|\S*/\S*', ' ', t)
hangul = len(re.findall(r'[가-힣]', t))
latin = len(re.findall(r'[A-Za-z]', t))
if latin >= 80 and hangul < latin * 0.5:
    print(json.dumps({'decision': 'block', 'reason': '방금 대답이 영어로 쓰였어요. 이 프로젝트에서는 사용자에게 하는 모든 말을 한국어로 해야 해요(CLAUDE.md). 같은 내용을 한국어로 다시 써서 대답해 주세요.'}, ensure_ascii=False))
sys.exit(0)
