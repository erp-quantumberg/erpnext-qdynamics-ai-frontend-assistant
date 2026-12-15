var AFB_PROVIDER_DEFAULTS = {
	"Anthropic": "https://api.anthropic.com/v1",
	"OpenAI": "https://api.openai.com/v1",
	"OpenAI Compatible": "",
	"Google Gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
	"Mistral": "https://api.mistral.ai/v1",
	"Groq": "https://api.groq.com/openai/v1",
	"DeepSeek": "https://api.deepseek.com/v1",
	"xAI": "https://api.x.ai/v1",
	"OpenRouter": "https://openrouter.ai/api/v1",
	"Together AI": "https://api.together.xyz/v1",
	"Fireworks AI": "https://api.fireworks.ai/inference/v1",
	"Ollama (local)": "http://localhost:11434/v1",
	"LM Studio (local)": "http://localhost:1234/v1"
};

var AFB_LOCAL_NOTE = "If Ollama runs on Windows and Frappe on WSL, localhost may not work; use the Windows host address.";

function afbLoadSettingsCss() {
	if (document.getElementById("afb-settings-css")) { return; }
	var link = document.createElement("link");
	link.id = "afb-settings-css";
	link.rel = "stylesheet";
	link.href = "/assets/ai_frontend_bot/css/q_agent_settings.css?v=20261215a1";
	document.head.appendChild(link);
}

function afbSettingsSetHints(frm) {
	var provider = frm.doc.provider || "OpenRouter";
	var fallback = AFB_PROVIDER_DEFAULTS[provider] || "";
	var placeholder = fallback || "https://your-server/v1";
	frm.set_df_property("base_url", "placeholder", placeholder);
	var description = "Optional override. Leave blank to use the provider default.";
	if (provider === "Ollama (local)" || provider === "LM Studio (local)") {
		description = AFB_LOCAL_NOTE;
	}
	if (provider === "OpenAI Compatible") {
		description = "Required for OpenAI Compatible. Example: https://your-server/v1";
	}
	frm.set_df_property("base_url", "description", description);
}

function afbDialog(title) {
	afbLoadSettingsCss();
	var d = new frappe.ui.Dialog({
		title: title,
		fields: [{ fieldtype: "HTML", fieldname: "body", options: '<div class="qagent-settings-dialog"><div class="qagent-settings-body">Loading...</div></div>' }],
		primary_action_label: "Close",
		primary_action: function() { d.hide(); }
	});
	d.show();
	return d;
}

function afbSetBody(d, html) {
	var area = d.$wrapper.find(".qagent-settings-body");
	if (area.length) { area.html(html); }
}

function afbStatusHtml(kind, msg, meta) {
	var icon = "&#10004;";
	var cls = "qagent-status-ok";
	if (kind === "fail") { icon = "&#10006;"; cls = "qagent-status-fail"; }
	if (kind === "warn") { icon = "&#9888;"; cls = "qagent-status-warn"; }
	var html = '<div class="qagent-status-row ' + cls + '"><span class="qagent-status-icon">' + icon + '</span><span class="qagent-status-msg"></span></div>';
	if (meta) { html += '<div class="qagent-status-meta"></div>'; }
	var wrap = $('<div>' + html + '</div>');
	wrap.find(".qagent-status-msg").text(msg || "");
	if (meta) { wrap.find(".qagent-status-meta").text(meta); }
	return wrap.html();
}

function afbMetaLine(result) {
	var parts = [];
	if (result && result.provider) { parts.push(String(result.provider)); }
	if (result && result.model) { parts.push(String(result.model)); }
	if (result && typeof result.ms === "number") { parts.push(String(result.ms) + " ms"); }
	return parts.join(" \u00b7 ");
}

function afbShowDirty(d) {
	afbSetBody(d, afbStatusHtml("warn", "Save first. The test uses the saved settings.", ""));
}

function afbShowLoading(d, msg) {
	afbSetBody(d, '<div class="qagent-status-row qagent-status-loading"><span class="qagent-status-icon qagent-spin">&#8635;</span><span class="qagent-status-msg"></span></div>');
	d.$wrapper.find(".qagent-status-msg").text(msg || "Working...");
}

function afbShowError(d, msg) {
	afbSetBody(d, afbStatusHtml("fail", msg || "No reply from the server. Check the Error Log.", ""));
}

function afbResultMessage(result) {
	if (!result) { return "No reply from the server. Check the Error Log."; }
	return result.message || result.error || "No reply from the server. Check the Error Log.";
}

function afbTestConnection(frm) {
	var d = afbDialog("Test connection");
	if (frm.is_dirty()) { afbShowDirty(d); return; }
	afbShowLoading(d, "Testing the saved settings...");
	frappe.call({
		method: "ai_frontend_bot.api.test_connection",
		type: "POST",
		callback: function(r) {
			var result = (r && r.message) ? r.message : null;
			if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
			var kind = result.ok ? "ok" : "fail";
			afbSetBody(d, afbStatusHtml(kind, afbResultMessage(result), afbMetaLine(result)));
		},
		error: function() {
			afbShowError(d, "No reply from the server. Check the Error Log.");
		}
	});
}

function afbShowModels(frm, d, models) {
	var html = '<div class="qagent-models-wrap">';
	html += '<input type="text" class="qagent-model-search" placeholder="Filter models">';
	html += '<div class="qagent-model-list">';
	if (!models.length) {
		html += '<div class="qagent-model-empty">No models returned.</div>';
	}
	var current = frm.doc.model || "";
	var i = 0;
	for (i = 0; i < models.length; i++) {
		var m = String(models[i]);
		var cls = "qagent-model-option";
		if (m === current) { cls += " is-current"; }
		html += '<button type="button" class="' + cls + '" data-model="' + encodeURIComponent(m) + '"><span class="qagent-model-check">' + (m === current ? "&#10003;" : "") + '</span><span class="qagent-model-id"></span></button>';
	}
	html += '</div></div>';
	afbSetBody(d, html);
	var items = d.$wrapper.find(".qagent-model-option");
	var j = 0;
	for (j = 0; j < items.length; j++) {
		(function(el) {
			var val = decodeURIComponent($(el).attr("data-model") || "");
			$(el).find(".qagent-model-id").text(val);
		})(items[j]);
	}
	d.$wrapper.off("input.afbmodel").on("input.afbmodel", ".qagent-model-search", function() {
		var q = ($(this).val() || "").toLowerCase();
		var btns = d.$wrapper.find(".qagent-model-option");
		var k = 0;
		for (k = 0; k < btns.length; k++) {
			var b = $(btns[k]);
			var id = decodeURIComponent(b.attr("data-model") || "").toLowerCase();
			b.toggle(!q || id.indexOf(q) !== -1);
		}
	});
	d.$wrapper.off("click.afbmodel").on("click.afbmodel", ".qagent-model-option", function() {
		var value = decodeURIComponent($(this).attr("data-model") || "");
		frm.set_value("model", value);
		d.hide();
		frappe.show_alert({message: "Model set to " + value + ". Click Save.", indicator: "green"});
	});
}

function afbFetchModels(frm) {
	var d = afbDialog("Fetch models");
	if (frm.is_dirty()) { afbShowDirty(d); return; }
	afbShowLoading(d, "Loading models from the saved settings...");
	frappe.call({
		method: "ai_frontend_bot.api.fetch_models",
		type: "POST",
		callback: function(r) {
			var result = (r && r.message) ? r.message : null;
			if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
			if (!result.ok) { afbShowError(d, afbResultMessage(result)); return; }
			afbShowModels(frm, d, result.models || []);
		},
		error: function() {
			afbShowError(d, "No reply from the server. Check the Error Log.");
		}
	});
}

function afbTestTools(frm) {
	var d = afbDialog("Test tools");
	if (frm.is_dirty()) { afbShowDirty(d); return; }
	afbShowLoading(d, "Testing tool calling with the saved settings...");
	frappe.call({
		method: "ai_frontend_bot.api.test_tools",
		type: "POST",
		callback: function(r) {
			var result = (r && r.message) ? r.message : null;
			if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
			var kind = "fail";
			if (result.ok && result.tools === "yes") { kind = "ok"; }
			if (result.ok && result.tools === "no") { kind = "warn"; }
			afbSetBody(d, afbStatusHtml(kind, afbResultMessage(result), afbMetaLine(result)));
		},
		error: function() {
			afbShowError(d, "No reply from the server. Check the Error Log.");
		}
	});
}

function afbTestImage(frm) {
	var d = afbDialog("Test image");
	if (frm.is_dirty()) { afbShowDirty(d); return; }
	afbShowLoading(d, "Sending a small test image with the saved settings...");
	frappe.call({
		method: "ai_frontend_bot.api.test_image",
		type: "POST",
		callback: function(r) {
			var result = (r && r.message) ? r.message : null;
			if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
			var kind = "fail";
			if (result.image === "yes") { kind = "ok"; }
			else if (result.image === "no") { kind = "warn"; }
			afbSetBody(d, afbStatusHtml(kind, afbResultMessage(result), afbMetaLine(result)));
		},
		error: function() {
			afbShowError(d, "No reply from the server. Check the Error Log.");
		}
	});
}


function afbRebuildKnowledge(frm) {
	var d = afbDialog("Rebuild knowledge");
	afbShowLoading(d, "Syncing knowledge sources and rebuilding chunks...");
	frappe.call({
		method: "ai_frontend_bot.api.rebuild_knowledge",
		type: "POST",
		callback: function(r) {
			var result = (r && r.message) ? r.message : null;
			if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
			if (!result.ok) { afbShowError(d, afbResultMessage(result)); return; }
			var msg = "Synced " + (result.synced || 0) + " / " + (result.total || 0) + " source(s).";
			if (result.errors && result.errors.length) { msg += " Errors: " + result.errors.length; }
			afbSetBody(d, afbStatusHtml("ok", msg, ""));
		},
		error: function() { afbShowError(d, "No reply from the server. Check the Error Log."); }
	});
}

function afbTestRetrieval(frm) {
	var d = new frappe.ui.Dialog({
		title: "Test retrieval",
		fields: [
			{fieldtype: "Data", fieldname: "question", label: "Question", reqd: 1, default: "What do you offer?"},
			{fieldtype: "HTML", fieldname: "body", options: '<div class="qagent-settings-dialog"><div class="qagent-settings-body">Enter a question and click Test.</div></div>'}
		],
		primary_action_label: "Test",
		primary_action: function(values) {
			afbShowLoading(d, "Retrieving relevant knowledge chunks...");
			frappe.call({
				method: "ai_frontend_bot.api.test_retrieval",
				type: "POST",
				args: {question: values.question},
				callback: function(r) {
					var result = (r && r.message) ? r.message : null;
					if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
					if (!result.ok) { afbShowError(d, afbResultMessage(result)); return; }
					var info = result.info || {};
					var meta = "mode=" + (info.mode || "") + " | used=" + info.used + " | sources=" + (info.source_count || 0) + " | chunks=" + (info.chunk_count || 0) + " | selected=" + (info.selected_count || 0);
					var preview = result.context_preview || "(no context selected - full Business Information will be used)";
					var msg = result.message || (info.used ? "RAG context selected." : "RAG not used (full Business Information mode).");
					var kind = info.used ? "ok" : "warn";
					// Not an error when Auto mode is simply using full Business Information because knowledge is small.
					if (!info.used && (info.mode || "Auto") === "Auto" && (info.source_count || 0) === 0 && (info.total_chars || 0) <= 12000) {
						kind = "ok";
					}
					var html = afbStatusHtml(kind, msg, meta);
					html += '<div class="qagent-status-meta" style="margin-top:10px;white-space:pre-wrap"></div>';
					afbSetBody(d, html);
					d.$wrapper.find(".qagent-status-meta").last().text(preview);
				},
				error: function() { afbShowError(d, "No reply from the server. Check the Error Log."); }
			});
		}
	});
	d.show();
}


function afbImportSitemap(frm) {
	var sitemap = frm.doc.rag_sitemap_url || "";
	var d = new frappe.ui.Dialog({
		title: "Import sitemap",
		fields: [
			{fieldtype: "Data", fieldname: "sitemap_url", label: "Sitemap URL", reqd: 1, default: sitemap, placeholder: "https://your-site.com/sitemap.xml"},
			{fieldtype: "HTML", fieldname: "body", options: '<div class="qagent-settings-dialog"><div class="qagent-settings-body">This will create Knowledge Source records for pages found in the sitemap (same domain only). Existing pages are kept.</div></div>'}
		],
		primary_action_label: "Import",
		primary_action: function(values) {
			afbShowLoading(d, "Reading sitemap and creating knowledge sources...");
			frappe.call({
				method: "ai_frontend_bot.api.import_sitemap",
				type: "POST",
				args: {sitemap_url: values.sitemap_url},
				callback: function(r) {
					var result = (r && r.message) ? r.message : null;
					if (!result) { afbShowError(d, "No reply from the server. Check the Error Log."); return; }
					if (!result.ok) { afbShowError(d, result.message || "Could not import sitemap."); return; }
					var msg = "Found " + (result.found || 0) + " page(s). Created " + (result.created || 0) + ", existing " + (result.existing || 0) + ".";
					if (result.errors && result.errors.length) { msg += " Errors: " + result.errors.length; }
					afbSetBody(d, afbStatusHtml("ok", msg, "Next: click RAG > Rebuild knowledge to fetch and chunk the pages."));
				},
				error: function() { afbShowError(d, "No reply from the server. Check the Error Log."); }
			});
		}
	});
	d.show();
}

frappe.ui.form.on("AI Frontend Bot Settings", {
	refresh: function(frm) {
		afbLoadSettingsCss();
		afbSettingsSetHints(frm);
		if (frappe.user.has_role("System Manager") || frappe.user.has_role("Administrator")) {
			frm.add_custom_button("Test connection", function() { afbTestConnection(frm); });
			frm.add_custom_button("Fetch models", function() { afbFetchModels(frm); });
			frm.add_custom_button("Test tools", function() { afbTestTools(frm); });
			frm.add_custom_button("Test image", function() { afbTestImage(frm); });
			frm.add_custom_button("Rebuild knowledge", function() { afbRebuildKnowledge(frm); }, "RAG");
			frm.add_custom_button("Import sitemap", function() { afbImportSitemap(frm); }, "RAG");
			frm.add_custom_button("Test retrieval", function() { afbTestRetrieval(frm); }, "RAG");
		}
	},
	provider: function(frm) {
		afbSettingsSetHints(frm);
	}
});
