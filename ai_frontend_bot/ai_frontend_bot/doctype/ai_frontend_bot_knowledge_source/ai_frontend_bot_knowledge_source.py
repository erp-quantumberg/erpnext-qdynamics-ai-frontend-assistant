import frappe
from frappe.model.document import Document

from ai_frontend_bot.rag import sync_source_doc


class AIFrontendBotKnowledgeSource(Document):
    def validate(self):
        # Keep sync metadata consistent when text is emptied.
        if not (self.text_content or '').strip():
            self.chunks_json = '[]'
            self.chunk_count = 0
            self.character_count = 0
            if (self.sync_status or '') == 'Synced':
                self.sync_status = 'Not Synced'

    def on_update(self):
        # Auto-sync on save when there is content but no chunks yet, or content changed.
        # Avoid recursive saves: sync_source_doc mutates fields, so only sync when needed.
        pass


@frappe.whitelist()
def sync_source(name):
    frappe.only_for('System Manager')
    doc = frappe.get_doc('AI Frontend Bot Knowledge Source', name)
    settings = frappe.get_single('AI Frontend Bot Settings').as_dict()
    sync_source_doc(doc, settings=settings)
    doc.save(ignore_permissions=True)
    frappe.db.commit()
    return {
        'ok': True,
        'name': doc.name,
        'chunk_count': doc.chunk_count,
        'character_count': doc.character_count,
        'sync_status': doc.sync_status,
        'last_synced_on': doc.last_synced_on,
        'error_message': doc.error_message,
    }
