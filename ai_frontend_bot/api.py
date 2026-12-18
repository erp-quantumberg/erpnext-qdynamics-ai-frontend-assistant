import frappe

from ai_frontend_bot import provider as qprovider
from ai_frontend_bot import rag as qrag
from ai_frontend_bot.frontend import _settings


def _require_manager():
    user = frappe.session.user
    if user == 'Administrator':
        return
    roles = frappe.get_roles(user)
    if 'System Manager' in roles or 'Administrator' in roles:
        return
    frappe.throw('You are not permitted to do this.', frappe.PermissionError)


@frappe.whitelist(methods=['POST'])
def test_connection():
    _require_manager()
    return qprovider.test_connection(_settings())


@frappe.whitelist(methods=['POST'])
def fetch_models():
    _require_manager()
    return qprovider.fetch_models(_settings())


@frappe.whitelist(methods=['POST'])
def test_tools():
    _require_manager()
    return qprovider.test_tools(_settings())


@frappe.whitelist(methods=['POST'])
def test_image():
    _require_manager()
    return qprovider.test_image(_settings())


@frappe.whitelist(methods=['POST'])
def rebuild_knowledge():
    _require_manager()
    if not frappe.db.exists('DocType', 'AI Frontend Bot Knowledge Source'):
        return {'ok': False, 'message': 'Knowledge Source DocType not found. Run migrate first.'}
    settings = _settings()
    names = frappe.get_all('AI Frontend Bot Knowledge Source', pluck='name', limit_page_length=500)
    synced = 0
    embedded_chunks = 0
    errors = []
    for name in names:
        try:
            doc = frappe.get_doc('AI Frontend Bot Knowledge Source', name)
            chunks = qrag.sync_source_doc(doc, settings=settings)
            doc.save(ignore_permissions=True)
            synced += 1
            embedded_chunks += sum(1 for c in (chunks or []) if isinstance(c.get('embedding'), list) and c.get('embedding'))
        except Exception as e:
            errors.append({'name': name, 'error': str(e)[:200]})
    frappe.db.commit()
    return {'ok': True, 'synced': synced, 'total': len(names), 'embedded_chunks': embedded_chunks, 'errors': errors}


@frappe.whitelist(methods=['POST'])
def test_retrieval(question='What do you offer?'):
    _require_manager()
    settings = _settings()
    question = (question or '').strip() or 'What do you offer?'
    context, info = qrag.get_rag_context(settings, question, history=[])
    # preview
    preview = (context or '')[:1200]
    msg = ''
    if not info.get('used'):
        mode = (info.get('mode') or 'Auto')
        total = int(info.get('total_chars') or 0)
        sources = int(info.get('source_count') or 0)
        if mode == 'Off':
            msg = 'Knowledge Mode is Off, so full Business Information is used.'
        elif sources == 0 and total <= 12000:
            msg = 'This is normal: knowledge is small and there are no Knowledge Sources, so full Business Information is used. RAG will activate automatically when Business Information grows or when you add Knowledge Sources.'
        else:
            msg = 'RAG was not used for this case. Full Business Information was used.'
    else:
        emb = info.get('query_embedding') or {}
        if info.get('hybrid'):
            msg = 'Hybrid RAG is active (keyword + embedding vectors). Retrieved chunks were selected for this question.'
        elif emb.get('enabled') and emb.get('error'):
            msg = 'RAG is active (keyword fallback). Embedding query failed: ' + str(emb.get('error'))[:180]
        elif info.get('embeddings_enabled'):
            msg = 'RAG is active. Embeddings are configured, but keyword retrieval was used for this query.'
        else:
            msg = 'RAG is active (keyword retrieval). Embeddings are Off.'
    return {'ok': True, 'question': question, 'info': info, 'context_preview': preview, 'message': msg}


@frappe.whitelist(methods=['POST'])
def import_sitemap(sitemap_url=None):
    _require_manager()
    settings = _settings()
    sitemap_url = (sitemap_url or settings.get('rag_sitemap_url') or '').strip()
    result = qrag.discover_pages_from_sitemap(sitemap_url=sitemap_url, limit=settings.get('rag_max_pages') or 50)
    return result
