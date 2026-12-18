import base64
import hashlib
import re
import time

import frappe
from frappe.utils import cstr

LANGS = ("en-IN", "en-US", "hi-IN", "kn-IN", "ta-IN", "te-IN")
VOICES = {
    "en-IN": {"female": "en-IN-NeerjaNeural", "male": "en-IN-PrabhatNeural"},
    "en-US": {"female": "en-US-AriaNeural", "male": "en-US-GuyNeural"},
    "hi-IN": {"female": "hi-IN-SwaraNeural", "male": "hi-IN-MadhurNeural"},
    "kn-IN": {"female": "kn-IN-SapnaNeural", "male": "kn-IN-GaganNeural"},
    "ta-IN": {"female": "ta-IN-PallaviNeural", "male": "ta-IN-ValluvarNeural"},
    "te-IN": {"female": "te-IN-ShrutiNeural", "male": "te-IN-MohanNeural"},
}
# Friendly neural voices sound more natural when they are not rushed.
# Slightly slower + warmer pitch feels more human/expressive.
PROSODY = {
    "female": ("-8%", "+2Hz"),
    "male": ("-6%", "-1Hz"),
}
MAX_TEXT = 700
CACHE_TTL = 1800
RATE_LIMIT = 40


def _s(value, default=""):
    return cstr(value or default).strip()


def _gender(value):
    return "male" if _s(value).lower() == "male" else "female"


def _pick_voice(lang, gender):
    voices = VOICES.get(lang) or VOICES["en-IN"]
    return voices[gender]


def _natural_text(text):
    """Make short, well-punctuated speech so TTS sounds less robotic."""
    text = re.sub(r"\s+", " ", _s(text)).strip()
    if not text:
        return ""
    text = re.sub(r"([!?\u0964])\1+", r"\1", text)
    text = re.sub(r"\s+([,.!?\u0964])", r"\1", text)
    text = re.sub(r"([,.!?\u0964])(?=[^\s])", r"\1 ", text)
    if text[-1] not in ".!?\u0964":
        text += "."
    if len(text) > MAX_TEXT:
        cut = text[:MAX_TEXT]
        ends = list(re.finditer(r"[.!?\u0964]\s+", cut))
        if ends and ends[-1].end() > 200:
            cut = cut[: ends[-1].end()]
        text = cut.strip()
    return text


def _rate_limit():
    ip = "guest"
    try:
        ip = (
            getattr(frappe.local, "request_ip", "")
            or getattr(frappe.request, "environ", {}).get("REMOTE_ADDR", "")
            or "guest"
        )
    except Exception:
        pass
    bucket = "afb_tts_rate:" + str(ip) + ":" + str(int(time.time() // 60))
    count = int(frappe.cache.get_value(bucket) or 0)
    if count >= RATE_LIMIT:
        frappe.throw("Too many voice requests. Please wait a minute.")
    frappe.cache.set_value(bucket, count + 1, expires_in_sec=120)


def _speak(text, voice, gender):
    import edge_tts

    rate, pitch = PROSODY[gender]
    # Edge occasionally closes a websocket before audio; retry once for stability.
    for attempt in range(2):
        try:
            communicate = edge_tts.Communicate(
                text,
                voice,
                rate=rate,
                pitch=pitch,
                volume="+0%",
                boundary="SentenceBoundary",
                connect_timeout=10,
                receive_timeout=30,
            )
            chunks = []
            for item in communicate.stream_sync():
                if item.get("type") == "audio":
                    chunks.append(item.get("data") or b"")
            data = b"".join(chunks)
            if data:
                return data
        except Exception:
            if attempt == 0:
                time.sleep(0.4)
                continue
            raise
    frappe.throw("Voice could not be generated. Please try again.")


@frappe.whitelist(allow_guest=True, methods=["POST"])
def synthesize(text=None, lang=None, gender=None, **kwargs):
    settings = None
    try:
        settings = frappe.get_single("AI Frontend Bot Settings")
    except Exception:
        settings = None
    if settings and not int(settings.get("voice_enabled") or 0):
        return {"ok": False, "error": "Voice is disabled."}
    payload = _natural_text(text)
    if not payload:
        return {"ok": False, "error": "There is nothing to speak."}
    code = _s(lang)
    if code not in LANGS:
        code = _s(settings.get("voice_default_language") if settings else "") or "en-IN"
    if code not in LANGS:
        code = "en-IN"
    gender = _gender(gender or (settings.get("voice_gender") if settings else ""))
    voice = _pick_voice(code, gender)
    rate, pitch = PROSODY[gender]
    digest = hashlib.sha256(
        ("|".join((voice, rate, pitch, payload))).encode("utf-8")
    ).hexdigest()
    cache_key = "afb_tts:" + digest
    cached = frappe.cache.get_value(cache_key)
    if cached:
        return {
            "ok": True,
            "audio": cached,
            "mime": "audio/mpeg",
            "voice": voice,
            "cached": 1,
        }
    _rate_limit()
    encoded = base64.b64encode(_speak(payload, voice, gender)).decode("ascii")
    frappe.cache.set_value(cache_key, encoded, expires_in_sec=CACHE_TTL)
    return {"ok": True, "audio": encoded, "mime": "audio/mpeg", "voice": voice}
