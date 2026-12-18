# AI Frontend Bot

Frontend AI website widget for Frappe websites. It answers visitor questions using approved business knowledge (Business Information + RAG Knowledge Sources) and can capture leads.

## What We Implemented

- Website chat widget (Home / Chat / History / Sales actions) injected on website pages.
- **AI Frontend Bot Settings** (Single DocType) for provider/model/widget/RAG config.
- Chat API (`/api/method/ai_frontend_bot.frontend.chat`) with guest access + rate limiting.
- Business-info-only answering with strict scope guard (`[[QAGENT_NO_ANSWER]]` fallback).
- Lead capture (`/api/method/ai_frontend_bot.frontend.lead`) to CRM Lead / Lead + notification/email.
- RAG v1 (no new DB): Knowledge Sources stored in MariaDB, chunking + keyword retrieval.
- Auto mode: uses full Business Information when small; switches to retrieval when knowledge grows/sources exist.
- Sitemap import + optional auto-discover (same-domain pages).
- Scheduled auto-sync (hourly/daily) for URL knowledge sources.
- Hybrid RAG (Phase 2): optional embeddings + vector similarity + keyword fallback.
- Embedding providers supported: OpenAI / OpenAI Compatible / Gemini (Off by default).
- Test buttons in Desk: Test connection, Fetch models, Test tools, Test image, Rebuild knowledge, Import sitemap, Test retrieval.

## Architecture (Diagram)

```mermaid
flowchart LR
    V[Website Visitor] --> W[Q Agent Web Widget<br/>public/js/q_agent_web_widget.js]
    W -->|GET config| C[/api/method/ai_frontend_bot.frontend.config/]
    W -->|POST chat| CH[/api/method/ai_frontend_bot.frontend.chat/]
    W -->|POST lead| L[/api/method/ai_frontend_bot.frontend.lead/]

    C --> S[(AI Frontend Bot Settings<br/>Single DocType)]
    CH --> S
    CH --> RAG[rag.py<br/>context builder]
    RAG --> BI[(Business Information<br/>Settings field)]
    RAG --> KS[(AI Frontend Bot Knowledge Source<br/>MariaDB)]
    RAG --> EMB[(Embedding API<br/>OpenAI/Gemini/Compatible<br/>optional)]
    RAG --> CH
    CH --> LLM[(Chat LLM Provider<br/>OpenRouter/OpenAI/Gemini etc.)]
    CH --> W

    L --> CRM[(CRM Lead / Lead)]
    L --> N[Notification Log / Email]

    SCH[Scheduler: hourly/daily] --> SYNC[rag.auto_sync_knowledge_sources]
    SYNC --> SM[Import sitemap pages<br/>optional]
    SYNC --> KS
    SYNC --> FETCH[Fetch URL content]
    FETCH --> KS
    SYNC --> EMB
```

## Data Model (ER Diagram)

```mermaid
erDiagram
    AI_FRONTEND_BOT_SETTINGS {
        string provider
        string model
        password api_key
        int max_tokens
        string frontend_title
        text frontend_business_info
        select rag_mode
        int rag_chunk_size
        int rag_chunk_overlap
        int rag_top_k
        int rag_max_context_chars
        select rag_auto_sync
        string rag_sitemap_url
        check rag_auto_discover_pages
        int rag_max_pages
        select rag_embedding_provider
        string rag_embedding_model
        string rag_embedding_base_url
        password rag_embedding_api_key
    }

    AI_FRONTEND_BOT_KNOWLEDGE_SOURCE {
        string title PK
        check enabled
        check is_public
        select source_type
        string source_url
        long_text text_content
        int chunk_count
        int character_count
        datetime last_synced_on
        string sync_status
        small_text error_message
        long_text chunks_json
    }

    CHUNK_JSON_ITEM {
        int chunk_no
        string heading
        string content
        string content_hash
        string url
        float embedding_vector
    }

    CRM_LEAD {
        string name PK
        string full_name
        string email
        string mobile_no
    }

    AI_FRONTEND_BOT_SETTINGS ||--o{ AI_FRONTEND_BOT_KNOWLEDGE_SOURCE : "configures sync/retrieval for"
    AI_FRONTEND_BOT_KNOWLEDGE_SOURCE ||--o{ CHUNK_JSON_ITEM : "stores chunks+embeddings in chunks_json"
    AI_FRONTEND_BOT_SETTINGS ||--o{ CRM_LEAD : "lead capture context"
```

## RAG Workflow (Diagram)

```mermaid
flowchart TD
    A[Admin saves Business Info / Knowledge Source] --> B{Source Type}
    B -->|Text| C[Use text_content]
    B -->|URL| D[Fetch URL HTML/text]
    D --> C
    C --> E[Clean text]
    E --> F[Split into chunks]
    F --> G{Embeddings enabled?}
    G -->|No| H[Store chunk text in chunks_json<br/>MariaDB]
    G -->|Yes| I[Create/reuse embeddings per chunk]
    I --> J[Store chunk text + embedding vectors in chunks_json<br/>MariaDB]
    H --> K[Ready]
    J --> K

    Q[Visitor asks question] --> M{Knowledge Mode}
    M -->|Off| N[Use full Business Information]
    M -->|Auto small/no sources| N
    M -->|Auto large or sources / Always| O[Retrieve relevant chunks]
    O --> P{Embeddings available?}
    P -->|Yes| R[Hybrid retrieval<br/>keyword + vector similarity]
    P -->|No/failure| S[Keyword retrieval fallback]
    R --> T[Build context from top chunks]
    S --> T
    N --> U[Build prompt with approved context]
    T --> U
    U --> V[Chat LLM answers]
    V --> W{Answer in scope?}
    W -->|Yes| X[Send reply to widget]
    W -->|No| Y[Send Out-of-Scope Reply]
```

## How to Configure

### 1. Chat (LLM) setup
In **AI Frontend Bot Settings**:
- Provider: `OpenRouter` (or your provider)
- Model: `openai/gpt-4o-mini` (recommended)
- API Key: provider key
- Temperature (provider side): keep low (0.1–0.3 recommended)

### 2. Important links (recommended)
- Website URL
- Google Maps URL (shared when user asks for location/directions)
- Booking / Appointment URL (shared when user asks to book/schedule/demo)
- Other Important Links (one per line: `Label | URL`) for **any link type**: WhatsApp, pricing, catalog, support, social, email (`mailto:`), phone (`tel:`), etc.

The bot shares relevant links when asked (location → map, booking → appointment link, etc.). It only uses links from Important Links / Business Info / Knowledge Sources (no invented links). URLs in replies are clickable.

### 3. RAG / Knowledge setup
- Knowledge Mode: `Auto`
- Chunk Size: `900`
- Chunk Overlap: `120`
- Top Chunks: `6`
- Max Retrieved Context: `12000`
- Auto Sync Knowledge Sources: `Hourly` / `Daily`

### 4. Embeddings (optional, recommended for bigger scope)
- Embedding Provider: `OpenAI`
- Embedding Model: `text-embedding-3-small`
- Embedding API Key: OpenAI key
- Embedding Base URL: blank (default)

Then click **RAG → Rebuild knowledge**.

### 5. Website pages (sitemap)
- Sitemap URL: `https://your-site.com/sitemap.xml`
- Auto Discover Pages from Sitemap: enabled
- Click **RAG → Import sitemap**
- Click **RAG → Rebuild knowledge**

If a site has no real sitemap (or is JS-rendered SPA), add **Text/URL Knowledge Sources** manually.

### 6. Voice assistant (frontend + desk)
- Voice Assistant: enabled (`voice_enabled`)
- Default Voice Language: `en-IN` / `en-US` / `hi-IN` / `kn-IN` / `ta-IN` / `te-IN`
- Default Voice Gender: `Female` / `Male`
- Read Bot Replies Aloud: enabled (`voice_reply_enabled`)

The website widget exposes mic dictation, language/gender selection, and read-aloud.
When the user taps the mic and speaks, the bot listens, sends the message, and speaks
the reply back (voice interaction). Typed messages do not auto-play TTS.
The desk bot (`ai_quantumberg`) uses the same voice settings and voice-mode interaction.
Natural-sounding neural TTS is generated server-side with `edge_tts` and cached; if
server TTS is unavailable, the frontend falls back to browser speech.

## Production Checklist

- [ ] Set valid chat provider/model/API key and credits.
- [ ] Set `Enable Website Widget` = ON.
- [ ] Fill **Business Information** with approved facts.
- [ ] Add **Important Links** (website/map/booking/other links).
- [ ] Add Knowledge Sources (Text/URL/Sitemap) and run **Rebuild knowledge**.
- [ ] Configure Embedding Provider + key (or keep Off; keyword fallback still works).
- [ ] Enable scheduler in production (`bench --site <site> enable-scheduler`).
- [ ] Run `bench --site <site> migrate` after updates.
- [ ] Hard-refresh Desk/website after deploy.
- [ ] Test: in-scope question, out-of-scope question, paraphrased question.
- [ ] Test link answers: location question returns map link; booking question returns booking link.
- [ ] Test follow-up suggestion chips (click suggestion → answer + new suggestions).
- [ ] Confirm lead email/CRM notifications.
- [ ] Test voice: mic dictation and voice reply (tap mic, speak, bot replies and speaks back).

## Notes / Limits

- No new database is required. Chunks + embeddings are stored in MariaDB (JSON field).
- Embeddings are optional. If embedding API fails, RAG falls back to keyword retrieval.
- URL fetch is basic HTML/text fetch; JS-rendered SPA pages may need manual Text sources.
- Sitemap import only accepts same-domain URLs and skips login/admin/assets URLs.
- Auto-sync refreshes known URL sources; it does not discover new pages unless sitemap auto-discover is enabled.
- `Test retrieval` shows debug info to System Manager users.
- Voice input uses the browser Speech Recognition API, so it needs Chrome/Edge on HTTPS (or localhost) and microphone permission.

## Install / Update

```bash
# install
bench get-app <this-repo-path-or-url>
bench --site <site> install-app ai_frontend_bot

# update
cd apps/ai_frontend_bot && git pull
bench --site <site> migrate
bench restart
bench --site <site> enable-scheduler
```
