"""Test both learning spaces together, using temporary DBs and no external services."""
import json
import time
import uuid

import httpx
import pytest
from fastapi.testclient import TestClient

from backend import course, curriculum, deepseek, main
from backend.course_catalog import chapter


ROOM = 19
SESSION = '7' * 32
COURSE = {'view': 'course', 'room': ROOM, 'chapter': 6}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(main, 'DB_PATH', tmp_path/'personal.sqlite')
    monkeypatch.setattr(course, 'DB', tmp_path/'classes.sqlite')
    monkeypatch.setenv('AI_ENABLED', '0')
    monkeypatch.setenv('AI_MODEL', 'deepseek-flash')
    monkeypatch.setenv('AI_BASE_URL', deepseek.BASE_URL)
    monkeypatch.setenv('AI_API_KEY', 'fixture-secret')
    with course.database(True) as c:
        for i, role in [(1, 'teacher'), (2, 'student'), (3, 'student')]:
            c.execute('INSERT INTO users VALUES(?,?,?,?,?,?)',
                      (i, f'private-login-{i}', f'private-name-{i}', role, bytes([i]), b''))
            c.execute('INSERT INTO sessions VALUES(?,?,?)',
                      (course.fingerprint(f'token-{i}'), i, time.time()+3600))
        c.execute('INSERT INTO rooms(id,name,owner,code) VALUES(?,?,1,?)',
                  (ROOM, 'private-room', 'private-code'))
        c.execute('INSERT INTO members VALUES(?,2)', (ROOM,))
        c.execute('INSERT INTO plans(room,ch,published,task) VALUES(?,6,1,?)',
                  (ROOM, 'private-task'))
    with TestClient(main.app) as api:
        api.cookies.set(course.COOKIE, 'token-2')
        yield api


def ask(client, question='我该怎样安排实验？', status=200, **options):
    body = {'id': uuid.uuid4().hex, 'session_id': SESSION, 'question': question, **options}
    reply = client.post('/pet/ask', json=body)
    assert reply.status_code == status, reply.text
    return reply.json()


def test_restore_across_spaces_and_isolate_threads(client):
    first = ask(client, '从哪里开始？')
    assert first['mode'] == 'rules'
    for action in ('open', 'read'):
        assert client.post('/study/lessons/ml-intro/'+action).is_success
    assert client.post('/study/lessons/ml-intro/answer',
                       json={'id': uuid.uuid4().hex, 'choice': curriculum.BY_ID['ml-intro']['_answer']}).is_success
    guided = ask(client, context=COURSE, guidance_only=True)
    assert '1/18' in guided['answer'] and '第 6 章' in guided['answer']
    assert '未调用在线模型' in guided['notice']
    course_link, lesson_link = guided['actions']
    assert course_link['room'] == ROOM and course_link['id'] == '6'
    assert lesson_link['type'] == 'lesson' and lesson_link['id'] in curriculum.BY_ID
    with course.database(True) as c:
        c.execute("INSERT INTO work VALUES(?,6,2,0,'private-note',0,1,?)", (ROOM, int(time.time())))
    returned = ask(client, '上次学到哪里了？')
    assert '1/1' in returned['answer'] and '离堂题需要复习' in returned['answer']
    assert client.get('/pet/sessions/'+SESSION).json() == [first, guided, returned]
    client.cookies.set(course.COOKIE, 'token-3')
    assert client.get('/pet/sessions/'+SESSION).json() == []
    ask(client, context=COURSE, status=403)
    assert '0/18' in ask(client, guidance_only=True, save_history=False)['answer']
    assert client.get('/pet/sessions').json() == []
    client.cookies.clear()
    ask(client, guidance_only=True, status=401)
    ask(client, share_portfolio=True, status=401)


def test_consent_does_not_forward_identity_history_or_course_answers(client, monkeypatch):
    ask(client, 'private-history')
    with course.database(True) as c:
        c.execute("INSERT INTO work VALUES(?,6,2,0,'private-note',NULL,1,?)", (ROOM, int(time.time())))
        c.execute("INSERT INTO reviews(room,ch,uid,rating,comment) VALUES(?,6,2,'基本达成','private-comment')", (ROOM,))
    calls = []

    class Fake:
        def __init__(self, **kw): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kw):
            calls.append(json.loads(kw['json']['messages'][1]['content']))
            return httpx.Response(200, json={'choices': [{'message': {'content': '请先说明你的实验目标。'}}]})

    monkeypatch.setattr(httpx, 'AsyncClient', Fake)
    monkeypatch.setenv('AI_ENABLED', '1')
    local = ask(client, context=COURSE, guidance_only=True)
    assert local['mode'] == 'rules' and not calls
    for prompt, ctx in [('离堂题选哪个？', COURSE), (chapter(6)['question'], {'view': 'start'}),
                        (curriculum.BY_ID['ml-intro']['quiz']['question'], COURSE)]:
        assert ask(client, prompt, context=ctx, share_portfolio=True)['mode'] == 'guided'
    assert not calls
    ask(client, context=COURSE)
    assert calls[-1]['context'] == {'page': '未共享当前页面'}
    ask(client, context=COURSE, share_portfolio=True, share_context=True)
    payload = calls[-1]
    assert payload['context']['course']['first_answer_submitted']
    assert payload['context']['portfolio']['totals']['published'] == 1
    area, = payload['context']['portfolio']['areas']
    assert area['title']=='树模型与集成' and area['published']==1
    assert not payload['history']
    wire = json.dumps(payload, ensure_ascii=False)
    for forbidden in ['private-', 'fixture-secret', 'href', 'room', 'recent', 'correct', 'vote', 'comment',
                      chapter(6)['options'][2], chapter(6)['question']]:
        assert forbidden not in wire
    ask(client, '怎么进一步验证？')
    assert 'portfolio' not in calls[-1]['context'] and not calls[-1]['history']
