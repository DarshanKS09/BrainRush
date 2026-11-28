"""Paint Mix: catalog registration, stateless sessions, no XP/result rows."""
import uuid

import pytest

from brainrush.db.models import GameResult, GameSession, User, WebappGameState
from brainrush.services.miniapp import (
    CATALOG,
    GAME_TYPE_PAINT_MIX,
    PLAYABLE_GAME_TYPES,
    MiniappGameService,
    _active_view,
)
from tests.test_repositories import FakeResult, RecordingSession


def _user():
    user = User(telegram_id=8801, username="paint", display_name="Paint P")
    user.id = uuid.uuid4()
    return user


def _paint_state(user_id, session_id):
    row = WebappGameState(
        user_id=user_id,
        session_id=session_id,
        game_type=GAME_TYPE_PAINT_MIX,
        difficulty="easy",
        secret=0,
        max_attempts=0,
        guesses=[],
    )
    row.id = uuid.uuid4()
    return row


def _session_row(user_id, status="started"):
    row = GameSession(user_id=user_id, game_type=GAME_TYPE_PAINT_MIX, status=status)
    row.id = uuid.uuid4()
    return row


def test_paint_mix_catalog_entry_is_playable():
    entry = next(e for e in CATALOG if e["id"] == "paint_mix")
    assert entry["title"] == "Paint Mix"
    assert entry["playable"] is True
    assert entry["difficulties"] == []
    assert "paint" in entry["description"].lower()
    assert GAME_TYPE_PAINT_MIX in PLAYABLE_GAME_TYPES


async def test_start_creates_stateless_session_without_secret_or_difficulty():
    user = _user()
    session = RecordingSession(script=[
        FakeResult(rowcount=0),  # expire sweep: nothing stale
        user,
        FakeResult(rows=[]),  # no active states
    ])
    svc = MiniappGameService(session)

    # Paint Mix ignores difficulty: it has no difficulty tiers.
    view = await svc.start_game(
        user_id=user.id, difficulty="not-a-difficulty", game_type=GAME_TYPE_PAINT_MIX
    )

    assert view["game_type"] == GAME_TYPE_PAINT_MIX
    assert view["session_id"]
    assert view["status"] == "started" and view["finished"] is False
    assert view["attempts_left"] == 0
    assert "secret" not in view
    assert view["result"] is None
    assert session.commits == 0
    # Exactly one session row + one webapp state row; never a result/XP row.
    assert len(session.added) == 2
    assert not any(isinstance(row, GameResult) for row in session.added)
    state_rows = [row for row in session.added if isinstance(row, WebappGameState)]
    assert len(state_rows) == 1
    assert state_rows[0].game_type == GAME_TYPE_PAINT_MIX
    assert state_rows[0].max_attempts == 0


async def test_get_state_returns_paint_view_and_never_guessing_state():
    user = _user()
    sid = uuid.uuid4()
    state = _paint_state(user.id, sid)
    session = RecordingSession(script=[FakeResult(rows=[state])])
    svc = MiniappGameService(session)

    view = await svc.get_state(session_id=sid, user_id=user.id)

    assert view["game_type"] == GAME_TYPE_PAINT_MIX
    assert view["session_id"] == str(sid)
    assert view["finished"] is False
    assert "secret" not in view
    assert view["guesses"] == []


async def test_cancel_abandons_without_result():
    user = _user()
    sid = uuid.uuid4()
    state = _paint_state(user.id, sid)
    started = _session_row(user.id)
    done = _session_row(user.id, status="abandoned")
    session = RecordingSession(script=[
        FakeResult(rows=[state]),  # locked state
        started,  # abandon: get
        FakeResult(rowcount=1),  # abandon: update
        done,  # abandon: re-get
    ])
    svc = MiniappGameService(session)

    view = await svc.cancel(session_id=sid, user_id=user.id)

    assert view == {"session_id": str(sid), "status": "abandoned"}
    assert len(session.deleted) == 1
    assert not any(isinstance(row, GameResult) for row in session.added)


def test_paint_mix_is_not_advertised_for_resume():
    user = _user()
    sid = uuid.uuid4()
    assert _active_view(_paint_state(user.id, sid), service=None) is None
