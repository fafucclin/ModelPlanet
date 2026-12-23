"""Real session cookies and worker threads, with disposable stores and no online AI."""
from contextlib import ExitStack
import secrets
import time
import pytest
from fastapi.testclient import TestClient
from backend import main,course,account_scope,learning_archive,planet_api
from test_planet_engine import spec_for

WRITE={'X-Course-Action':'1'}
ARCHIVE={'X-ModelPlanet-Archive':'1'}
LAN={'X-Course-Access':'student'}
LESSON='/study/lessons/ml-intro/'


def post(client, path, payload=None, headers=WRITE):
    r=client.post(path,json=payload or {},headers=headers)
    assert r.status_code==200, (path,r.text[:160])
    return r.json()


@pytest.fixture
def spaces(monkeypatch,tmp_path):
    monkeypatch.setattr(main,'DB_PATH',tmp_path/'work.sqlite')
    monkeypatch.setattr(course,'DB',tmp_path/'course.sqlite')
    monkeypatch.setattr(learning_archive,'ARCHIVE_DIR',tmp_path/'archives')
    monkeypatch.setattr(planet_api,'ARTIFACTS',tmp_path/'cache')
    password=secrets.token_urlsafe(24)
    with ExitStack() as stack:
        guest,teacher,a,b=[stack.enter_context(TestClient(main.app)) for _ in range(4)]
        post(teacher,'/course/auth',dict(mode='setup',name='教师',login='owner',password=password))
        uid=teacher.get('/course/session').json()['user']['id']
        room=post(teacher,'/course/control',dict(action='create',text='实验班',uid=uid))['room']
        post(teacher,'/course/control',dict(action='publish',ch=6,room=room,uid=uid))
        code=teacher.get('/course/board').json()['code']
        for person,login in ((a,'alice'),(b,'bravo')):
            person.headers.update(LAN)
            post(person,'/course/auth',dict(mode='register',name=login,login=login,password=password,code=code))
        yield guest,teacher,a,b,room,password


def test_scope_expiry_logout_legacy_upgrade_and_stale_writes(spaces):
    guest,t,a,b,room,pwd=spaces
    assert guest.get('/study/overview',headers=LAN).status_code==401
    assert t.get('/course/portfolio',headers=LAN).status_code==403
    assert t.get('/study/overview',headers=LAN).status_code==401
    assert a.get('/workspace/settings').status_code==403
    who=a.get('/course/session').json()['user']
    expected={'X-Learner-Scope':who['scope']}
    assert b.post(LESSON+'open',json={},headers=expected).status_code==409
    assert guest.post(LESSON+'open',json={},headers=expected).status_code==409
    token=a.cookies.get(course.COOKIE)
    a.cookies.clear()
    a.cookies.set('classroom',token,path='/course')
    assert a.get('/course/session').json()['user']==who
    assert a.cookies.get(course.COOKIE)==token
    post(a,LESSON+'open',headers=expected)
    post(a,'/course/logout')
    assert not a.get('/course/session').json()['user']
    assert a.get('/study/overview').status_code==401
    post(a,'/course/auth',dict(mode='login',login='alice',password=pwd))
    resumed=a.get('/course/session').json()['user']
    assert resumed['scope']==who['scope'] and resumed['id']==who['id']
    assert resumed['expires']>=who['expires']
    assert a.get('/course/portfolio').json()['timelineTotal']==1
    with course.database(True) as c:
        c.execute('UPDATE sessions SET expires=1 WHERE uid=?',(who['id'],))
    assert a.get('/study/overview').status_code==401
    assert guest.get('/study/overview').json()['progress']=={}


def test_personal_backup_is_separate_from_classwork_and_anonymous_history(spaces):
    guest,teacher,a,b,room,_=spaces
    post(guest,LESSON+'open')
    original=post(guest,'/learning-archive/export',headers=ARCHIVE)
    uid=a.get('/course/session').json()['user']['id']
    assert not a.get('/course/portfolio').json()['timeline']
    post(a,'/course/work',dict(uid=uid,room=room,ch=6,revision=0,vote=1,note='自己的笔记'))
    assert post(a,'/learning-archive/preview',{'archive':original},ARCHIVE)['summary']['lessons_started']==1
    post(a,'/learning-archive/import',dict(confirmed=True,archive=original),ARCHIVE)
    assert a.get('/course/portfolio').json()['timelineCounts']['教材']==1
    post(a,'/learning-archive/reset',dict(confirmed=True,scope='all'),ARCHIVE)
    assert not b.get('/learning-archive/status').json()['has_previous']
    assert b.post('/learning-archive/undo',json={'confirmed':True},headers=ARCHIVE).status_code==404
    assert a.get('/course/portfolio').json()['timelineCounts']['课堂']==1
    post(a,'/learning-archive/undo',dict(confirmed=True),ARCHIVE)
    assert a.get('/course/portfolio').json()['timelineCounts']['教材']==1
    assert 'ml-intro' in guest.get('/study/overview').json()['progress']
    assert b.get('/course/portfolio').json()['timelineTotal']==0
    with account_scope.for_user(uid):
        gate=learning_archive.current_gate()
        with gate.reserve(main.connect):
            assert a.post(LESSON+'read',json={}).status_code==409
            post(b,LESSON+'open')


def test_concurrent_model_training_uses_owners_store(spaces):
    guest,teacher,a,b,_,_=spaces
    # Same seed, session ID and model on both accounts, separate models and run lists.
    payload=dict(spec=spec_for().model_dump())
    ids=[post(p,'/lab/runs',payload)['id'] for p in (a,b)]
    assert ids[0]!=ids[1]
    for p,other,key in ((a,b,ids[0]),(b,a,ids[1])):
        path='/lab/runs/'+key
        assert other.get(path).status_code==404
        assert other.post(path+'/cancel',json={}).status_code==404
        end=time.monotonic()+60
        while time.monotonic()<end:
            state=p.get(path).json()
            if state['state'] not in ('running','queued'):
                break
            time.sleep(.1)
        assert state['state']=='completed',state.get('error')
        assert p.get('/course/portfolio').json()['totals']['experiments']==1
        scope=p.get('/course/session').json()['user']['scope']
        assert (planet_api.ARTIFACTS/'accounts'/scope/(key+'.joblib')).is_file()
    assert not guest.get('/lab/runs').json()
    assert not teacher.get('/lab/runs').json()
