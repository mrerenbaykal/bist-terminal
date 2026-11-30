"""AI sağlayıcıları: Claude, OpenAI, Google Gemini ve Ollama (yerel).

Her sağlayıcının akışı aynı iki olaya çevrilir:
  ("text", metin)                      yazıldıkça
  ("end", {reason, input, output, model})   bir kez, en sonda
reason: ok | length (uzunluk sınırı) | refusal (reddetti). Bağlantı sonuç gelmeden biterse AiError verilir.

- Bir sağlayıcının anahtarı yalnızca kendi adresine gider; adresler kodda sabittir. Hata olursa başka
  sağlayıcıya geçilmez: verinin nereye gideceğini ve hangi hesabın ücretleneceğini kullanıcı seçer.
- Ollama yalnızca bu bilgisayardaki (127.0.0.1) yerel modellerle kullanılır; bulut modelleri reddedilir.
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from typing import Any

MAX_TOKENS = 16000  # kısa bir yorum için bol; kullanıcının faturasına üst sınır koyar (düşünme dahil)
MAX_CHARS = 20000  # belirtilen uzunluk 350-500 kelime; sapıtan bir model sonsuza kadar yazmasın
OPENAI_URL = "https://api.openai.com/v1"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
OLLAMA_URL = "http://127.0.0.1:11434"
OLLAMA_CONTEXT = 16384  # varsayılan bağlam küçükse verinin bir kısmı sessizce kesilirdi
OLLAMA_OUTPUT = 4096

PROVIDERS: dict[str, dict[str, Any]] = {
    "claude": {"name": "Claude", "company": "Anthropic", "needs_key": True},
    "openai": {"name": "OpenAI", "company": "OpenAI", "needs_key": True},
    "gemini": {"name": "Gemini", "company": "Google", "needs_key": True},
    "ollama": {"name": "Ollama", "company": None, "needs_key": False},
}
CLAUDE_MODELS = [("claude-opus-5-5", "Claude Opus 5.5"), ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
                 ("claude-haiku-5-5", "Claude Haiku 5.5")]
# $ / 1 milyon token (girdi, çıktı), yalnızca yaklaşık maliyet için. Diğer sağlayıcıların modelleri ve fiyatları
# sık değiştiğinden onlarda maliyet tahmin edilmez, token sayısı gösterilir.
CLAUDE_PRICES = {"claude-opus-5-5": (4.0, 20.0), "claude-sonnet-5-5": (2.0, 10.0), "claude-haiku-5-5": (0.1, 0.5)}

# Model listesinde metin yorumu yazamayanlar gösterilmez
_NOT_TEXT = re.compile(r"embed|whisper|tts|audio|speech|voice|realtime|live|transcri|translat|moderation|image|imagen|"
                       r"dall-e|sora|veo|video|lyria|music|robotics|computer-use|aqa|davinci|babbage", re.I)


class AiError(RuntimeError):
    """Kullanıcıya olduğu gibi gösterilebilen hata (anahtar ya da sunucu yanıtı içermez)."""


def provider_name(provider: str) -> str:
    return PROVIDERS[provider]["name"]


def cost(model: str, inp: int | None, out: int | None) -> float | None:
    price = CLAUDE_PRICES.get(model)
    return (inp * price[0] + out * price[1]) / 1e6 if price and inp is not None and out is not None else None


# --------------------------------------------------------------------------
# Hatalar
# --------------------------------------------------------------------------
def explain_error(e: Exception, provider: str = "claude") -> str:
    """SDK hatasını kısa Türkçe metne çevirir (özelden genele). Sunucunun ham mesajı gösterilmez."""
    if isinstance(e, AiError):
        return str(e)
    name = provider_name(provider)
    if provider == "ollama":
        import httpx

        if isinstance(e, httpx.ConnectError):
            return "Ollama'ya ulaşılamadı. Ollama'nın kurulu ve açık olduğunu kontrol et"
        if isinstance(e, httpx.TimeoutException):
            return "Ollama zamanında yanıt vermedi. Daha küçük bir model deneyebilirsin"
        if isinstance(e, httpx.HTTPStatusError) and e.response.status_code == 404:
            return "Seçilen model Ollama'da bulunamadı"
        if isinstance(e, httpx.HTTPError):
            return "Ollama isteği tamamlayamadı"
        return "Yorum oluşturulurken beklenmeyen bir hata oldu"

    if provider == "claude":
        import anthropic as sdk
    else:
        import openai as sdk
    text = str(getattr(e, "message", "")).lower()
    code = str(getattr(e, "code", "") or "").lower()
    if isinstance(e, sdk.AuthenticationError):
        return "API anahtarı geçersiz ya da iptal edilmiş"
    if isinstance(e, sdk.PermissionDeniedError):
        return "Bu API anahtarının gerekli izni yok ya da hizmet bölgende kullanılamıyor"
    if isinstance(e, sdk.NotFoundError):
        return "Seçilen modele bu anahtarla erişilemiyor, başka bir model seç"
    if isinstance(e, sdk.RateLimitError):
        if "insufficient_quota" in (code, text) or "insufficient_quota" in text:
            return f"{name} API hesabında yeterli bakiye ya da kullanım hakkı yok"
        return f"{name} kullanım sınırına ulaşıldı, biraz sonra yeniden dene"
    if isinstance(e, sdk.APITimeoutError):
        return f"{name} zamanında yanıt vermedi, yeniden dene"
    if isinstance(e, sdk.APIConnectionError):
        return f"{name} hizmetine bağlanılamadı, internet bağlantını kontrol et"
    if isinstance(e, sdk.APIStatusError):
        if e.status_code >= 500:
            return f"{name} şu an yoğun ya da kullanılamıyor, biraz sonra yeniden dene"
        if e.status_code == 402 or "credit balance" in text:
            return f"{name} API hesabında yeterli bakiye yok"
        if e.status_code == 400 and provider == "gemini" and "api key" in text:
            return "API anahtarı geçersiz ya da iptal edilmiş"
        return f"İstek kabul edilmedi (hata {e.status_code}). Başka bir model seçmeyi dene"
    return "Yorum oluşturulurken beklenmeyen bir hata oldu"


# --------------------------------------------------------------------------
# Anahtar doğrulama ve model listesi
# --------------------------------------------------------------------------
def _base_url(provider: str) -> str:
    return OPENAI_URL if provider == "openai" else GEMINI_URL


def _compatible_models(provider: str, key: str) -> list[dict[str, str]]:
    import openai

    with openai.OpenAI(api_key=key, base_url=_base_url(provider), timeout=20, max_retries=1) as client:
        ids = [m.id for m in client.models.list()]
    models = [{"id": i, "name": i.removeprefix("models/")} for i in ids if not _NOT_TEXT.search(i)]
    return sorted(models, key=lambda m: m["name"], reverse=True)


def _local_ollama_models() -> list[dict[str, str]]:
    import httpx

    # trust_env=False: sistemde vekil sunucu tanımlı olsa bile yerel istek bilgisayardan çıkmasın
    with httpx.Client(timeout=5, trust_env=False) as client:
        r = client.get(f"{OLLAMA_URL}/api/tags")
        r.raise_for_status()
        rows = r.json().get("models") or []
    out = []
    for m in rows:
        name = str(m.get("name") or m.get("model") or "")
        remote = m.get("remote_model") or m.get("remote_host") or name.lower().endswith("cloud")
        if name and not remote and not _NOT_TEXT.search(name):
            out.append({"id": name, "name": name})
    return out


def check_key(provider: str, key: str) -> None:
    """Anahtarı, metin üretmeyen (ücretsiz) bir istekle doğrular; sorun varsa SDK hatası verir."""
    if provider == "claude":
        import anthropic

        with anthropic.Anthropic(api_key=key, timeout=20, max_retries=1) as client:
            client.models.retrieve(CLAUDE_MODELS[0][0])
    else:
        _compatible_models(provider, key)


def list_models(provider: str, key: str | None) -> list[dict[str, str]]:
    if provider == "claude":
        return [{"id": i, "name": n} for i, n in CLAUDE_MODELS]
    if provider == "ollama":
        return _local_ollama_models()
    return _compatible_models(provider, key or "")


# --------------------------------------------------------------------------
# Akışlar
# --------------------------------------------------------------------------
Event = tuple[str, Any]


def _end(reason: str, model: str, inp: int | None = None, out: int | None = None) -> Event:
    return "end", {"reason": reason, "model": model, "input": inp, "output": out}


async def _claude(model: str, key: str, system: str, message: str) -> AsyncIterator[Event]:
    import anthropic

    if model not in dict(CLAUDE_MODELS):
        raise AiError("Bu Claude modeli desteklenmiyor")
    # Güvenlik filtresi isteği yanlışlıkla reddederse Anthropic uygun başka bir Claude modeliyle yeniden dener.
    # Haiku 5.5 bu özelliği desteklemez.
    fallback: dict[str, Any] = {} if model == "claude-haiku-5-5" else {
        "betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
    async with anthropic.AsyncAnthropic(api_key=key, timeout=180, max_retries=2) as client:
        async with client.beta.messages.stream(
            model=model,
            max_tokens=MAX_TOKENS,
            thinking={"type": "adaptive"},
            output_config={"effort": "medium"},
            system=system,
            messages=[{"role": "user", "content": message}],
            **fallback,
        ) as stream:
            async for text in stream.text_stream:
                yield "text", text
            msg = await stream.get_final_message()
    reason = {"refusal": "refusal", "max_tokens": "length"}.get(msg.stop_reason or "", "ok")
    yield _end(reason, msg.model, msg.usage.input_tokens, msg.usage.output_tokens)


async def _openai(model: str, key: str, system: str, message: str) -> AsyncIterator[Event]:
    import openai

    async with openai.AsyncOpenAI(api_key=key, base_url=OPENAI_URL, timeout=180, max_retries=2) as client:
        stream = await client.responses.create(
            model=model,
            instructions=system,
            input=message,
            max_output_tokens=MAX_TOKENS,
            store=False,  # Responses API yanıtları varsayılan olarak saklar
            stream=True,
        )
        async with stream:
            async for ev in stream:
                if ev.type == "response.output_text.delta":
                    yield "text", ev.delta
                elif ev.type == "response.refusal.delta":
                    yield _end("refusal", model)
                    return
                elif ev.type in ("response.completed", "response.incomplete"):
                    r = ev.response
                    reason = "ok"
                    if ev.type == "response.incomplete":
                        why = r.incomplete_details.reason if r.incomplete_details else None
                        reason = "refusal" if why == "content_filter" else "length"
                    usage = r.usage
                    yield _end(reason, str(r.model), usage.input_tokens if usage else None, usage.output_tokens if usage else None)
                    return
                elif ev.type in ("response.failed", "error"):
                    raise AiError("OpenAI yorumu tamamlayamadı, yeniden dene")


async def _gemini(model: str, key: str, system: str, message: str) -> AsyncIterator[Event]:
    import openai

    reason, usage = None, None
    async with openai.AsyncOpenAI(api_key=key, base_url=GEMINI_URL, timeout=180, max_retries=2) as client:
        # Gemini'nin OpenAI uyumlu belgesinde çıktı sınırı parametresi tanımlı değil; metin MAX_CHARS ile sınırlanır
        stream = await client.chat.completions.create(
            model=model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": message}],
            stream=True,
            stream_options={"include_usage": True},
        )
        async with stream:
            async for chunk in stream:
                usage = chunk.usage or usage
                for choice in chunk.choices[:1]:
                    if choice.delta and choice.delta.content:
                        yield "text", choice.delta.content
                    reason = choice.finish_reason or reason
    if reason:
        mapped = {"length": "length", "content_filter": "refusal"}.get(reason, "ok")
        yield _end(mapped, model, usage.prompt_tokens if usage else None, usage.completion_tokens if usage else None)


async def _ollama(model: str, key: str, system: str, message: str) -> AsyncIterator[Event]:
    import httpx
    from starlette.concurrency import run_in_threadpool

    # Listede gizlemek yetmez: bulut modeli adıyla istek gelse bile veri bilgisayardan çıkmasın
    if model not in {m["id"] for m in await run_in_threadpool(_local_ollama_models)}:
        raise AiError("Bu model bilgisayarında yerel olarak yüklü değil. Ollama'nın bulut modelleri kullanılmaz")
    body = {"model": model, "stream": True,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": message}],
            "options": {"num_ctx": OLLAMA_CONTEXT, "num_predict": OLLAMA_OUTPUT}}
    # İlk yanıttan önce model belleğe yüklenir; yavaş bilgisayarda dakikalar sürebilir
    async with httpx.AsyncClient(timeout=httpx.Timeout(600, connect=5), trust_env=False) as client:
        async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=body) as r:
            r.raise_for_status()
            async for line in r.aiter_lines():
                if not line.strip():
                    continue
                d = json.loads(line)
                if d.get("error"):
                    raise AiError("Ollama modeli çalıştıramadı. Bilgisayarın belleği yetmiyorsa daha küçük bir model dene")
                text = (d.get("message") or {}).get("content")
                if text:
                    yield "text", text
                if d.get("done"):
                    yield _end("length" if d.get("done_reason") == "length" else "ok", model,
                               d.get("prompt_eval_count"), d.get("eval_count"))
                    return


_STREAMS = {"claude": _claude, "openai": _openai, "gemini": _gemini, "ollama": _ollama}


async def stream(provider: str, model: str, key: str, system: str, message: str) -> AsyncIterator[Event]:
    """Ortak akış. İptal edilirse ya da metin sınırı aşılırsa sağlayıcıyla bağlantı hemen kapatılır."""
    source = _STREAMS[provider](model, key, system, message)
    size = 0
    try:
        async for kind, value in source:
            if kind == "end":
                if value["reason"] == "ok" and not size:
                    raise AiError("Model boş yanıt verdi. Başka bir model seçmeyi dene")
                yield kind, value
                return
            size += len(value)
            yield kind, value
            if size >= MAX_CHARS:
                yield _end("length", model)
                return
        raise AiError("Bağlantı yarıda kesildi, yorum tamamlanamadı")
    finally:
        await source.aclose()
