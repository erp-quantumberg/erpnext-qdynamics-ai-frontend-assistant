import unittest

import frappe
from frappe.tests.utils import FrappeTestCase

from ai_frontend_bot import frontend
from ai_frontend_bot import web_widget
from ai_frontend_bot import voice_tts


def settings(**overrides):
    doc = {
        'frontend_enabled': 1,
        'provider': 'OpenAI',
        'model': 'test-model',
        'api_key': 'test-key',
        'base_url': '',
        'frontend_title': 'Q agent',
        'frontend_company_name': 'Acme',
        'frontend_unknown_reply': 'Not sure.',
        'frontend_business_info': 'We sell widgets.',
        'frontend_quick_questions': 'Q1\nQ2',
        'frontend_lead_email': 'ops@example.com',
    }
    doc.update(overrides)
    return frappe._dict(doc)


class TestFrontendPureHelpers(FrappeTestCase):
    def test_text_returns_string_or_default(self):
        self.assertEqual(frontend._text(settings(frontend_title='Q agent'), 'frontend_title'), 'Q agent')
        self.assertEqual(frontend._text(settings(frontend_title=None), 'frontend_title', 'dflt'), 'dflt')
        self.assertEqual(frontend._text(settings(frontend_title='  '), 'frontend_title', 'dflt'), 'dflt')

    def test_configured_requires_enabled_provider_model_and_key(self):
        self.assertTrue(frontend._configured(settings()))
        self.assertFalse(frontend._configured(settings(frontend_enabled=0)))
        self.assertFalse(frontend._configured(settings(model='')))
        self.assertFalse(frontend._configured(settings(api_key='')))
        self.assertFalse(frontend._configured(settings(provider='Unknown provider', api_key='')))

    def test_configured_requires_base_url_for_openai_compatible(self):
        self.assertFalse(frontend._configured(settings(provider='OpenAI Compatible', base_url='')))

    def test_unknown_reply_defaults_when_blank(self):
        reply = frontend._unknown_reply(settings(frontend_unknown_reply=''))
        self.assertTrue(reply)
        self.assertIn('Acme', reply)
        self.assertEqual(
            frontend._unknown_reply(settings(frontend_unknown_reply='Nope')), 'Nope'
        )

    def test_scope_reply_passes_through_normal_text(self):
        # a normal answer is returned unchanged
        self.assertEqual(frontend._scope_reply('We sell widgets.', settings()), 'We sell widgets.')

    def test_scope_reply_uses_out_of_scope_reply_for_no_answer_token(self):
        reply = frontend._scope_reply(frontend.NO_ANSWER_TOKEN, settings())
        self.assertEqual(reply, 'Not sure.')

    def test_scope_reply_handles_empty_input(self):
        self.assertTrue(frontend._scope_reply('', settings()))
        self.assertTrue(frontend._scope_reply(None, settings()))

    def test_valid_email_accepts_and_rejects(self):
        self.assertTrue(frontend._valid_email('a@b.com'))
        self.assertFalse(frontend._valid_email('not-an-email'))
        self.assertFalse(frontend._valid_email(''))

    def test_clean_history_bounds_and_skips_bad_entries(self):
        history = [{'role': 'user', 'content': 'hi'}] * 50 + ['junk', {'role': 'assistant'}]
        cleaned = frontend._clean_history(history)
        self.assertLessEqual(len(cleaned), frontend.MAX_HISTORY)
        self.assertTrue(all(isinstance(h, dict) for h in cleaned))
        self.assertTrue(all(h.get('role') in ('user', 'assistant') for h in cleaned))
        self.assertTrue(all(h.get('content') for h in cleaned))

    def test_clean_history_rejects_non_list(self):
        self.assertEqual(frontend._clean_history(None), [])
        self.assertEqual(frontend._clean_history('nope'), [])
        self.assertEqual(frontend._clean_history({}), [])

    def test_clean_history_starts_with_user_turn(self):
        cleaned = frontend._clean_history([
            {'role': 'assistant', 'content': 'orphan'},
            {'role': 'user', 'content': 'hello'},
        ])
        self.assertTrue(cleaned)
        self.assertEqual(cleaned[0]['role'], 'user')

    def test_split_lines_strips_and_drops_blanks(self):
        self.assertEqual(frontend._split_lines(' a \n\n b ', ['x']), ['a', 'b'])

    def test_split_lines_strips_bullet_markers(self):
        self.assertEqual(frontend._split_lines('- One\n* Two', []), ['One', 'Two'])

    def test_split_lines_falls_back_to_defaults(self):
        self.assertEqual(frontend._split_lines('', ['d1', 'd2']), ['d1', 'd2'])
        self.assertEqual(frontend._split_lines('  \n  ', ['d1']), ['d1'])

    def test_lead_text_is_plain_summary(self):
        text = frontend._lead_text(settings(
            full_name='Jane Doe', email='jane@example.com', message='Interested in pricing'
        ))
        self.assertIn('Jane Doe', text)
        self.assertIn('jane@example.com', text)
        self.assertIn('Interested in pricing', text)
        self.assertNotIn('<', text)

    def test_rate_limit_allows_then_blocks(self):
        limit = 3
        for _ in range(limit):
            self.assertTrue(frontend._rate_ok('unit:allowblock', limit))
        self.assertFalse(frontend._rate_ok('unit:allowblock', limit))

    def test_rate_limit_never_becomes_unlimited(self):
        # a misconfigured 0/negative limit must fall back to a safe default,
        # never to "unlimited"
        self.assertTrue(frontend._rate_ok('unit:zero', 0))
        self.assertTrue(frontend._rate_ok('unit:neg', -5))


class TestWebWidgetInjection(FrappeTestCase):
    def test_skip_prefixes_cover_private_and_api_paths(self):
        for prefix in ('/api', '/desk', '/app', '/assets', '/login', '/files'):
            self.assertIn(prefix, web_widget.SKIP_PREFIXES)

    def test_inject_web_widget_is_noop_without_response(self):
        # a missing response must never raise
        self.assertIsNone(web_widget.inject_web_widget(None, None))

    def test_inject_web_widget_returns_early_for_non_get(self):
        class Req:
            method = 'POST'
            path = '/'
        class Resp:
            headers = {'Content-Type': 'text/html'}
        self.assertIsNone(web_widget.inject_web_widget(Resp(), Req()))

    def test_inject_web_widget_skips_api_paths(self):
        class Req:
            method = 'GET'
            path = '/api/method/frappe.ping'
        class Resp:
            headers = {'Content-Type': 'text/html'}
        self.assertIsNone(web_widget.inject_web_widget(Resp(), Req()))

    def test_inject_web_widget_skips_non_html(self):
        class Req:
            method = 'GET'
            path = '/'
        class Resp:
            headers = {'Content-Type': 'application/json'}
        self.assertIsNone(web_widget.inject_web_widget(Resp(), Req()))

    def test_widget_build_is_versioned(self):
        # cache busting depends on the build token being present
        self.assertTrue(web_widget.WIDGET_BUILD)
        self.assertIn('?v=', web_widget.WIDGET_PATH + '?v=' + web_widget.WIDGET_BUILD)

    def test_widget_py_and_js_build_versions_match(self):
        # a mismatch serves stale JS/CSS in production, so this must stay in step
        import os
        import re
        js_path = os.path.join(os.path.dirname(web_widget.__file__), 'public', 'js', 'q_agent_web_widget.js')
        with open(js_path, encoding='utf-8') as fh:
            source = fh.read()
        found = re.search(r'var\s+BUILD\s*=\s*"([^"]+)"', source)
        self.assertTrue(found, 'q_agent_web_widget.js must declare var BUILD')
        self.assertEqual(found.group(1), web_widget.WIDGET_BUILD,
                         'WIDGET_BUILD and JS BUILD must be identical')


class TestVoiceTtsSafety(FrappeTestCase):
    def test_web_voice_voicesfor_does_not_notify_listeners(self):
        # Regression guard: voicesFor() used to call refreshVoices(), which
        # notifies listeners. A listener that rebuilds the voice dropdown calls
        # voicesFor() again -> refreshVoices() -> listener -> ... until
        # "Maximum call stack size exceeded" on every page load.
        import os
        import re
        path = os.path.join(os.path.dirname(web_widget.__file__), 'public', 'js', 'q_agent_web_voice.js')
        with open(path, encoding='utf-8') as fh:
            source = fh.read()
        match = re.search(r'function\s+voicesFor\s*\([^)]*\)\s*\{(.*?)\n  \}', source, re.S)
        self.assertTrue(match, 'could not locate voicesFor() in q_agent_web_voice.js')
        body = match.group(1)
        self.assertIn('readVoices()', body,
                      'voicesFor() must read cached voices without notifying listeners')
        self.assertNotIn('refreshVoices()', body,
                         'voicesFor() must not call refreshVoices() (causes infinite recursion)')

    def test_gender_defaults_to_female(self):
        self.assertEqual(voice_tts._gender('male'), 'male')
        self.assertEqual(voice_tts._gender('anything-else'), 'female')
        self.assertEqual(voice_tts._gender(''), 'female')

    def test_pick_voice_falls_back_to_english(self):
        self.assertEqual(voice_tts._pick_voice('xx-XX', 'female'), voice_tts.VOICES['en-IN']['female'])
        self.assertEqual(voice_tts._pick_voice('en-IN', 'male'), voice_tts.VOICES['en-IN']['male'])

    def test_long_text_is_truncated_before_speech(self):
        spoken = voice_tts._natural_text('x' * 5000)
        self.assertLessEqual(len(spoken), voice_tts.MAX_TEXT)

    def test_natural_text_is_blank_for_empty_input(self):
        self.assertEqual(voice_tts._natural_text(''), '')
        self.assertEqual(voice_tts._natural_text(None), '')

    def test_rate_limit_constant_is_sane(self):
        self.assertGreater(voice_tts.RATE_LIMIT, 0)
        self.assertLessEqual(voice_tts.RATE_LIMIT, 500)
