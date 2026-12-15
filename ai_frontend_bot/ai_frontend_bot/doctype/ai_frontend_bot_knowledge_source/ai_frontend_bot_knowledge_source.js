frappe.ui.form.on('AI Frontend Bot Knowledge Source', {
	refresh: function(frm) {
		if (frm.is_new()) { return; }
		frm.add_custom_button(__('Sync / Rebuild Chunks'), function() {
			frm.call({
				method: 'ai_frontend_bot.ai_frontend_bot.doctype.ai_frontend_bot_knowledge_source.ai_frontend_bot_knowledge_source.sync_source',
				args: { name: frm.doc.name },
				freeze: true,
				freeze_message: __('Syncing knowledge source...'),
				callback: function(r) {
					if (r.message && r.message.ok) {
						frappe.show_alert({message: __('Synced: {0} chunks', [r.message.chunk_count]), indicator: 'green'});
						frm.reload_doc();
					}
				}
			});
		});
	}
});
