app_name = "ai_frontend_bot"
app_title = "AI Frontend Bot"
app_publisher = "Quantumberg"
app_description = "Frontend AI chat widget for Frappe websites"
app_email = "admin@example.com"
app_license = "mit"

after_request = [
    "ai_frontend_bot.web_widget.inject_web_widget"
]

scheduler_events = {
    "hourly": [
        "ai_frontend_bot.rag.auto_sync_knowledge_sources"
    ],
    "daily": [
        "ai_frontend_bot.rag.auto_sync_knowledge_sources_daily"
    ]
}
