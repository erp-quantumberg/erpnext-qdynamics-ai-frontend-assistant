import json

import frappe

WIDGET_BUILD = "20261218a1"
WIDGET_PATH = "/assets/ai_frontend_bot/js/q_agent_web_widget.js"
WIDGET_CSS = "/assets/ai_frontend_bot/css/q_agent_web.css"
WIDGET_TAILWIND_CSS = "/assets/ai_frontend_bot/css/q_agent_web_tailwind.css"

SKIP_PREFIXES = (
    "/desk",
    "/app",
    "/api",
    "/assets",
    "/files",
    "/private",
    "/login",
    "/update-password",
    "/reset-password",
    "/printview",
    "/q-agent",
)


def inject_web_widget(response=None, request=None):
    if not response or not request:
        return
    if request.method != "GET":
        return
    path = request.path or "/"
    for prefix in SKIP_PREFIXES:
        if path == prefix or path.startswith(prefix + "/"):
            return
    ctype = (response.headers.get("Content-Type") or "").lower()
    if "text/html" not in ctype:
        return
    if getattr(response, "direct_passthrough", False):
        return
    try:
        body = response.get_data(as_text=True)
    except Exception:
        return
    if "q_agent_web_widget.js" in body or "</body>" not in body:
        return
    csrf_token = ""
    try:
        session = getattr(frappe.local, "session", None)
        data = None
        if session:
            if hasattr(session, "get"):
                data = session.get("data")
            else:
                data = getattr(session, "data", None)
        if data:
            csrf_token = data.get("csrf_token") or ""
    except Exception:
        csrf_token = ""
    bootstrap = "<script>window.frappe=window.frappe||{};"
    if csrf_token:
        bootstrap += (
            "if(!window.frappe.csrf_token||window.frappe.csrf_token===\"None\")"
            "{window.frappe.csrf_token=" + json.dumps(csrf_token) + ";}"
        )
    bootstrap += "</script>"
    css = (
        '<link id="qagent-web-css" rel="stylesheet" href="'
        + WIDGET_CSS
        + "?v="
        + WIDGET_BUILD
        + '">'
    )
    tailwindCss = (
        '<link id="qagent-web-tailwind-css" rel="stylesheet" href="'
        + WIDGET_TAILWIND_CSS
        + "?v="
        + WIDGET_BUILD
        + '">'
    )
    script = (
        bootstrap
        + css
        + tailwindCss
        + '<script src="' + WIDGET_PATH + "?v=" + WIDGET_BUILD + '" defer></script>'
    )
    body = body.replace("</body>", script + "</body>", 1)
    response.set_data(body)
