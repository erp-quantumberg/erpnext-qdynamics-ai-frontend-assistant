import hashlib
import json
import math
import re

import frappe
from frappe.utils import cstr, now_datetime

# RAG v1: no external vector DB. Chunks are stored in Frappe/MariaDB.
# Retrieval uses lightweight lexical scoring (BM25-like) over chunks.
# When knowledge is small, Auto mode keeps using full Business Information.

DEFAULT_CHUNK_SIZE = 900      # chars (~225 tokens)
DEFAULT_CHUNK_OVERLAP = 120   # chars
DEFAULT_TOP_K = 6
DEFAULT_MAX_CONTEXT = 12000   # chars (~3000 tokens) sent to LLM
AUTO_RAG_CHAR_THRESHOLD = 12000  # above this, Auto switches to retrieval
MAX_SOURCE_CHARS = 200000

STOPWORDS = {
    'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'for', 'from',
    'has', 'have', 'how', 'i', 'if', 'in', 'is', 'it', 'its', 'me', 'my', 'of',
    'on', 'or', 'our', 'please', 'so', 'that', 'the', 'their', 'them', 'there',
    'they', 'this', 'to', 'us', 'we', 'what', 'when', 'where', 'which', 'who',
    'why', 'will', 'with', 'you', 'your', 'about', 'also', 'but', 'get', 'into',
    'more', 'not', 'than', 'up', 'use', 'via', 'want', 'much', 'many',
}

SYNONYMS = {
    'cost': ['price', 'pricing', 'quote', 'charges', 'charge', 'fee', 'fees'],
    'price': ['cost', 'pricing', 'quote', 'charges', 'fee'],
    'pricing': ['price', 'cost', 'quote', 'plans'],
    'buy': ['purchase', 'pricing', 'quote', 'demo'],
    'contact': ['email', 'phone', 'reach', 'call', 'office', 'address'],
    'phone': ['contact', 'call', 'mobile', 'number'],
    'email': ['contact', 'mail'],
    'location': ['address', 'office', 'where', 'bangalore', 'located'],
    'address': ['location', 'office', 'where', 'located'],
    'offer': ['service', 'services', 'product', 'products', 'solution', 'solutions', 'provide'],
    'services': ['service', 'offer', 'offering', 'solutions', 'products'],
    'service': ['services', 'offer', 'offering', 'solution'],
    'products': ['product', 'solutions', 'offer', 'services'],
    'product': ['products', 'solution', 'offer'],
    'demo': ['book', 'trial', 'contact', 'quote'],
    'company': ['about', 'quantumberg', 'who'],
    'founder': ['founded', 'owner', 'ceo', 'started'],
    'founded': ['founder', 'started', 'year'],
    'support': ['help', 'contact', 'service'],
}


def _clean(text):
    text = cstr(text or '').replace('\r\n', '\n').replace('\r', '\n')
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip()


def _tokens(text):
    words = re.findall(r'[a-zA-Z0-9][a-zA-Z0-9\-\+\.]{1,}', cstr(text).lower())
    out = []
    for w in words:
        w = w.strip('.-+')
        if len(w) < 2 or w in STOPWORDS:
            continue
        out.append(w)
    return out


def _hash(text):
    return hashlib.sha256(cstr(text).encode('utf-8')).hexdigest()[:16]


def chunk_text(text, source_title='', source_url='', chunk_size=None, overlap=None):
    text = _clean(text)
    if not text:
        return []
    chunk_size = int(chunk_size or DEFAULT_CHUNK_SIZE)
    overlap = int(overlap or DEFAULT_CHUNK_OVERLAP)
    if chunk_size < 300:
        chunk_size = 300
    if overlap < 0:
        overlap = 0
    if overlap >= chunk_size // 2:
        overlap = chunk_size // 4

    # Split into paragraphs/blocks while keeping headings attached.
    blocks = []
    current_heading = cstr(source_title).strip()
    for raw in re.split(r'\n\n+', text):
        block = raw.strip()
        if not block:
            continue
        lines = [l.strip() for l in block.split('\n') if l.strip()]
        if not lines:
            continue
        # Detect heading-like short lines.
        if len(lines) == 1 and len(lines[0]) <= 90 and not lines[0].endswith(('.', '?', '!')):
            current_heading = lines[0]
            blocks.append({'heading': current_heading, 'text': lines[0], 'is_heading': True})
            continue
        blocks.append({'heading': current_heading, 'text': '\n'.join(lines), 'is_heading': False})

    chunks = []
    buf = ''
    heading = cstr(source_title).strip()

    def flush(force=False):
        nonlocal buf
        body = buf.strip()
        if not body:
            return
        if len(body) < 40 and not force and chunks:
            chunks[-1]['content'] = (chunks[-1]['content'] + '\n' + body).strip()
            buf = ''
            return
        content = body
        if heading and heading.lower() not in body.lower()[:120]:
            content = heading + '\n' + body
        chunks.append({
            'chunk_no': len(chunks) + 1,
            'heading': heading,
            'content': content.strip(),
            'url': cstr(source_url).strip(),
            'source_title': cstr(source_title).strip(),
        })
        # overlap tail
        if overlap > 0 and len(body) > overlap:
            buf = body[-overlap:]
        else:
            buf = ''

    for b in blocks:
        heading = b['heading'] or heading
        text_block = b['text'].strip()
        if not text_block:
            continue
        candidate = (buf + '\n\n' + text_block).strip() if buf else text_block
        if len(candidate) <= chunk_size:
            buf = candidate
            continue
        # flush current buffer then pack block
        if buf:
            flush()
        if len(text_block) <= chunk_size:
            buf = (buf + '\n\n' + text_block).strip() if buf else text_block
            continue
        # split oversized block by sentences/size
        parts = re.split(r'(?<=[\.!\?])\s+|\n', text_block)
        piece = buf
        for part in parts:
            part = part.strip()
            if not part:
                continue
            cand = (piece + ' ' + part).strip() if piece else part
            if len(cand) <= chunk_size:
                piece = cand
            else:
                buf = piece
                flush(force=True)
                piece = part
        buf = piece

    if buf:
        flush(force=True)

    # Final cleanup / merge tiny trailing chunk.
    cleaned = []
    for ch in chunks:
        content = _clean(ch.get('content'))
        if not content:
            continue
        if cleaned and len(content) < 120:
            cleaned[-1]['content'] = (cleaned[-1]['content'] + '\n' + content).strip()
            continue
        ch['content'] = content
        ch['content_hash'] = _hash(content)
        ch['token_estimate'] = max(1, len(content) // 4)
        cleaned.append(ch)
    for i, ch in enumerate(cleaned):
        ch['chunk_no'] = i + 1
    return cleaned


def _expand_query(tokens):
    out = list(tokens)
    seen = set(out)
    for t in list(tokens):
        for syn in SYNONYMS.get(t, []):
            if syn not in seen:
                out.append(syn)
                seen.add(syn)
        # simple stem: pricing/prices/priced -> pric
        if len(t) >= 5:
            stem = t[:5]
            if stem not in seen:
                out.append(stem)
                seen.add(stem)
    return out


def _score_chunk(query_tokens, query_text, chunk):
    content = cstr(chunk.get('content') or '')
    lower = content.lower()
    tokens = _tokens(content)
    if not tokens and not lower:
        return 0.0
    tf = {}
    for t in tokens:
        tf[t] = tf.get(t, 0) + 1
    score = 0.0
    matched = 0
    expanded = _expand_query(query_tokens)
    for qt in expanded:
        is_syn = qt not in query_tokens
        weight = 0.7 if is_syn else 1.0
        freq = tf.get(qt, 0)
        if freq:
            matched += weight
            score += weight * (1.0 + math.log(1 + freq))
            continue
        # substring / prefix match
        if len(qt) >= 4:
            found = False
            for t in tf:
                if qt in t or t in qt or t.startswith(qt[:4]) or qt.startswith(t[:4]):
                    score += 0.35 * weight
                    matched += 0.25 * weight
                    found = True
                    break
            if not found and len(qt) >= 5 and qt[:5] in lower:
                score += 0.2 * weight
                matched += 0.15 * weight
    if matched == 0:
        # last resort: whole-query words in content
        for qt in query_tokens:
            if len(qt) >= 4 and qt in lower:
                matched += 0.2
                score += 0.2
        if matched == 0:
            return 0.0
    # phrase bonus
    ql = cstr(query_text).lower().strip()
    if len(ql) >= 8 and ql in lower:
        score += 3.0
    # heading/title bonus
    heading = cstr(chunk.get('heading') or '').lower()
    for qt in query_tokens:
        if qt in heading:
            score += 0.8
    # coverage bonus
    coverage = min(1.0, matched / max(1, len(set(query_tokens))))
    score += coverage * 2.0
    # mild short-chunk penalty
    if len(content) < 120:
        score *= 0.8
    return score


def retrieve_chunks(question, chunks, top_k=None, max_context_chars=None):
    top_k = int(top_k or DEFAULT_TOP_K)
    max_context_chars = int(max_context_chars or DEFAULT_MAX_CONTEXT)
    query_tokens = list(dict.fromkeys(_tokens(question)))
    if not query_tokens or not chunks:
        return []
    scored = []
    for ch in chunks:
        score = _score_chunk(query_tokens, question, ch)
        if score <= 0:
            continue
        row = dict(ch)
        row['score'] = round(score, 4)
        scored.append(row)
    scored.sort(key=lambda x: (-x.get('score', 0), x.get('chunk_no', 999999)))

    selected = []
    total = 0
    for row in scored[:max(top_k * 3, top_k)]:
        content = cstr(row.get('content') or '')
        if not content:
            continue
        # avoid near-duplicate chunks
        dup = False
        for s in selected:
            if content[:120] == cstr(s.get('content'))[:120]:
                dup = True
                break
        if dup:
            continue
        if selected and (total + len(content) + 20) > max_context_chars:
            continue
        selected.append(row)
        total += len(content) + 20
        if len(selected) >= top_k:
            break
    return selected


def total_knowledge_chars(settings, sources=None):
    total = len(_clean(settings.get('frontend_business_info')))
    for src in (sources or []):
        total += len(_clean(src.get('text_content')))
    return total


def should_use_rag(settings, sources=None):
    mode = cstr(settings.get('rag_mode') or 'Auto').strip() or 'Auto'
    if mode == 'Off':
        return False
    has_sources = any(_clean(s.get('text_content')) for s in (sources or []))
    if mode == 'Always':
        return has_sources or len(_clean(settings.get('frontend_business_info'))) > 0
    # Auto: switch to RAG when knowledge is extended (large business info or any added sources).
    total = total_knowledge_chars(settings, sources)
    if has_sources:
        return True
    return total > AUTO_RAG_CHAR_THRESHOLD


def get_sources_for_rag():
    if not frappe.db.exists('DocType', 'AI Frontend Bot Knowledge Source'):
        return []
    rows = frappe.get_all(
        'AI Frontend Bot Knowledge Source',
        filters={'enabled': 1},
        fields=['name', 'title', 'source_type', 'source_url', 'text_content', 'chunks_json', 'is_public'],
        order_by='modified desc',
        limit_page_length=500,
    )
    out = []
    for row in rows:
        if not int(row.get('is_public') or 0):
            continue
        row = dict(row)
        row['text_content'] = _clean(row.get('text_content'))[:MAX_SOURCE_CHARS]
        out.append(row)
    return out


def sources_to_chunks(sources, chunk_size=None, overlap=None):
    chunks = []
    for src in (sources or []):
        text = _clean(src.get('text_content'))
        if not text:
            continue
        # prefer stored chunks
        stored = []
        raw = src.get('chunks_json')
        if raw:
            try:
                stored = json.loads(raw)
            except Exception:
                stored = []
        if isinstance(stored, list) and stored:
            for ch in stored:
                if not isinstance(ch, dict):
                    continue
                content = _clean(ch.get('content'))
                if not content:
                    continue
                chunks.append({
                    'source_name': src.get('name') or '',
                    'source_title': src.get('title') or src.get('name') or 'Knowledge Source',
                    'source_url': src.get('source_url') or ch.get('url') or '',
                    'heading': cstr(ch.get('heading') or src.get('title') or ''),
                    'content': content,
                    'chunk_no': ch.get('chunk_no') or 0,
                })
            continue
        # fallback: chunk on the fly
        for ch in chunk_text(text, source_title=src.get('title') or src.get('name') or 'Knowledge Source', source_url=src.get('source_url') or '', chunk_size=chunk_size, overlap=overlap):
            ch['source_name'] = src.get('name') or ''
            chunks.append(ch)
    return chunks


def build_business_chunks(settings, chunk_size=None, overlap=None):
    business = _clean(settings.get('frontend_business_info'))
    if not business:
        return []
    title = cstr(settings.get('frontend_company_name') or 'Business Information').strip() or 'Business Information'
    chunks = chunk_text(business, source_title=title + ' - Business Information', source_url='', chunk_size=chunk_size, overlap=overlap)
    for ch in chunks:
        ch['source_name'] = 'Business Information'
        ch['source_title'] = title + ' - Business Information'
    return chunks


def get_rag_context(settings, question, history=None):
    """Return (context_text, debug_info). context_text is empty when RAG not used."""
    mode = cstr(settings.get('rag_mode') or 'Auto').strip() or 'Auto'
    chunk_size = int(settings.get('rag_chunk_size') or DEFAULT_CHUNK_SIZE)
    overlap = int(settings.get('rag_chunk_overlap') or DEFAULT_CHUNK_OVERLAP)
    top_k = int(settings.get('rag_top_k') or DEFAULT_TOP_K)
    max_context = int(settings.get('rag_max_context_chars') or DEFAULT_MAX_CONTEXT)

    sources = get_sources_for_rag()
    use_rag = should_use_rag(settings, sources)
    info = {
        'mode': mode,
        'used': use_rag,
        'source_count': len(sources),
        'total_chars': total_knowledge_chars(settings, sources),
    }
    if not use_rag:
        return '', info

    chunks = build_business_chunks(settings, chunk_size=chunk_size, overlap=overlap)
    chunks.extend(sources_to_chunks(sources, chunk_size=chunk_size, overlap=overlap))
    info['chunk_count'] = len(chunks)

    # Build retrieval query: question + recent user messages for context.
    query_parts = [cstr(question).strip()]
    if isinstance(history, list):
        for item in history[-4:]:
            if isinstance(item, dict) and item.get('role') == 'user':
                query_parts.append(cstr(item.get('content') or '')[:300])
    query = '\n'.join([p for p in query_parts if p])

    selected = retrieve_chunks(query, chunks, top_k=top_k, max_context_chars=max_context)
    info['selected_count'] = len(selected)
    info['selected_scores'] = [s.get('score') for s in selected]

    if not selected:
        # No relevant chunks found; fall back to business info (trimmed) so bot can still answer.
        business = _clean(settings.get('frontend_business_info'))[:max_context]
        info['fallback'] = 'business_info'
        return business, info

    parts = []
    for i, ch in enumerate(selected, start=1):
        title = cstr(ch.get('source_title') or 'Source').strip()
        heading = cstr(ch.get('heading') or '').strip()
        url = cstr(ch.get('source_url') or '').strip()
        label = title
        if heading and heading.lower() != title.lower():
            label = title + ' / ' + heading
        block = '[Source ' + str(i) + ': ' + label + ((' | ' + url) if url else '') + ']\n' + cstr(ch.get('content') or '').strip()
        parts.append(block)
    context = '\n\n'.join(parts)
    info['context_chars'] = len(context)
    return context, info


def sync_source_doc(doc):
    text = _clean(doc.get('text_content'))
    if not text and cstr(doc.get('source_type')) == 'URL':
        # URL fetch is optional and may be blocked; keep it safe.
        url = cstr(doc.get('source_url') or '').strip()
        if url.startswith('https://') or url.startswith('http://'):
            text = fetch_url_text(url)
            if text:
                doc.text_content = text
    text = _clean(doc.get('text_content'))
    if len(text) > MAX_SOURCE_CHARS:
        text = text[:MAX_SOURCE_CHARS]
        doc.text_content = text
    chunks = chunk_text(text, source_title=doc.get('title') or doc.name, source_url=doc.get('source_url') or '', chunk_size=DEFAULT_CHUNK_SIZE, overlap=DEFAULT_CHUNK_OVERLAP)
    doc.chunks_json = json.dumps(chunks, ensure_ascii=False)
    doc.chunk_count = len(chunks)
    doc.character_count = len(text)
    doc.last_synced_on = now_datetime()
    doc.sync_status = 'Synced' if text else 'Empty'
    doc.error_message = ''
    return chunks


def fetch_url_text(url):
    try:
        import requests
        from bs4 import BeautifulSoup
    except Exception:
        return ''
    try:
        resp = requests.get(url, timeout=15, headers={'User-Agent': 'QAgentBot/1.0 (+knowledge-sync)'})
        if resp.status_code >= 400:
            return ''
        content_type = (resp.headers.get('Content-Type') or '').lower()
        if 'text/html' in content_type or 'text/plain' in content_type or not content_type:
            soup = BeautifulSoup(resp.text, 'html.parser')
            for tag in soup(['script', 'style', 'noscript', 'nav', 'footer', 'header', 'form']):
                tag.decompose()
            text = soup.get_text('\n')
            return _clean(text)[:MAX_SOURCE_CHARS]
        return ''
    except Exception:
        return ''


def _get_settings_doc():
    try:
        return frappe.get_single('AI Frontend Bot Settings')
    except Exception:
        return None


def _auto_sync_enabled_for(freq):
    doc = _get_settings_doc()
    if not doc:
        return False
    setting = cstr(doc.get('rag_auto_sync') or 'Hourly').strip() or 'Hourly'
    if setting == 'Off':
        return False
    return setting == freq


def _run_auto_sync(freq):
    if not frappe.db.exists('DocType', 'AI Frontend Bot Knowledge Source'):
        return
    if not _auto_sync_enabled_for(freq):
        return
    # Optional: auto-discover pages from sitemap
    try:
        doc = _get_settings_doc()
        if doc and int(doc.get('rag_auto_discover_pages') or 0) and cstr(doc.get('rag_sitemap_url') or '').strip():
            discover_pages_from_sitemap(sitemap_url=doc.get('rag_sitemap_url'), limit=doc.get('rag_max_pages') or 50)
    except Exception:
        try:
            frappe.log_error(frappe.get_traceback(), 'AI Frontend Bot sitemap discovery failed')
        except Exception:
            pass
    names = frappe.get_all(
        'AI Frontend Bot Knowledge Source',
        filters={'enabled': 1},
        pluck='name',
        limit_page_length=500,
    )
    changed = 0
    for name in names:
        try:
            doc = frappe.get_doc('AI Frontend Bot Knowledge Source', name)
            source_type = cstr(doc.get('source_type') or 'Text')
            text = _clean(doc.get('text_content'))
            # Rebuild if URL source, or if any source has content but missing chunks.
            needs_sync = False
            if source_type == 'URL':
                needs_sync = True
            elif text and not cstr(doc.get('chunks_json') or '').strip():
                needs_sync = True
            if not needs_sync:
                continue
            old_hash = _hash(text)
            before_chunks = cstr(doc.get('chunks_json') or '')
            sync_source_doc(doc)
            new_hash = _hash(_clean(doc.get('text_content')))
            if new_hash != old_hash or cstr(doc.get('chunks_json') or '') != before_chunks:
                changed += 1
            doc.save(ignore_permissions=True)
            frappe.db.commit()
        except Exception:
            frappe.db.rollback()
            try:
                frappe.log_error(frappe.get_traceback(), f'AI Frontend Bot auto sync failed: {name}')
            except Exception:
                pass
    try:
        if frappe.db.exists('DocType', 'AI Frontend Bot Settings'):
            frappe.db.set_single_value('AI Frontend Bot Settings', 'rag_auto_sync_last_run', now_datetime())
            frappe.db.commit()
    except Exception:
        pass
    return {'ok': True, 'freq': freq, 'changed': changed, 'total': len(names)}


def auto_sync_knowledge_sources():
    """Hourly scheduler hook."""
    try:
        _run_auto_sync('Hourly')
    except Exception:
        frappe.log_error(frappe.get_traceback(), 'AI Frontend Bot hourly knowledge sync failed')


def auto_sync_knowledge_sources_daily():
    """Daily scheduler hook."""
    try:
        _run_auto_sync('Daily')
    except Exception:
        frappe.log_error(frappe.get_traceback(), 'AI Frontend Bot daily knowledge sync failed')


def _same_host(url, base_url):
    try:
        from urllib.parse import urlparse
        return urlparse(url).netloc.lower() == urlparse(base_url).netloc.lower()
    except Exception:
        return False


def _clean_page_url(url):
    url = cstr(url).strip()
    if not url:
        return ''
    # remove fragment
    url = url.split('#', 1)[0].strip()
    return url


def _should_skip_url(url):
    low = cstr(url).lower()
    skip_parts = ['/login', '/signup', '/cart', '/checkout', '/account', '/admin', '/desk', '/app', '/api/', '/assets/', '/files/', '/printview']
    for p in skip_parts:
        if p in low:
            return True
    if low.endswith(('.png', '.jpg', '.jpeg', '.gif', '.pdf', '.xml', '.zip', '.css', '.js')):
        return True
    return False


def fetch_sitemap_urls(sitemap_url, limit=50):
    import xml.etree.ElementTree as ET
    from urllib.parse import urljoin

    sitemap_url = _clean_page_url(sitemap_url)
    if not sitemap_url:
        return []
    try:
        import requests
        resp = requests.get(sitemap_url, timeout=20, headers={'User-Agent': 'QAgentBot/1.0 (+sitemap-sync)'})
        if resp.status_code >= 400:
            return []
        content = resp.text or ''
    except Exception:
        return []

    try:
        root = ET.fromstring(content)
    except Exception:
        return []

    # strip namespaces
    def tagname(t):
        return t.split('}', 1)[-1].lower() if isinstance(t, str) else ''

    root_tag = tagname(root.tag)
    urls = []

    if root_tag == 'sitemapindex':
        for sm in root.findall('.//'):
            if tagname(sm.tag) == 'loc':
                loc = _clean_page_url(sm.text)
                if loc and _same_host(loc, sitemap_url) and len(urls) < 10:
                    urls.extend(fetch_sitemap_urls(loc, limit=limit))
                if len(urls) >= limit:
                    break
        # dedupe
        seen = set(); out = []
        for u in urls:
            if u not in seen:
                out.append(u); seen.add(u)
            if len(out) >= limit:
                break
        return out

    # urlset
    for node in root.findall('.//'):
        if tagname(node.tag) != 'loc':
            continue
        loc = _clean_page_url(node.text)
        if not loc:
            continue
        if not (loc.startswith('http://') or loc.startswith('https://')):
            loc = urljoin(sitemap_url, loc)
        if not _same_host(loc, sitemap_url):
            continue
        if _should_skip_url(loc):
            continue
        urls.append(loc)
        if len(urls) >= limit:
            break

    seen = set(); out = []
    for u in urls:
        if u not in seen:
            out.append(u); seen.add(u)
    return out[:limit]


def discover_pages_from_sitemap(sitemap_url=None, limit=None):
    doc = _get_settings_doc()
    if not doc and not sitemap_url:
        return {'ok': False, 'message': 'Settings not found.'}
    sitemap_url = _clean_page_url(sitemap_url or (doc.get('rag_sitemap_url') if doc else ''))
    if not sitemap_url:
        return {'ok': False, 'message': 'Sitemap URL is not set.'}
    limit = int(limit or (doc.get('rag_max_pages') if doc else 50) or 50)
    if limit < 1: limit = 1
    if limit > 200: limit = 200

    urls = fetch_sitemap_urls(sitemap_url, limit=limit)
    if not urls:
        return {'ok': False, 'message': 'No page URLs found in sitemap. Check the sitemap URL.', 'sitemap_url': sitemap_url}

    created = 0
    existing = 0
    errors = []
    for url in urls:
        try:
            name = frappe.db.exists('AI Frontend Bot Knowledge Source', {'source_url': url})
            if name:
                existing += 1
                # ensure enabled/public
                src = frappe.get_doc('AI Frontend Bot Knowledge Source', name)
                changed = False
                if not int(src.enabled or 0):
                    src.enabled = 1; changed = True
                if not int(src.is_public or 0):
                    src.is_public = 1; changed = True
                if changed:
                    src.save(ignore_permissions=True)
                continue
            title = url.rstrip('/').split('/')[-1] or 'Home'
            title = title.replace('-', ' ').replace('_', ' ').strip().title() or 'Website Page'
            # avoid name collision
            base_title = title
            n = 1
            while frappe.db.exists('AI Frontend Bot Knowledge Source', title):
                n += 1
                title = f"{base_title} ({n})"
                if n > 50:
                    title = f"Page { _hash(url) }"
                    break
            src = frappe.get_doc({
                'doctype': 'AI Frontend Bot Knowledge Source',
                'title': title[:140],
                'enabled': 1,
                'is_public': 1,
                'source_type': 'URL',
                'source_url': url,
                'sync_status': 'Not Synced',
            })
            src.insert(ignore_permissions=True)
            created += 1
        except Exception as e:
            errors.append({'url': url, 'error': str(e)[:200]})
    frappe.db.commit()
    return {'ok': True, 'sitemap_url': sitemap_url, 'found': len(urls), 'created': created, 'existing': existing, 'errors': errors[:10]}
