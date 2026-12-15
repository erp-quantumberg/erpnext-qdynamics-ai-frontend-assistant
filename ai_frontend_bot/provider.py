import json
import base64
import io
import time
import requests


class ProviderError(Exception):
    pass


def _s(value, default=''):
    if value is None:
        return default
    if isinstance(value, str):
        return value
    try:
        return str(value)
    except Exception:
        return default


TOOLS_UNSUPPORTED = 'This provider or model does not support tools. Choose another model.'

PROVIDERS = {
    'Anthropic': {
        'kind': 'anthropic',
        'base_url': 'https://api.anthropic.com/v1',
        'key_required': True,
        'note': 'Anthropic API',
    },
    'OpenAI': {
        'kind': 'openai_style',
        'base_url': 'https://api.openai.com/v1',
        'key_required': True,
        'note': 'OpenAI API',
    },
    'OpenAI Compatible': {
        'kind': 'openai_style',
        'base_url': '',
        'key_required': True,
        'note': 'Set the base URL of your OpenAI compatible server.',
    },
    'Google Gemini': {
        'kind': 'openai_style',
        'base_url': 'https://generativelanguage.googleapis.com/v1beta/openai',
        'key_required': True,
        'note': 'Gemini through its OpenAI compatible endpoint.',
    },
    'Mistral': {
        'kind': 'openai_style',
        'base_url': 'https://api.mistral.ai/v1',
        'key_required': True,
        'note': 'Mistral API',
    },
    'Groq': {
        'kind': 'openai_style',
        'base_url': 'https://api.groq.com/openai/v1',
        'key_required': True,
        'note': 'Groq API',
    },
    'DeepSeek': {
        'kind': 'openai_style',
        'base_url': 'https://api.deepseek.com/v1',
        'key_required': True,
        'note': 'DeepSeek API',
    },
    'xAI': {
        'kind': 'openai_style',
        'base_url': 'https://api.x.ai/v1',
        'key_required': True,
        'note': 'xAI API',
    },
    'OpenRouter': {
        'kind': 'openai_style',
        'base_url': 'https://openrouter.ai/api/v1',
        'key_required': True,
        'note': 'OpenRouter API',
    },
    'Together AI': {
        'kind': 'openai_style',
        'base_url': 'https://api.together.xyz/v1',
        'key_required': True,
        'note': 'Together AI API',
    },
    'Fireworks AI': {
        'kind': 'openai_style',
        'base_url': 'https://api.fireworks.ai/inference/v1',
        'key_required': True,
        'note': 'Fireworks AI API',
    },
    'Ollama (local)': {
        'kind': 'openai_style',
        'base_url': 'http://localhost:11434/v1',
        'key_required': False,
        'note': 'If Ollama runs on Windows and Frappe on WSL, localhost may not work; use the Windows host address.',
    },
    'LM Studio (local)': {
        'kind': 'openai_style',
        'base_url': 'http://localhost:1234/v1',
        'key_required': False,
        'note': 'If LM Studio runs on Windows and Frappe on WSL, localhost may not work; use the Windows host address.',
    },
}


def provider_names():
    return list(PROVIDERS.keys())


def provider_config(name):
    key = _s(name, '').strip()
    if key in PROVIDERS:
        return PROVIDERS[key]
    return PROVIDERS['OpenAI']


def provider_kind(name):
    return provider_config(name)['kind']


def key_required(name):
    return provider_config(name)['key_required']


def clean_base_url(url):
    url = _s(url, '').strip()
    while url.endswith('/'):
        url = url[:-1]
    return url


def resolve_base_url(settings):
    base = clean_base_url(settings.get('base_url') or '')
    if not base:
        base = clean_base_url(provider_config(settings.get('provider'))['base_url'])
    return base


def _openai_messages(messages, system_prompt):
    out = []
    if system_prompt:
        out.append({'role': 'system', 'content': system_prompt})
    for m in messages:
        out.append(m)
    return out


def _anthropic_messages(messages):
    out = []
    for m in messages:
        if not isinstance(m, dict):
            continue
        role = m.get('role') or 'user'
        content = m.get('content')
        if isinstance(content, list):
            blocks = []
            for b in content:
                if not isinstance(b, dict):
                    continue
                btype = b.get('type')
                if btype == 'text':
                    blocks.append({'type': 'text', 'text': _s(b.get('text'), '')})
                elif btype == 'image_url':
                    url = ((b.get('image_url') or {}).get('url') or '')
                    if url.startswith('data:'):
                        try:
                            header, data = url.split(',', 1)
                        except Exception:
                            header, data = '', ''
                        media = 'image/png'
                        if ';' in header:
                            media = header[5:].split(';')[0] or 'image/png'
                        blocks.append({'type': 'image', 'source': {'type': 'base64', 'media_type': media, 'data': data}})
                    elif url:
                        blocks.append({'type': 'image', 'source': {'type': 'url', 'url': url}})
                elif btype == 'image':
                    blocks.append(b)
                else:
                    blocks.append(b)
            out.append({'role': role, 'content': blocks})
        else:
            out.append({'role': role, 'content': _s(content, '')})
    return out


def _messages_have_images(messages):
    for m in messages:
        content = m.get('content') if isinstance(m, dict) else None
        if not isinstance(content, list):
            continue
        for block in content:
            if isinstance(block, dict) and block.get('type') in ('image', 'image_url'):
                return True
    return False


def plain_error(status, body, had_images):
    text = (body or '').lower()
    if status in (401, 403):
        return 'The API key was refused'
    if status == 404:
        return 'Model or base URL not found'
    if status == 429:
        return 'Rate limit or quota reached at the provider'
    if status >= 500:
        return 'The provider is having problems'
    if status in (400, 422):
        if 'tools' in text or 'function' in text:
            return TOOLS_UNSUPPORTED
        message = 'The provider rejected the request'
        if had_images:
            message = message + '; images may not be supported by this model'
        return message
    return 'The provider rejected the request'


def _post_once(url, headers, payload):
    try:
        return requests.post(url, headers=headers, json=payload, timeout=60)
    except requests.exceptions.Timeout:
        raise ProviderError('The provider did not answer in time')
    except requests.exceptions.RequestException:
        raise ProviderError('Could not reach the provider')


def _retry_after(resp, default_seconds):
    try:
        header = resp.headers.get('Retry-After') or resp.headers.get('retry-after') or ''
    except Exception:
        header = ''
    try:
        value = float(header)
    except Exception:
        value = default_seconds
    if value < 0:
        value = default_seconds
    if value > 8:
        value = 8
    return value


def _post_with_retry(url, headers, payload):
    import time
    waits = [2, 5]
    total_wait = 0.0
    attempts = 0
    while True:
        attempts = attempts + 1
        resp = _post_once(url, headers, payload)
        if resp.status_code not in (429, 503):
            return resp, attempts - 1
        if attempts - 1 >= 2:
            return resp, attempts - 1
        if attempts - 1 < len(waits):
            suggested = _retry_after(resp, waits[attempts - 1])
        else:
            suggested = waits[-1]
        if total_wait + suggested > 15:
            suggested = max(0, 15 - total_wait)
        if suggested > 0:
            time.sleep(suggested)
            total_wait = total_wait + suggested
        if total_wait >= 15:
            return resp, attempts - 1


def _post(url, headers, payload):
    resp, _retries = _post_with_retry(url, headers, payload)
    return resp


def _get(url, headers):
    try:
        return requests.get(url, headers=headers, timeout=60)
    except requests.exceptions.Timeout:
        raise ProviderError('The provider did not answer in time')
    except requests.exceptions.RequestException:
        raise ProviderError('Could not reach the provider')


def _token_param(provider):
    if _s(provider, '').strip() == 'OpenAI':
        return 'max_completion_tokens'
    return 'max_tokens'


def _other_token_param(param):
    if param == 'max_completion_tokens':
        return 'max_tokens'
    return 'max_completion_tokens'


def _build_spec(provider, api_key, model, base_url, system_prompt, messages, tools, max_tokens):
    cfg = provider_config(provider)
    if cfg['kind'] == 'anthropic':
        url = clean_base_url(base_url) + '/messages'
        headers = {
            'x-api-key': api_key,
            'anthropic-version': '2023-06-01',
            'content-type': 'application/json',
        }
        payload = {
            'model': model,
            'max_tokens': int(max_tokens),
            'system': system_prompt,
            'messages': _anthropic_messages(messages),
            'tools': tools.get('anthropic') or [],
        }
        return {'url': url, 'headers': headers, 'payload': payload, 'token_param': 'max_tokens'}

    token_param = _token_param(provider)
    url = clean_base_url(base_url) + '/chat/completions'
    headers = {'Content-Type': 'application/json'}
    if api_key:
        headers['Authorization'] = 'Bearer ' + api_key
    payload = {
        'model': model,
        'messages': _openai_messages(messages, system_prompt),
        'tools': tools.get('openai') or [],
    }
    payload[token_param] = int(max_tokens)
    return {'url': url, 'headers': headers, 'payload': payload, 'token_param': token_param}


def preview_request(provider, model='preview-model'):
    cfg = provider_config(provider)
    base = cfg['base_url'] or 'https://example.invalid/v1'
    spec = _build_spec(provider, 'REDACTED', model, base, 'system', [{'role': 'user', 'content': 'hi'}], {'anthropic': [], 'openai': []}, 20)
    body_keys = sorted(list(spec['payload'].keys()))
    return {
        'provider': provider,
        'kind': cfg['kind'],
        'base_url': clean_base_url(base),
        'header_names': sorted(list(spec['headers'].keys())),
        'body_keys': body_keys,
        'token_param': spec['token_param'],
    }


def call_provider(settings, system_prompt, messages, tools, max_tokens_override=None):
    provider = _s(settings.get('provider'), 'OpenAI').strip() or 'OpenAI'
    model = _s(settings.get('model'), '').strip()
    api_key = settings.get('api_key') or ''
    max_tokens = settings.get('max_tokens') or 2000
    if max_tokens_override:
        max_tokens = max_tokens_override
    cfg = provider_config(provider)
    base_url = resolve_base_url(settings)

    if not model:
        raise ProviderError('Q agent is not set up yet. Ask an administrator to open Q Agent Settings.')
    if cfg['key_required'] and not api_key:
        raise ProviderError('Q agent is not set up yet. Ask an administrator to open Q Agent Settings.')
    if not base_url:
        raise ProviderError('Q agent is not set up yet. Ask an administrator to open Q Agent Settings.')

    had_images = _messages_have_images(messages)
    spec = _build_spec(provider, api_key, model, base_url, system_prompt, messages, tools, max_tokens)
    resp, retries = _post_with_retry(spec['url'], spec['headers'], spec['payload'])
    call_provider.last_retries = retries
    call_provider.last_provider_calls = getattr(call_provider, 'last_provider_calls', 0) + 1 + retries

    if cfg['kind'] == 'openai_style' and resp.status_code == 400:
        body = resp.text or ''
        token_param = spec['token_param']
        mentions_tools = 'tools' in body.lower() or 'function' in body.lower()
        if not mentions_tools and token_param in body:
            other = _other_token_param(token_param)
            spec['payload'].pop(token_param, None)
            spec['payload'][other] = int(max_tokens)
            resp = _post(spec['url'], spec['headers'], spec['payload'])

    if resp.status_code >= 400:
        raise ProviderError(plain_error(resp.status_code, resp.text, had_images))

    return _parse_response(resp, cfg['kind'])


def _parse_response(resp, kind):
    data = resp.json()
    if kind == 'anthropic':
        content = data.get('content') or []
        text_parts = []
        tool_calls = []
        for block in content:
            btype = block.get('type')
            if btype == 'text':
                text_parts.append(block.get('text') or '')
            if btype == 'tool_use':
                tool_calls.append({
                    'id': block.get('id'),
                    'name': block.get('name'),
                    'arguments': block.get('input') or {},
                })
        return {
            'text': _s('\n'.join(text_parts), '').strip(),
            'tool_calls': tool_calls,
            'raw_assistant': {'role': 'assistant', 'content': content},
            'format': 'anthropic',
        }

    choices = data.get('choices') or []
    if not choices:
        raise ProviderError('The provider rejected the request')
    message = choices[0].get('message') or {}
    text = _s(message.get('content'), '').strip()
    raw_tool_calls = message.get('tool_calls') or []
    tool_calls = []
    for tc in raw_tool_calls:
        fn = tc.get('function') or {}
        args = fn.get('arguments') or '{}'
        if isinstance(args, str):
            try:
                args = json.loads(args)
            except Exception:
                args = {}
        tool_calls.append({
            'id': tc.get('id'),
            'name': fn.get('name'),
            'arguments': args,
        })
    return {
        'text': text,
        'tool_calls': tool_calls,
        'raw_assistant': message,
        'format': 'openai',
    }


def test_connection(settings):
    provider = _s(settings.get('provider'), 'OpenAI').strip() or 'OpenAI'
    model = _s(settings.get('model'), '').strip()
    cfg = provider_config(provider)
    base_url = resolve_base_url(settings)
    api_key = settings.get('api_key') or ''
    t0 = time.time()
    if not model:
        return {'ok': False, 'message': 'Model is required.', 'provider': provider, 'model': model, 'ms': 0}
    if cfg['key_required'] and not api_key:
        return {'ok': False, 'message': 'No API key is saved yet.', 'provider': provider, 'model': model, 'ms': 0}
    if not base_url:
        return {'ok': False, 'message': 'Base URL is required for this provider.', 'provider': provider, 'model': model, 'ms': 0}
    spec = _build_spec(provider, api_key, model, base_url, '', [{'role': 'user', 'content': 'Reply with OK'}], {'anthropic': [], 'openai': []}, 20)
    try:
        resp = requests.post(spec['url'], headers=spec['headers'], json=spec['payload'], timeout=10)
    except requests.exceptions.Timeout:
        return {'ok': False, 'message': 'The provider did not answer in time.', 'provider': provider, 'model': model, 'ms': int((time.time()-t0)*1000)}
    except requests.exceptions.RequestException:
        return {'ok': False, 'message': 'Could not reach the provider.', 'provider': provider, 'model': model, 'ms': int((time.time()-t0)*1000)}
    ms = int((time.time()-t0)*1000)
    if resp.status_code >= 400:
        return {'ok': False, 'message': plain_error(resp.status_code, resp.text, False), 'provider': provider, 'model': model, 'ms': ms}
    return {'ok': True, 'message': 'Connection works.', 'provider': provider, 'model': model, 'ms': ms}



def test_tools(settings):
    provider = _s(settings.get('provider'), 'OpenAI').strip() or 'OpenAI'
    model = _s(settings.get('model'), '').strip()
    cfg = provider_config(provider)
    base_url = resolve_base_url(settings)
    api_key = settings.get('api_key') or ''
    t0 = time.time()
    if not model:
        return {'ok': False, 'tools': 'no', 'message': 'Model is required.', 'provider': provider, 'model': model, 'ms': 0}
    if cfg['key_required'] and not api_key:
        return {'ok': False, 'tools': 'no', 'message': 'No API key is saved yet.', 'provider': provider, 'model': model, 'ms': 0}
    if not base_url:
        return {'ok': False, 'tools': 'no', 'message': 'Base URL is required for this provider.', 'provider': provider, 'model': model, 'ms': 0}
    tool_def = {
        'name': 'qagent_echo_test',
        'description': 'Test tool. Return the value.',
        'parameters': {'type': 'object', 'properties': {'value': {'type': 'string'}}, 'required': ['value']}
    }
    tools = {'openai': [{'type': 'function', 'function': tool_def}], 'anthropic': [{'name': tool_def['name'], 'description': tool_def['description'], 'input_schema': tool_def['parameters']}]}
    spec = _build_spec(provider, api_key, model, base_url, 'You are a test assistant.', [{'role': 'user', 'content': 'Call the tool qagent_echo_test with the value ok.'}], tools, 60)
    try:
        resp = requests.post(spec['url'], headers=spec['headers'], json=spec['payload'], timeout=10)
    except requests.exceptions.Timeout:
        return {'ok': False, 'tools': 'no', 'message': 'The provider did not answer in time.', 'provider': provider, 'model': model, 'ms': int((time.time()-t0)*1000)}
    except requests.exceptions.RequestException:
        return {'ok': False, 'tools': 'no', 'message': 'Could not reach the provider.', 'provider': provider, 'model': model, 'ms': int((time.time()-t0)*1000)}
    ms = int((time.time()-t0)*1000)
    if resp.status_code >= 400:
        body = resp.text or ''
        low = body.lower()
        if resp.status_code in (400, 422) and ('tool' in low or 'function' in low):
            return {'ok': False, 'tools': 'unsupported', 'message': 'This provider or model does not support tools. Choose another model.', 'provider': provider, 'model': model, 'ms': ms}
        return {'ok': False, 'tools': 'no', 'message': plain_error(resp.status_code, body, False), 'provider': provider, 'model': model, 'ms': ms}
    try:
        parsed = _parse_response(resp, cfg['kind'])
    except Exception:
        return {'ok': False, 'tools': 'no', 'message': 'The provider rejected the request.', 'provider': provider, 'model': model, 'ms': ms}
    tool_calls = parsed.get('tool_calls') or []
    found = False
    for tc in tool_calls:
        if (tc.get('name') or '') == 'qagent_echo_test':
            found = True
            break
    if found:
        return {'ok': True, 'tools': 'yes', 'message': 'Tool calling works.', 'provider': provider, 'model': model, 'ms': ms}
    return {'ok': True, 'tools': 'no', 'message': 'The model answered without calling the tool. Tool use may be unreliable. Try a larger model.', 'provider': provider, 'model': model, 'ms': ms}

def _test_image_png():
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new('RGB', (320, 120), (255, 255, 255))
    draw = ImageDraw.Draw(image)
    big = True
    try:
        font = ImageFont.load_default(size=48)
    except Exception:
        font = ImageFont.load_default()
        big = False
    draw.text((18, 34), 'QA 7421', fill=(0, 0, 0), font=font)
    if not big:
        image = image.resize((1280, 480), Image.NEAREST)
    buffer = io.BytesIO()
    image.save(buffer, 'PNG', optimize=True)
    return buffer.getvalue()


def test_image(settings):
    provider = _s(settings.get('provider'), 'OpenAI').strip() or 'OpenAI'
    model = _s(settings.get('model'), '').strip()
    cfg = provider_config(provider)
    base_url = resolve_base_url(settings)
    api_key = settings.get('api_key') or ''
    t0 = time.time()
    base = {'ok': False, 'image': 'no', 'provider': provider, 'model': model, 'ms': 0}
    if not model:
        base['message'] = 'Model is required.'
        return base
    if cfg['key_required'] and not api_key:
        base['message'] = 'No API key is saved yet.'
        return base
    if not base_url:
        base['message'] = 'Base URL is required for this provider.'
        return base
    try:
        png = _test_image_png()
    except Exception:
        base['message'] = 'Could not create the test image.'
        return base
    prompt = 'Read the text in the image. Reply with the text only.'
    encoded = base64.b64encode(png).decode('ascii')
    if cfg['kind'] == 'anthropic':
        blocks = [
            {'type': 'text', 'text': prompt},
            {'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/png', 'data': encoded}},
        ]
    else:
        blocks = [
            {'type': 'text', 'text': prompt},
            {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + encoded}},
        ]
    spec = _build_spec(provider, api_key, model, base_url, '', [{'role': 'user', 'content': blocks}], {'anthropic': [], 'openai': []}, 40)
    try:
        resp = requests.post(spec['url'], headers=spec['headers'], json=spec['payload'], timeout=20)
    except requests.exceptions.Timeout:
        base['message'] = 'The provider did not answer in time.'
        base['ms'] = int((time.time() - t0) * 1000)
        return base
    except requests.exceptions.RequestException:
        base['message'] = 'Could not reach the provider.'
        base['ms'] = int((time.time() - t0) * 1000)
        return base
    ms = int((time.time() - t0) * 1000)
    base['ms'] = ms
    if resp.status_code in (400, 422):
        base['image'] = 'unsupported'
        base['message'] = 'This model does not support images. Choose a vision model.'
        return base
    if resp.status_code >= 400:
        base['message'] = plain_error(resp.status_code, resp.text, True)
        return base
    try:
        parsed = _parse_response(resp, cfg['kind'])
    except Exception:
        base['message'] = 'The provider rejected the request.'
        return base
    text = parsed.get('text') or ''
    compact = ''.join(text.split())
    if '7421' in compact:
        base['ok'] = True
        base['image'] = 'yes'
        base['message'] = 'Image reading works.'
        return base
    base['message'] = 'The model answered but did not read the image. It may not support images. Try a vision model.'
    return base


def fetch_models(settings):
    provider = _s(settings.get('provider'), 'OpenAI').strip() or 'OpenAI'
    cfg = provider_config(provider)
    base_url = resolve_base_url(settings)
    api_key = settings.get('api_key') or ''
    t0 = time.time()
    if cfg['key_required'] and not api_key:
        return {'ok': False, 'message': 'No API key is saved yet.', 'models': [], 'count': 0, 'provider': provider}
    if not base_url:
        return {'ok': False, 'message': 'Base URL is required for this provider.', 'models': [], 'count': 0, 'provider': provider}
    url = base_url + '/models'
    headers = {}
    if cfg['kind'] == 'anthropic':
        headers['x-api-key'] = api_key
        headers['anthropic-version'] = '2023-06-01'
    elif api_key:
        headers['Authorization'] = 'Bearer ' + api_key
    try:
        resp = requests.get(url, headers=headers, timeout=10)
    except requests.exceptions.Timeout:
        return {'ok': False, 'message': 'The provider did not answer in time.', 'models': [], 'count': 0, 'provider': provider, 'ms': int((time.time()-t0)*1000)}
    except requests.exceptions.RequestException:
        return {'ok': False, 'message': 'Could not reach the provider.', 'models': [], 'count': 0, 'provider': provider, 'ms': int((time.time()-t0)*1000)}
    ms = int((time.time()-t0)*1000)
    if resp.status_code >= 400:
        return {'ok': False, 'message': plain_error(resp.status_code, resp.text, False), 'models': [], 'count': 0, 'provider': provider, 'ms': ms}
    try:
        data = resp.json()
    except Exception:
        return {'ok': False, 'message': 'The provider rejected the request.', 'models': [], 'count': 0, 'provider': provider, 'ms': ms}
    rows = []
    if isinstance(data, list):
        rows = data
    elif isinstance(data, dict):
        rows = data.get('data') or data.get('models') or []
    models = []
    if isinstance(rows, list):
        for row in rows:
            mid = ''
            if isinstance(row, dict):
                mid = row.get('id') or row.get('name') or ''
            else:
                mid = row
            mid = _s(mid, '').strip()
            if mid.startswith('models/'):
                mid = mid[7:]
            if mid and mid not in models:
                models.append(mid)
            if len(models) >= 100:
                break
    models.sort()
    return {'ok': True, 'models': models, 'count': len(models), 'message': '', 'provider': provider, 'ms': ms}
