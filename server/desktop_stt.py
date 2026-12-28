"""Optional FastAPI router for the existing REMI voice service. No agent or chat routes."""
import asyncio, hmac, io, os, re, time, wave
from collections import deque
import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import JSONResponse

router = APIRouter()
MODEL = 'gpt-4o-transcribe'
LIMIT = 44 + 16000 * 2 * 120
calls = deque()
active = asyncio.Semaphore(2)


def authorize(req):
    expected = os.environ.get('PLANE_STT_DEVICE', '')
    provided = req.headers.get('x-plane-device', '')
    if not re.fullmatch(r'pd_[A-Za-z0-9_-]{43}', expected) or not hmac.compare_digest(provided.encode(), expected.encode()):
        raise HTTPException(401)
    if not os.environ.get('OPENAI_APIKEY'):
        raise HTTPException(503)


@router.get('/desktop/v1/ready')
async def ready(req: Request):
    authorize(req)
    return JSONResponse({'model': MODEL}, headers={'Cache-Control': 'no-store'})


@router.post('/desktop/v1/transcribe')
async def transcribe(req: Request):
    authorize(req)
    if req.headers.get('content-type') != 'audio/wav':
        raise HTTPException(415)
    now = time.monotonic()
    while calls and calls[0] < now - 3600:
        calls.popleft()
    if active.locked() or len(calls) >= 60 or sum(t > now-60 for t in calls) >= 8:
        raise HTTPException(429, headers={'Retry-After': '60'})
    calls.append(now)
    async with active:
        data = bytearray()
        async for part in req.stream():
            if len(data)+len(part) > LIMIT:
                raise HTTPException(413)
            data.extend(part)
        try:
            with wave.open(io.BytesIO(data), 'rb') as w:
                if (w.getframerate(), w.getsampwidth(), w.getnchannels()) != (16000, 2, 1) or not 3200 <= w.getnframes() <= 1920000:
                    raise HTTPException(422)
                frames = w.readframes(w.getnframes())
                if len(frames) != w.getnframes()*2 or len(data)!=len(frames)+44:
                    raise HTTPException(422)
        except (wave.Error, EOFError, ValueError):
            raise HTTPException(422) from None
        try:
            async with httpx.AsyncClient(timeout=50, follow_redirects=False, trust_env=False) as client:
                r = await client.post('https://api.openai.com/v1/audio/transcriptions',
                    headers={'Authorization': 'Bearer '+os.environ['OPENAI_APIKEY']},
                    files={'file': ('dictado.wav', bytes(data), 'audio/wav')},
                    data={'model': MODEL,'language': 'es','response_format':'json'})
                if r.status_code != 200:
                    raise HTTPException(429 if r.status_code==429 else 502)
                text = r.json().get('text')
                if not isinstance(text,str) or len(text)>12000:
                    raise HTTPException(502)
                return JSONResponse({'text':text.strip()},headers={'Cache-Control':'no-store'})
        except (httpx.HTTPError,ValueError,TypeError):
            raise HTTPException(502) from None
        finally:
            data.clear()
